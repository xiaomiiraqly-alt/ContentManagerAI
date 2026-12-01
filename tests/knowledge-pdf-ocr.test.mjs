import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,access} from 'node:fs/promises'
import {recognizePdfScans} from '../server/knowledge-pdf-ocr.mjs'

test('смешанный PDF сохраняет номера страниц, пустые страницы и очищает временные файлы',async()=>{
  const pdf=Buffer.from('%PDF-1.6 test'),png=Buffer.from('89504e470d0a1a0a0001','hex')
  const paths=new Set(),numbers=[],original=['Слой текста','','Ещё текст','']
  let count=0
  const execute=async(program,args,opts)=>{
    assert.ok(opts.timeout>0 && opts.timeout<=30000)
    if(program==='pdftoppm'){
      numbers.push(args[1])
      assert.equal(args[1],args[3])
      const path=args.at(-1);paths.add(path)
      assert.deepEqual(await readFile(path),pdf)
      return {stdout:png}
    }
    assert.equal(program,'tesseract')
    const [image,...opts2]=args
    assert.deepEqual(opts2,['stdout','-l','rus+eng'])
    paths.add(image)
    assert.deepEqual(await readFile(image),png)
    return {stdout:Buffer.from(++count===1?' Страница\r\nдва ':'\n')}
  }
  assert.deepEqual(await recognizePdfScans(pdf,original,{execute}),['Слой текста','Страница\nдва','Ещё текст',''])
  assert.deepEqual(numbers,['2','4'])
  assert.equal(original[1],'')
  for(const path of paths)await assert.rejects(access(path),{code:'ENOENT'})
  const skipped=async()=>assert.fail('Обработчик не требуется')
  assert.deepEqual(await recognizePdfScans(pdf,['Есть текст'],{execute:skipped}),['Есть текст'])
  await assert.rejects(recognizePdfScans(pdf,Array(13).fill(''),{execute:skipped}),{statusCode:413})
  await assert.rejects(recognizePdfScans(pdf,[''],{execute:async()=>{throw Object.assign(new Error(),{code:'ENOENT'})}}),{statusCode:503})
})
