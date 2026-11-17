import { app, BrowserWindow, session } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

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
      preload: path.join(here, '../preload/index.js'),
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
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
