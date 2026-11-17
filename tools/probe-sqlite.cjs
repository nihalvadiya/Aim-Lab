console.log('before-load')
try {
  const Database = require('better-sqlite3')
  const db = new Database(':memory:')
  db.exec('CREATE TABLE t (a INTEGER)')
  db.prepare('INSERT INTO t VALUES (?)').run(42)
  console.log('better-sqlite3 OK:', JSON.stringify(db.prepare('SELECT a FROM t').get()), 'node', process.version)
} catch (e) {
  console.log('catchable error:', e && e.message ? e.message.slice(0, 200) : String(e))
}
console.log('after-load')
