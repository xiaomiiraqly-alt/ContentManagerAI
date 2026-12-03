import {sql} from 'drizzle-orm'

function forbidden(statusCode,message){
  throw Object.assign(new Error(message),{statusCode})
}

export async function requireOrganizationOwner(tx,actor,org,fail=forbidden){
  const found=await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.user_id=${actor.id??actor} AND m.org_id=${org}
      AND m.role='admin' AND NOT m.delegated_admin AND NOT u.disabled FOR SHARE OF m,u`)
  if(!found.rowCount)fail(403,'Доступно только владельцу организации.')
}

export async function requireWorkspaceOwner(tx,actor,fail=forbidden){
  const owned=await tx.execute(sql`SELECT m.org_id FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.user_id=${actor.id??actor} AND m.role='admin' AND NOT m.delegated_admin AND NOT u.disabled
    ORDER BY m.org_id FOR SHARE OF m,u`)
  const organizations=await tx.execute(sql`SELECT count(*)::int AS total FROM organizations`)
  if(!owned.rowCount || owned.rowCount!==organizations.rows[0].total)fail(403,'Доступно только владельцу всего рабочего пространства.')
}
