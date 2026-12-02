import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {pageGrid,tableFromGrid,tsvWords} from '../server/pdf-table-grid.mjs'
test('линии растровой таблицы восстанавливают объединённый заголовок, строки и координаты OCR',async()=>{
  const svg='<svg width="200" height="160"><rect width="200" height="160" fill="white"/><path fill="none" stroke="black" stroke-width="2" d="M20 20H180V140H20ZM20 60H180M20 100H180M100 60V140"/></svg>'
  const bytes=await sharp(Buffer.from(svg)).png().toBuffer(),grid=await pageGrid(bytes)
  assert.ok(grid)
  const tsv='level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n5\t1\t1\t1\t1\t1\t40\t30\t30\t10\t99\tПоказатели\n5\t1\t1\t1\t2\t1\t110\t70\t20\t12\t90\t42'
  const table=tableFromGrid(grid,tsvWords(tsv))
  assert.equal(table.rows[0][0].text,'Показатели');assert.equal(table.rows[0][0].colspan,2)
  assert.equal(table.rows[1][1].text,'42')
})
