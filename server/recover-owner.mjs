import {randomBytes} from 'node:crypto'
import {Client} from 'pg'
import {hashPassword} from './passwords.ts'

// An operator with local database access can recover the owner without email.
const login=process.argv[2]
if(!login || !process.stdout.isTTY)throw Error('Запустите из интерактивного терминала: node server/recover-owner.mjs ЛОГИН')
const client=new Client({connectionString:process.env.DATABASE_URL})
try{
  await client.connect()
  await client.query('BEGIN')
  const target=(await client.query(`SELECT u.id FROM users u WHERE u.login=$1 AND NOT u.disabled
    AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.role='admin' AND NOT m.delegated_admin) FOR UPDATE`,[login])).rows[0]
  if(!target)throw Error('Действующий владелец с таким логином не найден.')
  const temporary=randomBytes(24).toString('base64url')
  await client.query('UPDATE users SET hash=$1 WHERE id=$2',[await hashPassword(temporary),target.id])
  await client.query('DELETE FROM sessions WHERE user_id=$1',[target.id])
  await client.query('UPDATE account_links SET used_at=now() WHERE (target=$1 OR issuer=$1) AND used_at IS NULL',[target.id])
  await client.query("INSERT INTO security_events(request_id,action,resource,http_status) VALUES('local-operator','owner.password-recovery',$1,200)",[target.id])
  await client.query('COMMIT')
  process.stdout.write('Новый пароль для входа (смените в настройках): '+temporary+'\n')
}finally{await client.end()}
