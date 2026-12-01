import test from 'node:test'
import assert from 'node:assert/strict'
import {zipSync,strToU8} from 'fflate'
import {extractKnowledgePages} from '../server/knowledge-extract.mjs'

const file=entries=>Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([name,value])=>[name,strToU8(value)]))))
const read=(value,name)=>extractKnowledgePages(typeof value==='string'?Buffer.from(value):value,name)
test('текст и HTML сохраняют части, исключают служебные блоки и внешние сущности',async()=>{
  assert.deepEqual(await read('Введение\r\n\r\nОснова\f\fПриложение','Текст.TXT'),['Введение','Основа','','Приложение'])
  assert.deepEqual(await read('<!DOCTYPE html><html><body><main><p>Первый</p><script>hidden</script><style>body{}</style><p>Второй &amp; третий</p></main></body></html>','a.html'),['Первый','Второй & третий'])
  await assert.rejects(read('<!DOCTYPE html SYSTEM "file:///test"><p>текст</p>','x.html'),{statusCode:422})
  await assert.rejects(read('abc','bad.doc'),{statusCode:422})
  await assert.rejects(read('abc','bad.pdf'),{statusCode:422})
})
test('DOCX извлекает абзацы, таблицу и явные разрывы раздела и страницы',async()=>{
  const document='<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>Один</w:t><w:br w:type="page"/><w:t>Два</w:t></w:r></w:p><w:p><w:pPr><w:sectPr/></w:pPr></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Лес</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Степь</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>'
  assert.deepEqual(await read(file({'word/document.xml':document}),'a.docx'),['Один','Два','Лес \tСтепь'])
  await assert.rejects(read(file({'word/document.xml':'<!DOCTYPE bad><document/>'}),'a.docx'),{statusCode:422})
  await assert.rejects(read(file({'word/document.xml':document,'../unsafe':'x'}),'a.docx'),{statusCode:422})
  await assert.rejects(read(file({'word/document.xml':'x'.repeat(8*1024*1024+1)}),'a.docx'),{statusCode:413})
})
test('XLSX использует порядок книги, общий словарь и сохранённые значения формул',async()=>{
  const files={
    'xl/workbook.xml':'<workbook xmlns:r="urn:id"><sheets><sheet name="Первый" r:id="b"/><sheet name="Второй" r:id="a"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="a" Type="urn:/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="b" Type="urn:/worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml':'<sst><si><r><t>Нацио</t></r><r><t>нальный</t></r></si></sst>',
    'xl/worksheets/sheet2.xml':'<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><f>SECRET()</f><v>42</v></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c t="inlineStr"><is><t>Лес</t></is></c></row></sheetData></worksheet>'
  }
  assert.deepEqual(await read(file(files),'Книга.xlsx'),['Первый\nНациональный\t\t42','Второй\nЛес'])
  files['xl/_rels/workbook.xml.rels']=files['xl/_rels/workbook.xml.rels'].replace('Target="/xl/', 'TargetMode="External" Target="https://else.example/xl/')
  await assert.rejects(read(file(files),'a.xlsx'),{statusCode:422})
})
