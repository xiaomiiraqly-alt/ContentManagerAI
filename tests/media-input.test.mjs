import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile, stat} from 'node:fs/promises'
import {dirname} from 'node:path'
import {withMediaInput} from '../server/media-input.mjs'

test('media tools receive isolated snapshots, cleaned after success and failure', async () => {
  const bytes = Buffer.from('original')
  const locations = []
  await withMediaInput(bytes, async first => {
    locations.push(first)
    bytes.fill(0)
    await assert.rejects(withMediaInput(bytes, async second => {
      locations.push(second)
      assert.notEqual(dirname(first), dirname(second))
      assert.deepEqual(await readFile(second), bytes)
      throw new Error('processor failed')
    }), /processor failed/)
    assert.equal(await readFile(first, 'utf8'), 'original')
  })
  for (const location of locations) {
    await assert.rejects(stat(dirname(location)), {code: 'ENOENT'})
  }
})
