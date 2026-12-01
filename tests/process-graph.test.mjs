import test from 'node:test'
import assert from 'node:assert/strict'
import {advanceProcess,validateProcess} from '../src/process-graph.js'

const step=(id,kind,needs=[],template='',condition)=>({id,label:id,kind,needs,template,condition})
const process=(...steps)=>({name:'Процесс',steps})

test('цикл, дубли, опасные ID, неверные подстановки и условия отклоняются',()=>{
  const inputs=[
    process(step('constructor','input')),process(step('source','input'),step('source','template')),
    process(step('a','template',['b']),step('b','template',['a'])),process(step('a','template',['b'])),
    process(step('a','input'),step('b','template',[],'{{a}}')),process(step('a','template',[],'{{bad.key}}')),
    process(step('a','template',[],'',{step:'b',equals:''})),process(step('a','template',[], 'x'.repeat(8001)))
  ]
  for(const input of inputs)assert.equal(typeof validateProcess(input),'string')
})

test('порядок объявления не влияет на ветви, ожидание согласования и возобновление',()=>{
  const graph=process(step('publish','template',['approval'],'{{approval}}!'),step('sidebar','template',[],'{{input}}'),
    step('approval','approval',['source'],'Проверьте: {{source}}'),step('source','input'))
  assert.equal(validateProcess(graph),null)
  const first=advanceProcess(graph,{},'План')
  assert.deepEqual(first.approval,{status:'waiting',result:'Проверьте: План'})
  assert.equal(first.sidebar.result,'План')
  assert.equal(first.publish.status,'pending')
  const next=advanceProcess(graph,{...first,approval:{status:'done',result:'Согласовано'}},'Изменённый вход')
  assert.deepEqual(next.publish,{status:'done',result:'Согласовано!'})
  assert.equal(next.sidebar.result,'План')
  assert.equal(first.approval.status,'waiting')
})

test('пропуск распространяется, подстановка не запускает повторный разбор результата',()=>{
  const graph=process(step('a','input'),step('b','template',['a'],'{{a}}',{step:'a',equals:'да'}),
    step('c','approval',['b']),step('leaf','template',['a'],'{{a}}'))
  const state=advanceProcess(graph,{},'{{input}}')
  assert.equal(state.b.status,'skipped')
  assert.equal(state.c.status,'skipped')
  assert.equal(state.leaf.result,'{{input}}')
  assert.equal(advanceProcess(graph,{},'да').b.result,'да')
})

test('ошибка размера сохраняется; после явного повтора завершается только нужная ветвь',()=>{
  const graph=process(step('long','template',[],'{{input}}{{input}}'),step('later','template',['long'],'{{long}}'),step('other','template',[],'готово'))
  const failed=advanceProcess(graph,{},'x'.repeat(20000))
  assert.equal(failed.long.status,'failed')
  assert.equal(failed.later.status,'pending')
  assert.equal(failed.other.status,'done')
  assert.equal(advanceProcess(graph,failed,'ok').long.status,'failed')
  const retried=advanceProcess(graph,{...failed,long:{status:'pending'}},'ok')
  assert.equal(retried.later.result,'okok')
})

test('модельный шаг требует версию промпта и соблюдает условие входа',()=>{
  const model={...step('draft','model',['source'],'Проверь: {{source}}',{step:'source',equals:'Да'}),promptVersion:'v2'}
  const graph=process(model,step('source','input'),step('parallel','template',[],'Готово'),step('preview','template',['draft'],'Итог: {{draft}}'))
  assert.match(validateProcess(process({...model,promptVersion:''},step('source','input'))),/верс/)
  assert.match(validateProcess(process({...model,model:78},step('source','input'))),/модели/)
  assert.equal(advanceProcess(graph,{},'Нет').draft.status,'skipped')
  const first=advanceProcess(graph,{},'Да')
  assert.deepEqual(first.draft,{status:'queued',prompt:'Проверь: Да',promptVersion:'v2',model:''})
  assert.equal(first.parallel.status,'done')
  assert.equal(first.preview.status,'pending')
  for(const status of ['queued','running','deferred']){
    const saved={...first.draft,status,jobId:'job-5',lease:{token:'lease-id'},retryAt:123}
    const next=advanceProcess(graph,{...first,draft:saved},'Обновлённый вход')
    assert.deepEqual(next.draft,saved)
    assert.equal(next.draft.lease,saved.lease)
    assert.equal(next.preview.status,'pending')
  }
  const done=advanceProcess(graph,{...first,draft:{status:'done',result:'Черновик'}},'Да')
  assert.equal(done.preview.result,'Итог: Черновик')
  const named=process({...model,model:'local:latest'},step('source','input'))
  assert.equal(advanceProcess(named,{},'Да').draft.model,'local:latest')
})
