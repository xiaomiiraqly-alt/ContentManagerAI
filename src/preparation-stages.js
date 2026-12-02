export const stages=['Идея','Запланировано','Требуются материалы','В работе','Черновик','На проверке','На согласовании',
  'Согласовано','Готово к публикации','Опубликовано','Отклонено','Возвращено на доработку','Отложено','Ошибка публикации','Архивировано']
export function visibleStage(post){
  if(post.status==='published')return 'Опубликовано'
  if(post.status==='ready')return 'Готово к публикации'
  return post.preparationStage || (post.status==='review'?'На проверке':'Черновик')
}
