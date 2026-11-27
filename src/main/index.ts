import { app, BrowserWindow, ipcMain, session } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openStore, type SolverRunRecord, type StageRunRecord, type StoreHandle } from './store'
import { verifyWeaponData, type VerificationResult } from './weaponData'
import { openKeychain, type Keychain } from './keychain'
import { loadCostState, saveCostState } from './costState'
import { createAnalystDataSource } from './analystDataSource'
import { createAnthropicClient } from './anthropicClient'
import { analyze, type AnalyzeParams, type AnalyzeResult } from '../analyst/runAnalyst'
import type { CostTrackerState } from '../analyst/costTracker'
import type { PlayerProfile } from '../analyst/prompt'
import type { OfflineAnalystInput } from '../analyst/offlineAnalyst'
import { runFinderAnalyst, type FinderAnalysis } from '../analyst/finderAnalyst'
import { buildFinderPlan, type FinderInput } from '../../core/sensFinder'
import { createOpenRouterClient } from './openrouterClient'

const here = path.dirname(fileURLToPath(import.meta.url))

let storeHandle: StoreHandle | null = null
let keychain: Keychain | null = null
let finderKeychain: Keychain | null = null
let costState: CostTrackerState | null = null
let userDataDir: string | null = null

/**
 * Weapon-data verification (A.2 item 7): when the stored weapon data is
 * older than 30 days, the live datamine is fetched ONCE per app run and the
 * diff result is cached for the renderer's data-age indicator. The pipeline
 * never throws — a failed fetch is reported on the result — so the
 * non-blocking contract is honoured: the app always runs on the stored data.
 */
let weaponDataCheck: Promise<VerificationResult> | null = null

function getWeaponDataCheck(): Promise<VerificationResult> {
  if (weaponDataCheck === null) {
    weaponDataCheck = verifyWeaponData(Date.now(), fetch)
  }
  return weaponDataCheck
}

/**
 * webContents ids of windows this app created. E8: pointer lock is granted
 * for the app's own window only — the handler must not grant it to other
 * webContents sharing the default session.
 */
const ownWindowContents = new Set<number>()

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      // electron-vite emits the preload as .mjs because package.json is "type": "module".
      preload: path.join(here, '../preload/index.mjs'),
      sandbox: false
    }
  })

  const contentsId = win.webContents.id
  ownWindowContents.add(contentsId)
  win.on('closed', () => {
    ownWindowContents.delete(contentsId)
  })

  // Grant pointer lock for this app's own window only (E8).
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(permission === 'pointerLock' && ownWindowContents.has(wc.id))
  })

  win.on('ready-to-show', () => win.show())

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(path.join(here, '../renderer/index.html'))
  }

  return win
}

app.whenReady().then(() => {
  // Local storage via the main process (PART B 2). SQLite first; the store
  // falls back to JSON with a reported reason if the native binding cannot
  // load in this runtime.
  userDataDir = app.getPath('userData')
  storeHandle = openStore(userDataDir)
  keychain = openKeychain(userDataDir)
  finderKeychain = openKeychain(userDataDir, undefined, 'openrouter-key.bin')
  costState = loadCostState(userDataDir, new Date())

  ipcMain.handle('stage0:save', (_event, payload: unknown) => {
    if (storeHandle === null) throw new Error('store not ready')
    storeHandle.store.saveStage0(payload)
    return storeHandle.store.storageMode
  })
  ipcMain.handle('stage0:load', () => {
    if (storeHandle === null) throw new Error('store not ready')
    return { payload: storeHandle.store.loadStage0(), storageMode: storeHandle.store.storageMode, fallbackReason: storeHandle.fallbackReason }
  })
  ipcMain.handle('storage:mode', () => {
    if (storeHandle === null) throw new Error('store not ready')
    return { storageMode: storeHandle.store.storageMode, fallbackReason: storeHandle.fallbackReason }
  })

  // Resumable stage runs and solver decisions (M7 persistence). The renderer
  // owns the snapshot/payload schema; the main process validates the
  // surrounding record and never inspects the opaque parts.
  ipcMain.handle('runs:save', (_event, record: StageRunRecord) => {
    if (storeHandle === null) throw new Error('store not ready')
    storeHandle.store.saveStageRun(record)
    return true
  })
  ipcMain.handle('runs:list', () => {
    if (storeHandle === null) throw new Error('store not ready')
    return storeHandle.store.listStageRuns()
  })
  ipcMain.handle('runs:load', (_event, id: string) => {
    if (storeHandle === null) throw new Error('store not ready')
    return storeHandle.store.loadStageRun(id)
  })
  ipcMain.handle('solver:save', (_event, record: SolverRunRecord) => {
    if (storeHandle === null) throw new Error('store not ready')
    storeHandle.store.saveSolverRun(record)
    return true
  })
  ipcMain.handle('solver:list', () => {
    if (storeHandle === null) throw new Error('store not ready')
    return storeHandle.store.listSolverRuns()
  })
  ipcMain.handle('solver:load', (_event, id: string) => {
    if (storeHandle === null) throw new Error('store not ready')
    return storeHandle.store.loadSolverRun(id)
  })
  // Settings "data delete" (B10.4 #9): irreversible, so the renderer confirms with
  // the user before ever sending this; the main process does not ask again.
  ipcMain.handle('data:deleteAll', () => {
    if (storeHandle === null) throw new Error('store not ready')
    storeHandle.store.deleteAllData()
    return true
  })
  ipcMain.handle('weapons:dataStatus', () => getWeaponDataCheck())
  // Warm the verification up at startup so the indicator is ready when the
  // renderer first asks (fire-and-forget: the pipeline never rejects).
  void getWeaponDataCheck().catch(() => undefined)

  // LLM analyst (M10, PART B 9 / PART D E17). The API key never leaves the
  // main process: `analyst:hasKey` reports presence only, never the value.
  ipcMain.handle('analyst:hasKey', () => (keychain === null ? false : keychain.hasKey()))
  ipcMain.handle('analyst:setKey', (_event, apiKey: string) => {
    if (keychain === null) throw new Error('keychain not ready')
    keychain.setKey(apiKey)
    return true
  })
  ipcMain.handle('analyst:clearKey', () => {
    if (keychain === null) throw new Error('keychain not ready')
    keychain.clearKey()
    return true
  })
  ipcMain.handle('analyst:costState', () => {
    if (costState === null) throw new Error('cost tracker not ready')
    return costState
  })
  ipcMain.handle('analyst:setCostCap', (_event, capUsd: number) => {
    if (costState === null || userDataDir === null) throw new Error('cost tracker not ready')
    if (!Number.isFinite(capUsd) || capUsd < 0) throw new RangeError('capUsd must be a non-negative finite number')
    costState = { ...costState, capUsd }
    saveCostState(userDataDir, costState)
    return costState
  })
  ipcMain.handle(
    'analyst:analyze',
    async (
      _event,
      payload: { profile: PlayerProfile; initialSummary: string; offlineInput: OfflineAnalystInput; model: AnalyzeParams['model'] }
    ): Promise<AnalyzeResult> => {
      if (storeHandle === null || keychain === null || costState === null || userDataDir === null) {
        throw new Error('analyst not ready')
      }
      const apiKey = keychain.getKey()
      const result = await analyze({
        dataSource: createAnalystDataSource(storeHandle),
        profile: payload.profile,
        initialSummary: payload.initialSummary,
        model: payload.model,
        costState,
        now: new Date(),
        offlineInput: payload.offlineInput,
        client: apiKey === null ? null : createAnthropicClient(apiKey)
      })
      costState = result.costState
      saveCostState(userDataDir, costState)
      return result
    }
  )

  // Sensitivity finder (OpenRouter). Same key discipline as above: presence
  // only crosses the bridge. The plan is rebuilt here from the raw evidence —
  // the renderer never supplies the options the model chooses from.
  ipcMain.handle('finder:hasKey', () => (finderKeychain === null ? false : finderKeychain.hasKey()))
  ipcMain.handle('finder:setKey', (_event, apiKey: string) => {
    if (finderKeychain === null) throw new Error('keychain not ready')
    finderKeychain.setKey(apiKey)
    return true
  })
  ipcMain.handle('finder:clearKey', () => {
    if (finderKeychain === null) throw new Error('keychain not ready')
    finderKeychain.clearKey()
    return true
  })
  ipcMain.handle('finder:analyze', async (_event, payload: { input: FinderInput; model: string }): Promise<FinderAnalysis> => {
    if (finderKeychain === null) throw new Error('finder not ready')
    const model = typeof payload.model === 'string' ? payload.model.trim() : ''
    if (!/^[\w.\-/:]{1,120}$/.test(model)) throw new RangeError('model must be an OpenRouter model id')
    const plan = buildFinderPlan(payload.input)
    const apiKey = finderKeychain.getKey()
    return runFinderAnalyst({ client: apiKey === null ? null : createOpenRouterClient(apiKey), model, input: payload.input, plan })
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  storeHandle?.store.close()
  if (process.platform !== 'darwin') app.quit()
})
