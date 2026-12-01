import {sql} from 'drizzle-orm'
export async function organizationProfile(db,org){
  return (await db.execute(sql`SELECT revision,value FROM editorial_settings WHERE org_id=${org} AND kind='profile' AND scope='' ORDER BY revision DESC LIMIT 1`)).rows[0]||{revision:0,value:{}}
}
export async function trialEvidence(db,org,type,id=null){
  if(type==='generation')return (await db.execute(sql`SELECT id,model AS label,finished_at AS at FROM ai_operations WHERE org_id=${org} AND action='generate' AND response_status=200 AND finished_at IS NOT NULL AND (${id}::uuid IS NULL OR id=${id}::uuid) ORDER BY finished_at DESC LIMIT 30`)).rows
  return (await db.execute(sql`SELECT d.id,c.display_name||' · '||p.title AS label,d.posted_at AS at FROM channel_deliveries d JOIN channels c ON c.id=d.channel_id JOIN materials p ON p.id=d.material_id AND p.org_id=c.org_id WHERE c.org_id=${org} AND d.state='sent' AND NULLIF(d.external_id,'') IS NOT NULL AND (${id}::uuid IS NULL OR d.id=${id}::uuid) ORDER BY d.posted_at DESC LIMIT 30`)).rows
}
