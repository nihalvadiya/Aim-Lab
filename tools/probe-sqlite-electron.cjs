/* Electron main-process probe: does better-sqlite3 load inside Electron 45? */
const { app } = require('electron')

app.whenReady().then(() => {
  try {
    const Database = require('better-sqlite3')
    const db = new Database(':memory:')
    db.exec('CREATE TABLE t (a INTEGER)')
    db.prepare('INSERT INTO t VALUES (?)').run(42)
    const row = db.prepare('SELECT a FROM t').get()
    console.log('SQLITE_IN_ELECTRON_OK', JSON.stringify(row), 'node', process.versions.node, 'modules', process.versions.modules)
    db.close()
  } catch (e) {
    console.log('SQLITE_IN_ELECTRON_FAIL', e && e.message ? e.message.slice(0, 160) : String(e))
  }
  app.quit()
})
