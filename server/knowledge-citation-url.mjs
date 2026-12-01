import {z} from 'zod'

export const externalSourceUrl=z.url({protocol:/^https?$/}).max(2048).refine(value=>{
  const parsed=URL.parse(value)
  return parsed!==null && !parsed.username && !parsed.password
})
