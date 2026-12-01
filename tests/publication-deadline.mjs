import assert from 'node:assert/strict'
import { summarizePosts, publicationStreaks } from '../src/analytics.js'
import { todayKey,moscowMinute } from '../src/calendar.js'

const base={date:'2026-12-01',status:'ready',platforms:['vk']}
const posts=[{...base,time:'23:58'},{...base,time:''},{...base,status:'published',time:'09:00'}]
function counts(utc) {
  const instant=new Date(utc)
  return summarizePosts(posts,{start:base.date,end:base.date},todayKey(instant),moscowMinute(instant)).statuses
}
assert.deepEqual(counts('2026-12-01T20:58:59Z'),{planned:2,missed:0,published:1})
assert.deepEqual(counts('2026-12-01T20:59:00Z'),{planned:1,missed:1,published:1})
assert.deepEqual(counts('2026-12-01T21:00:00Z'),{planned:0,missed:2,published:1})

const today='2026-12-02'
const series=['2026-11-30','2026-12-01'].map(date=>({...base,date,status:'published'}))
const pending={...base,date:today,time:'10:00'}
assert.deepEqual(publicationStreaks([...series,pending],today,'10:00'),{current:2,longest:1})
assert.deepEqual(publicationStreaks([...series,pending],today,'10:01'),{current:0,longest:1})
assert.deepEqual(publicationStreaks([...series,{...pending,time:''}],today,'23:59'),{current:2,longest:1})
assert.deepEqual(publicationStreaks([...series,{...pending,status:'published'}],today,'10:01'),{current:3,longest:2})
