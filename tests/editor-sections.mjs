export async function editorStep(page,name) {
  await page.getByRole('navigation',{name:'Разделы редактора'}).getByRole('button',{name,exact:true}).click()
}

export async function editorTools(page) {
  await editorStep(page,'Текст')
  const tools=page.locator('.editor-writing-tools')
  if (!await tools.evaluate(node=>node.open)) await tools.locator(':scope > summary').click()
}

export async function openPublication(page,url,title) {
  const material=(await (await page.request.get(url+'/api/posts')).json()).find(post=>post.title===title)
  if(!material)throw Error('Не найден тестовый материал: '+title)
  await page.goto(url+'/#post/'+encodeURIComponent(material.id))
  await page.waitForFunction(expected=>document.querySelector('.post-editor input[name=title]')?.value===expected,title)
  await editorStep(page,'Публикация')
}
