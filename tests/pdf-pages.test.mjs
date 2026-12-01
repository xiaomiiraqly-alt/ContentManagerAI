import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,access} from 'node:fs/promises'
import {extractPdfPages} from '../server/pdf-pages.mjs'

const bytes=Buffer.from('%PDF-1.6\nfixture')
test('локальный PDF сохраняет номера пустых страниц и удаляет временный вход',async()=>{
  let path
  const pages=await extractPdfPages(bytes,{execute:async(name,args,options)=>{
    assert.equal(name,'pdftotext')
    assert.deepEqual(args.slice(0,6),['-enc','UTF-8','-f','1','-l','501'])
    path=args.at(-2)
    assert.equal(args.at(-1),'-')
    assert.deepEqual(await readFile(path),bytes)
    assert.equal(options.timeout,30000)
    return {stdout:Buffer.from('\fТекст\r\nстраницы\f\f')}
  }})
  assert.deepEqual(pages,['','Текст\nстраницы',''])
  await assert.rejects(access(path),{code:'ENOENT'})
  assert.deepEqual(await extractPdfPages(bytes,{execute:async()=>({stdout:'\f'})}),[''])
})
test('некорректный PDF, лимиты и недоступность обработчика',async()=>{
  await assert.rejects(extractPdfPages(Buffer.from('text')),{statusCode:422})
  await assert.rejects(extractPdfPages(Buffer.alloc(20*1024*1024+1)),{statusCode:413})
  for(const [failure,statusCode] of [[{code:'ENOENT'},503],[{killed:true},503],[{code:1},422],[{code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'},413]]){
    await assert.rejects(extractPdfPages(bytes,{execute:async()=>{throw failure}}),{statusCode})
  }
  await assert.rejects(extractPdfPages(bytes,{execute:async()=>({stdout:'\f'.repeat(501)})}),{statusCode:413})
})
