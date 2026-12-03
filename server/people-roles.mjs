import {sql} from 'drizzle-orm'
import {z} from 'zod'

export const staffRole=z.enum(['editor','approver','administrator'])
export const storedRole=role=>role==='administrator'?'admin':role

export function canManageAccount(actorId,target,org){
  return sql`(${target}<>${actorId} AND EXISTS (SELECT 1 FROM memberships t WHERE t.user_id=${target} AND t.org_id=${org})
    AND NOT EXISTS (SELECT 1 FROM memberships t WHERE t.user_id=${target} AND (
      (t.role='admin' AND NOT t.delegated_admin) OR NOT EXISTS (SELECT 1 FROM memberships a WHERE a.user_id=${actorId}
      AND a.org_id=t.org_id AND a.role='admin' AND (NOT t.delegated_admin OR NOT a.delegated_admin)))))`
}

export async function peopleManager(tx,actor,org,fail){
  const row=(await tx.execute(sql`SELECT m.delegated_admin FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${org} AND u.id=${actor.id} AND NOT u.disabled AND m.role='admin' FOR SHARE OF m,u`)).rows[0]
  if(!row)fail(403,'Управление сотрудниками доступно владельцу и администратору организации.')
  return {owner:!row.delegated_admin}
}

export function checkStaffRole(manager,role,fail){
  if(role==='administrator' && !manager.owner)fail(403,'Назначить или изменить администратора может владелец организации.')
}
