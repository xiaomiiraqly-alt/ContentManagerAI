import fs from 'node:fs'
import assert from 'node:assert/strict'
const read = name => fs.readFileSync(name, 'utf8')
const tasks = [...read('CHECKLIST.md').matchAll(/^## (E\d+) · (.+)\r?\n\s*Выпуск (\d+)[^\n]*?· (R\d+) · (V\d+)\. Зависимости — ([^\n]+)\n\s*([^\n]+)/gm)]
const requirements = [...read('REQUIREMENTS.md').split('!! Исходные')[0].matchAll(/^- \*\*(R\d+)\*\*.*?Реализация (E\d+), тест (V\d+)\./gm)]
const tests = [...read('TEST_PLAN.md').matchAll(/^- \*\*(V\d+)\*\* · (R\d+) · (E\d+)\./gm)]
const map = entries => { const result = new Map(entries.map(x=>[x[1],x])); assert.equal(result.size,entries.length,'Повтор ID');return result }
const byTask=map(tasks), byReq=map(requirements), byTest=map(tests)
assert.ok(tasks.length && tests.length && requirements.length)
const done = new Set()
function visit(id, path=new Set()) {
  if(done.has(id)) return
  assert.ok(!path.has(id),'Цикл '+id)
  const task=byTask.get(id)
  assert.ok(task,'Отсутствует '+id)
  for(const dep of task[6].match(/E\d+/g)||[]) {
    assert.ok(Number(byTask.get(dep)?.[3])<=Number(task[3]),'Зависимость от будущего выпуска')
    visit(dep,new Set([...path,id]))
  }
  assert.ok(task[7].includes('Приёмка —') && task[7].includes(' → '))
  assert.equal(byReq.get(task[4])?.[2],id)
  assert.equal(byTest.get(task[5])?.[3],id)
  done.add(id)
}
for(const task of tasks) visit(task[1])
for(const [,id,task,test] of requirements) {assert.equal(byTask.get(task)?.[4],id); assert.ok(byTest.has(test))}
for(const name of fs.readdirSync('.').filter(x=>x.endsWith('.md'))) {
  for(const [,target] of read(name).matchAll(/\]\(([^\s():#]+\.md)(?:#[^)]*)?\)/g)) assert.ok(fs.existsSync(target),'Битая ссылка '+target)
}
console.log({requirements:requirements.length,tasks:tasks.length,releases:new Set(tasks.map(t=>t[3])).size,tests:tests.length,unmapped:0,missingCriteria:0,brokenDependencies:0})
