import {Pool} from 'pg'

// pg-pool can resolve end() before the sockets of its idle clients have closed.
export function testDatabasePool(options) {
  const pool = new Pool(options)
  const clients = new Set()
  pool.on('connect', client => {
    const closed = new Promise(resolve => client.once('end', resolve))
    clients.add(closed)
    closed.then(() => clients.delete(closed))
  })
  async function closePool() {
    await pool.end()
    await Promise.all(clients)
  }
  return {pool, closePool}
}
