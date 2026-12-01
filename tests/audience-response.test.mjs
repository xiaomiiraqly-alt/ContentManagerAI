import {test} from 'node:test'
import assert from 'node:assert/strict'
import {recommendedSlot} from '../src/audience-response.js'

test('recommendation uses comparable complete slots and a unique maximum',()=>{
  const early={day:1,hour:10,materials:5,placements:7,measured:7,average:4}
  const late={...early,hour:15,average:3}
  assert.deepEqual(recommendedSlot([early,late],'day'),early)
  assert.equal(recommendedSlot([early,late],'latest'),null)
  for(const other of [{...late,materials:4},{...late,measured:6},{...late,average:4}])
    assert.equal(recommendedSlot([early,other],'week'),null)
})
