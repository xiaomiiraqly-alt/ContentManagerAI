import {CircleX,TriangleAlert} from 'lucide-react'

const states={
  failed:{Icon:CircleX,label:'Ошибка отправки'},
  unknown:{Icon:TriangleAlert,label:'Отправка не подтверждена'},
}

export function DeliveryState({state,children}){
  const entry=states[state]
  if(!entry)return children ?? null
  const {Icon,label}=entry
  return <span className={'desk-delivery '+state}><Icon size={16} aria-hidden="true"/>{children ?? label}</span>
}
