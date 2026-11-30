// Drives the running Electron app over the DevTools protocol (port 9333). See PROJECT_STATE.md "Launching the real app".
// Usage: node --experimental-websocket tools/drive-app.mjs <screenshotDir> '[{"click":"Settings","wait":800,"shot":"name"},{"js":"expr"}]'
import fs from 'node:fs'

const S = process.argv[2]
const steps = JSON.parse(process.argv[3])
const targets = await (await fetch('http://127.0.0.1:9333/json')).json()
const page = targets.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))

let id = 0
const pending = new Map()
const errors = []
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data)
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg)
    pending.delete(msg.id)
  } else if (msg.method === 'Runtime.exceptionThrown') {
    errors.push('EXCEPTION: ' + (msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text))
  } else if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
    errors.push(msg.params.type.toUpperCase() + ': ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300))
  }
}
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const i = ++id
    pending.set(i, resolve)
    ws.send(JSON.stringify({ id: i, method, params }))
  })
const evalJs = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await send('Runtime.enable')
await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', {
  width: Number(process.argv[4]) || 1280,
  height: Number(process.argv[5]) || 900,
  deviceScaleFactor: 1,
  mobile: false
})

for (const step of steps) {
  if (step.click) {
    const ok = await evalJs(`(() => { const el = [...document.querySelectorAll('button, summary')].find(b => b.textContent.trim().startsWith(${JSON.stringify(step.click)})); if (!el) return false; el.click(); return true })()`)
    console.log(`click "${step.click}":`, ok)
  }
  if (step.js) console.log('js ->', await evalJs(step.js))
  await sleep(step.wait ?? 700)
  if (step.shot) {
    const r = await send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(`${S}/${step.shot}.png`, Buffer.from(r.result.data, 'base64'))
    console.log('shot', step.shot)
  }
}
console.log('ERRORS:', errors.length ? '\n' + errors.join('\n') : 'none')
ws.close()
