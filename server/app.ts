import {reviseSeriesDrafts} from './series-planning.mjs'
import {createEcologyDraft} from './ecology-planning.mjs'
import {requireOrganizationOwner} from './owner-access.mjs'
import {frameInput} from './visual-layout.mjs'
import {registerVideoLibrary} from './video-library.mjs'
import {registerMediaAcquisition} from './media-acquisition.mjs'
import {dataClass,sensitivityFlags,registerDataPolicy,ensurePublicationAllowed} from './data-policy.mjs'
import {registerMaterialWindow} from './material-window.mjs'
import {registerPublicationConnections} from './publication-connections.mjs'
import {registerManagedSecrets} from './managed-secrets.mjs'
import {registerSecurityLog} from './security-log.mjs'
import {registerHttpContract,rewriteApiVersion} from './http-contract.mjs'
import {registerAccounts} from './account-management.mjs'
import {canManageAccount,checkStaffRole,peopleManager,staffRole,storedRole} from './people-roles.mjs'
import {registerAssetRecognition} from './asset-recognition.mjs'
import {editorialTasks} from '../src/editorial-tasks.js'
import {registerEditorialRepeats} from './editorial-repeats.mjs'
import {checkRubricFrequency} from './rubric-frequency.mjs'
import {registerFactResearch} from './fact-research.mjs'
import {independentReleaseReview} from './material-release-review.mjs'
import {criticalReview} from '../src/editorial-evidence.js'
import {registerArchivePractice} from './archive-practice.mjs'
import {archiveEntry,archiveBatch,insertArchiveItems,registerArchiveImports} from './archive-imports.mjs'
import {registerPublicationPreflight} from './publication-preflight.mjs'
import {registerEditorialCatalog,rubricSchema,checkRubricRelease} from './editorial-catalog.mjs'
import {registerJobOverview} from './job-overview.mjs'
import {registerMaterialNotifications} from './material-notifications.mjs'
import {checkPreparation,validatePreparation} from './preparation.mjs'
import {registerProductionEvents} from './production-events.mjs'
import {registerMediaLibrary} from './media-library.mjs'
import {registerEditorPrompts} from './editor-prompts.mjs'
import {fileDigest,verifiedStream} from './file-digest.mjs'
import {registerAssetUploads} from './asset-uploads.mjs'
import {registerPhotoVariants} from './photo-variants.mjs'
import {registerPhotoCredits} from './photo-credits.mjs'
import {registerAssetRights,rightsFields} from './asset-rights.mjs'
import {runSourceSearch} from './source-search.mjs'
import {registerSourcePages} from './source-pages.mjs'
import {enqueueEditorAi,registerDeferredEditorAi} from './deferred-editor-ai.mjs'
import {registerFreeAiProviders} from './free-ai-providers.mjs'
import {administersAllOrganizations,registerAiChannelRoutes} from './ai-channel-routes.mjs'
import {registerOperationsOverview} from './operations-overview.mjs'
import {knowledgeRef,materialSource,verifyKnowledgeCitations} from './knowledge-citations.mjs'
import {registerKnowledgeDocuments} from './knowledge-documents.mjs'
import {registerGlobalSearch} from './global-search.mjs'
import {registerTransferRules} from './transfer-rules.mjs'
import {registerInteragencyTransfers} from './interagency-transfers.mjs'
import {registerInteragencyReview} from './interagency-review.mjs'
import {registerBatchDraft} from './batch-draft.mjs'
import {registerProcessBatches} from './process-batches.mjs'
import {registerAutonomousPlans} from './autonomous-plans.mjs'
import {registerProcessWorkerControl} from './process-worker-control.mjs'
import {registerEditorialProcesses} from './editorial-processes.mjs'
import {registerArchiveReuse} from './archive-reuse.mjs'
import {registerFeedMonitor} from './feed-monitor.mjs'
import {registerPlacementStatistics} from './placement-statistics.mjs'
import {registerPlacementEdits} from './placement-edits.mjs'
import {registerDeliveryRoutes} from './delivery-routes.mjs'
import {eligibleAssignee,seriesTemplates,previewSeries,applySeries} from './series-planning.mjs'

import {scheduleIdeas} from './joint-plan.mjs'
import {planIdeas} from './idea-plan.mjs'
import {initialMatrix} from './content-matrix.mjs'
import {withMediaInput} from './media-input.mjs'
import {exportVideo} from './video-export.mjs'
import {summarizeChannelStyle} from '../src/style-examples.js'
import {runEditorialAi,monthlyAiLimit} from './editorial-ai.mjs'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import serveStatic from '@fastify/static'
import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { randomUUID, randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { hashPassword, verifyPassword } from './passwords.ts'
import { readFile, readdir, mkdir, writeFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
const unknownUserHash=await hashPassword(randomBytes(32).toString('hex'))
const digest = (s:string) => createHash('sha256').update(s).digest('hex')
const pool = new pg.Pool({connectionString:process.env.DATABASE_URL})
const db = drizzle(pool)
await db.transaction(async tx=>{
  await tx.execute(sql`SELECT pg_advisory_xact_lock(684204)`)
  await tx.execute(sql`CREATE TABLE IF NOT EXISTS schema_versions(version int PRIMARY KEY)`)
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=1`)).rowCount){
    await tx.execute(sql.raw(await readFile(new URL('./001.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(1)`)
  }
  await tx.execute(sql`CREATE TABLE IF NOT EXISTS assets(id uuid PRIMARY KEY,org_id text REFERENCES organizations NOT NULL,name text NOT NULL, bytes int NOT NULL, state text NOT NULL DEFAULT 'quarantine')`)
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=2`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./002.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(2)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=3`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./003.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(3)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=4`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./004.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(4)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=5`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./005.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(5)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=6`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./006.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(6)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=7`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./007.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(7)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=8`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./008.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(8)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=9`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./009.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(9)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=10`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./010.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(10)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=11`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./011.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(11)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=12`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./012.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(12)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=13`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./013.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(13)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=14`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./014.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(14)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=15`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./015.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(15)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=16`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./016.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(16)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=17`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./017.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(17)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=18`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./018.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(18)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=19`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./019.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(19)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=20`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./020.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(20)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=21`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./021.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(21)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=22`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./022.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(22)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=23`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./023.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(23)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=24`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./024.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(24)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=25`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./025.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(25)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=26`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./026.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(26)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=27`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./027.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(27)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=28`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./028.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(28)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=29`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./029.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(29)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=30`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./030.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(30)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=31`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./031.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(31)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=32`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./032.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(32)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=33`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./033.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(33)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=34`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./034.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(34)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=35`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./035.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(35)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=36`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./036.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(36)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=37`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./037.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(37)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=38`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./038.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(38)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=39`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./039.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(39)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=40`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./040.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(40)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=41`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./041.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(41)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=42`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./042.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(42)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=43`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./043.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(43)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=44`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./044.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(44)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=45`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./045.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(45)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=46`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./046.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(46)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=47`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./047.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(47)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=48`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./048.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(48)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=49`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./049.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(49)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=50`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./050.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(50)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=51`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./051.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(51)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=52`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./052.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(52)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=53`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./053.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(53)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=54`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./054.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(54)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=55`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./055.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(55)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=56`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./056.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(56)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=57`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./057.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(57)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=58`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./058.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(58)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=59`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./059.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(59)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=60`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./060.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(60)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=61`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./061.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(61)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=62`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./062.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(62)`)
  }
  if (!(await tx.execute(sql`SELECT version FROM schema_versions WHERE version=63`)).rowCount) {
    await tx.execute(sql.raw(await readFile(new URL('./063.sql',import.meta.url),'utf8')))
    await tx.execute(sql`INSERT INTO schema_versions VALUES(63)`)
  }
  const migrations=(await readdir(new URL('./',import.meta.url)))
    .filter(name=>/^\d{3}\.sql$/.test(name) && Number(name.slice(0,3))>=64).sort()
  for(const filename of migrations){
    const version=Number(filename.slice(0,3))
    if(!(await tx.execute(sql`SELECT 1 FROM schema_versions WHERE version=${version}`)).rowCount){
      await tx.execute(sql.raw(await readFile(new URL(filename,import.meta.url),'utf8')))
      await tx.execute(sql`INSERT INTO schema_versions VALUES(${version})`)
    }
  }
})
const vault=resolve(process.env.FILE_ROOT || './var/private')
await mkdir(vault,{recursive:true})
const app=Fastify({rewriteUrl:rewriteApiVersion,bodyLimit:12*1024*1024,genReqId:()=>randomUUID()})
await app.register(cookie)
await app.register(rateLimit,{
  max:100,timeWindow:'1 minute',
  allowList:req=>!req.url.startsWith('/api/'),
  keyGenerator:req=>[req.ip,req.method,req.routeOptions.url].join('|')
})
function fail(statusCode:number,message:string):never {throw Object.assign(new Error(message),{statusCode})}
registerHttpContract(app,fail,(await db.execute(sql`SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema=current_schema()`)).rows)
app.addHook('onRequest',async req=>{
  if(!['GET','HEAD','OPTIONS'].includes(req.method) && req.routeOptions.config?.telegramObservation!==true && req.routeOptions.config?.intakeBot!==true && req.headers['x-editor-request']!=='1') fail(403,'Запрос отклонён')
})
async function user(req){const token=req.cookies.session
  if(!token)fail(401,'Войдите в систему')
  const r=await db.execute(sql`SELECT u.id,u.login FROM sessions s JOIN users u ON u.id=s.user_id WHERE digest=${digest(token)} AND expires_at>now() AND NOT disabled`)
  if(!r.rows[0])fail(401,'Сессия завершена')
  req.auditActor=r.rows[0].id
  return r.rows[0]}
registerSecurityLog(app,db,user,fail)
registerDataPolicy(app,db,user,fail)
registerManagedSecrets(app,db,user,fail)
registerPublicationConnections(app,db,user,fail)
registerAccounts(app,db,user,fail)
registerDeliveryRoutes(app,db,user,fail)
registerPlacementEdits(app,db,user,fail)
registerMediaLibrary(app,db,user,fail)
registerProductionEvents(app,db,user,fail)
registerMaterialNotifications(app,db,user,fail)
registerEditorialCatalog(app,db,user,fail)
registerPublicationPreflight(app,db,user,fail,vault)
registerJobOverview(app,db,user,fail)
registerArchivePractice(app,db,user,vault)
registerArchiveImports(app,db,user,requireMaterialEditor,fail)
registerOperationsOverview(app,db,user,fail)
registerFreeAiProviders(app,db,user,fail)
registerAiChannelRoutes(app,db,user,fail)
registerEditorPrompts(app,db,user,fail)
registerDeferredEditorAi(app,db,user,fail)
registerSourcePages(app,db,user,fail)
registerAssetRights(app,db,user,fail)
registerPhotoCredits(app,db,user,fail,{root:vault})
registerPhotoVariants(app,db,user,fail,{root:vault})
registerGlobalSearch(app,db,user,fail)
registerKnowledgeDocuments(app,db,user,{root:vault})
registerEditorialRepeats(app,db,user,fail,vault)
registerFactResearch(app,db,user,fail)
registerAssetUploads(app,db,user,requireMaterialEditor,fail,vault)
registerTransferRules(app,db,user,fail)
registerInteragencyTransfers(app,db,user,fail)
registerInteragencyReview(app,db,user,fail)
registerBatchDraft(app,db,user,fail)
registerProcessBatches(app,db,user,fail)
registerAutonomousPlans(app,db,user,fail)
registerProcessWorkerControl(app,db,user,fail)
registerEditorialProcesses(app,db,user,fail)
registerArchiveReuse(app,db,user,fail)
registerFeedMonitor(app,db,user,fail)
registerPlacementStatistics(app,db,user,fail)
async function organization(req,org){const u=await user(req)
  if(!(await db.execute(sql`SELECT 1 FROM memberships WHERE user_id=${u.id} AND org_id=${org}`)).rowCount)fail(403,'Нет доступа')
  return u
}
async function requireMaterialEditor(tx,actor,org){
  const access=await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${org} AND u.id=${actor.id} AND NOT u.disabled AND m.role IN ('editor','approver','admin') FOR SHARE OF m,u`)
  if(!access.rowCount)fail(403,'Недостаточно прав для изменения материалов учреждения.')
}
for(const action of ['search','image-search']){
  const endpoint=action==='search'?'source-search':'image-search'
  app.post('/api/organizations/:id/'+endpoint,{bodyLimit:8000},async(req,res)=>{
    const {query,allowExternal,site,materialId}=z.strictObject({materialId:z.uuid().optional(),query:z.string().trim().min(1).max(500),allowExternal:z.boolean(),site:z.string().trim().min(1).max(253).optional()}).parse(req.body)
    const actor=await user(req)
    const input={organization:z.string().parse(req.params.id),action,query,allowExternal,...(materialId?{materialId}:{}),...(site?{site}:{})}
    if(req.headers.prefer==='respond-async'){
      await requireMaterialEditor(db,actor,input.organization)
      if(!allowExternal)fail(403,'Подтвердите передачу поисковой фразы')
      return res.code(202).send(await enqueueEditorAi(db,actor,input,new Date()))
    }
    const result=await runSourceSearch(db,actor,input)
    if(result.defer)return res.code(202).send(await enqueueEditorAi(db,actor,input,result.retryAt))
    return res.code(result.status).send(result.data ?? {error:result.error})
  })
}
app.post('/api/editor-ai',{bodyLimit:300000},async(req,res)=>{
  const input=z.object({
    organization:z.string().min(1),action:z.enum(['generate','adapt','hashtags','revise','review','feed-topics',...Object.keys(editorialTasks)]),
    sourceCapacity:z.number().int().min(0).max(8).optional(),title:z.string().trim().min(1).max(180),category:z.string().max(120),body:z.string().max(30000),
    evidence:z.array(z.object({date:z.iso.date(),excerpt:z.string().trim().min(1).max(4000),knowledgeRef:knowledgeRef.optional()})).max(8).default([]),
    materialContext:z.strictObject({brief:z.string().max(4000),signature:z.string().max(4000),
      layouts:z.record(z.string().max(64),z.object({layout:z.string().max(8000),tag:z.string().max(500)})),
      facts:z.array(z.object({claim:z.string().min(1).max(1000),verified:z.boolean(),source:z.number().int().min(1).max(8).nullable()})).max(50)}).optional(),
    materialId:z.uuid().optional(),allowExternal:z.boolean().default(false),candidateId:z.uuid().optional(),sourceConflict:z.string().max(2000).optional(),
    channels:z.array(z.string().regex(/^(?:vk|telegram|max|instagram|tiktok|youtube|rutube|ok)(?:~[0-9a-f-]{36})?$/)).min(1).max(64)
  }).parse(req.body)
  if(input.materialContext?.facts.some(f=>f.source!==null && f.source>input.evidence.length))fail(422,'Факт ссылается на отсутствующую выдержку.')
  const actor=await organization(req,input.organization)
  if(input.channels.some(key=>key.includes('~')) && (await db.execute(sql`SELECT 1 FROM channels WHERE org_id=${input.organization} AND platform IN(SELECT jsonb_array_elements_text(${JSON.stringify(input.channels)}::jsonb))`)).rowCount!==new Set(input.channels).size)fail(422,'Выберите каналы своей организации.')
  if(!(await db.execute(sql`SELECT 1 FROM memberships WHERE org_id=${input.organization} AND user_id=${actor.id} AND role IN ('editor','approver','admin')`)).rowCount)fail(403,'Недостаточно прав для работы с ИИ')
  if(input.action==='feed-topics'){
    if(!input.candidateId)fail(422,'Выберите запись из мониторинга')
    const row=(await db.execute(sql`SELECT c.title,c.source_excerpt,c.published_at,m.role FROM feed_candidates c
      JOIN memberships m ON m.org_id=c.org_id AND m.user_id=${actor.id}
      WHERE c.org_id=${input.organization} AND c.id=${input.candidateId} AND c.decision='pending'`)).rows[0]
    if(!row)fail(404,'Кандидат недоступен для подбора тем')
    if(!['admin','editor','approver'].includes(row.role))fail(403,'Недостаточно прав для подбора тем')
    input.title=String(row.title)
    input.body=String(row.source_excerpt)
    input.category=''
    input.sourceConflict=''
    input.evidence=[]
    input.channels=['telegram']
  }
  if(req.headers.prefer==='respond-async' || req.body.background===true)
    return res.code(202).send(await enqueueEditorAi(db,actor,input,new Date()))
  let result
  try{result=await runEditorialAi(db,actor,input)}
  catch(error){if(error.statusCode!==429)throw error;result={status:429}}
  if(result.defer || result.status===429)return res.code(202).send(await enqueueEditorAi(db,actor,input,result.retryAt))
  return res.code(result.status).send(result.data ?? {error:result.error})
})
app.put('/api/organizations/:id/ai-budget',async req=>{
  const org=z.string().parse(req.params.id),actor=await user(req)
  const {limit,revision}=z.object({limit:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),revision:z.number().int().nonnegative()}).parse(req.body)
  return db.transaction(async tx=>{
    await requireOrganizationOwner(tx,actor,org,fail)
    const result=await tx.execute(sql`UPDATE organizations SET ai_token_limit=${limit},budget_revision=budget_revision+1 WHERE id=${org} AND budget_revision=${revision}`)
    if(!result.rowCount) fail(409,'Лимит изменился. Обновите журнал.')
    return {saved:true}
  })
})
async function readAiSettings(req,read){
  const actor=await user(req),org=z.string().parse(req.params.id)
  return db.transaction(async tx=>{
    await requireOrganizationOwner(tx,actor,org,fail)
    return read(tx,org)
  })
}
app.get('/api/organizations/:id/ai-budget',req=>readAiSettings(req,async(tx,org)=>{
  const settings=(await tx.execute(sql`SELECT ai_token_limit,budget_revision FROM organizations WHERE id=${org}`)).rows[0]
  const override=settings.ai_token_limit===null?null:Number(settings.ai_token_limit)
  const limit=override ?? monthlyAiLimit(org)
  const {rows}=await tx.execute(sql`SELECT COALESCE(SUM(tokens),0) AS spent,
    COALESCE(SUM(reserved_tokens) FILTER (WHERE tokens IS NULL),0) AS reserved
    FROM ai_operations WHERE org_id=${org} AND started_at >=
    date_trunc('month',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow'`)
  const spent=Number(rows[0].spent),reserved=Number(rows[0].reserved)
  return {limit,override,revision:settings.budget_revision,spent,reserved,available:limit===null?null:Math.max(0,limit-spent-reserved)}
}))
app.get('/api/organizations/:id/ai-operations',req=>readAiSettings(req,async(tx,org)=>{
  return (await tx.execute(sql`SELECT id,action,model,started_at,finished_at,response_status,tokens,rules_revision,prompt_revision FROM ai_operations
    WHERE org_id=${org} ORDER BY started_at DESC,id LIMIT 50`)).rows
}))
app.get('/api/organizations/:id/ai-rules',req=>readAiSettings(req,async(tx,org)=>{
  return (await tx.execute(sql`SELECT revision,rule_text,approved_at FROM ai_editorial_rules WHERE org_id=${org} ORDER BY revision DESC LIMIT 1`)).rows[0] ?? {revision:0,rule_text:''}
}))
app.get('/api/organizations/:id/ai-rules/history',req=>readAiSettings(req,async(tx,org)=>{
  const {before}=z.object({before:z.coerce.number().int().positive().max(2147483647).optional()}).parse(req.query)
  return (await tx.execute(sql`SELECT r.revision,r.rule_text,r.approved_at,r.correction,u.login
    FROM ai_editorial_rules r JOIN users u ON u.id=r.approved_by
    WHERE r.org_id=${org} AND (${before ?? null}::integer IS NULL OR r.revision<${before ?? null})
    ORDER BY r.revision DESC LIMIT 20`)).rows
}))
app.put('/api/organizations/:id/ai-rules',async req=>{
  const actor=await user(req),org=z.string().parse(req.params.id)
  const {revision,text}=z.object({revision:z.number().int().nonnegative(),text:z.string().trim().max(4000)}).parse(req.body)
  return db.transaction(async tx=>{
    await requireOrganizationOwner(tx,actor,org,fail)
    await tx.execute(sql`SELECT id FROM organizations WHERE id=${org} FOR UPDATE`)
    const latest=await tx.execute(sql`SELECT max(revision) AS revision FROM ai_editorial_rules WHERE org_id=${org}`)
    if(Number(latest.rows[0].revision)!==revision) fail(409,'Правила изменились. Загрузите текущую версию.')
    return (await tx.execute(sql`INSERT INTO ai_editorial_rules(org_id,revision,rule_text,approved_by)
      VALUES(${org},${revision+1},${text},${actor.id}) RETURNING revision,rule_text`)).rows[0]
  })
})
app.get('/api/organizations/:id/archive',async req=>{
  const org=z.string().parse(req.params.id)
  await organization(req,org)
  const {q,after,month}=z.object({q:z.string().trim().max(250).default(''),after:z.uuid().optional(),month:z.coerce.number().int().min(1).max(12).optional()}).parse(req.query)
  const cursor=after ? sql`AND (a.published_at,a.id)<(SELECT previous.published_at,previous.id
    FROM publication_archive previous JOIN channels owner ON owner.id=previous.channel_id
    WHERE previous.id=${after} AND owner.org_id=${org})` : sql``
  const search=q ? sql`AND (strpos(lower(a.original_text),lower(${q}))>0 OR strpos(lower(a.external_id),lower(${q}))>0
    OR strpos(lower(a.source_url),lower(${q}))>0)` : sql``
  return (await db.execute(sql`SELECT a.id,c.platform,a.external_id,a.source_url,a.original_text,a.published_at,a.metadata
    FROM publication_archive a JOIN channels c ON c.id=a.channel_id
    WHERE c.org_id=${org} ${search} ${month?sql`AND extract(month FROM a.published_at AT TIME ZONE 'Europe/Moscow')=${month}`:sql``} ${cursor} ORDER BY a.published_at DESC,a.id DESC LIMIT 50`)).rows
})
const stylePath='/api/organizations/:id/archive/:source/style'
async function styleSource(req) {
  const org=z.string().parse(req.params.id),source=z.uuid().parse(req.params.source)
  const actor=await organization(req,org)
  const found=await db.execute(sql`SELECT a.id FROM publication_archive a JOIN channels c ON c.id=a.channel_id WHERE a.id=${source} AND c.org_id=${org}`)
  if(!found.rowCount) fail(404,'Публикация недоступна')
  return {org,source,actor}
}
app.get(stylePath,async req=>{
  const {source}=await styleSource(req)
  return (await db.execute(sql`SELECT id,rule_text,decision,rule_revision FROM style_proposals WHERE archive_id=${source} ORDER BY proposed_at DESC,id`)).rows
})
app.post(stylePath,async req=>{
  const {source,actor}=await styleSource(req)
  const {text}=z.object({text:z.string().trim().min(1).max(1000)}).parse(req.body)
  await db.execute(sql`INSERT INTO style_proposals(id,archive_id,rule_text,proposed_by) VALUES(${randomUUID()},${source},${text},${actor.id})`)
  return {saved:true}
})
app.post(stylePath+'/:proposal',async req=>{
  const {org,source,actor}=await styleSource(req)
  const proposal=z.uuid().parse(req.params.proposal)
  const {decision}=z.object({decision:z.enum(['approved','rejected'])}).parse(req.body)
  return db.transaction(async tx=>{
    await requireOrganizationOwner(tx,actor,org,fail)
    await tx.execute(sql`SELECT id FROM organizations WHERE id=${org} FOR UPDATE`)
    const item=(await tx.execute(sql`SELECT rule_text,decision FROM style_proposals WHERE id=${proposal} AND archive_id=${source} FOR UPDATE`)).rows[0]
    if(!item) fail(404,'Предложение недоступно')
    if(item.decision) fail(409,'Решение уже принято')
    let revision=null
    if(decision==='approved') {
      const previous=(await tx.execute(sql`SELECT revision,rule_text FROM ai_editorial_rules WHERE org_id=${org} ORDER BY revision DESC LIMIT 1`)).rows[0]
      const text=[previous?.rule_text,item.rule_text].filter(Boolean).join('\n')
      if(text.length>4000) fail(422,'Сократите текущие правила учреждения перед добавлением нового правила')
      revision=Number(previous?.revision ?? 0)+1
      await tx.execute(sql`INSERT INTO ai_editorial_rules(org_id,revision,rule_text,approved_by) VALUES(${org},${revision},${text},${actor.id})`)
    }
    await tx.execute(sql`UPDATE style_proposals SET decision=${decision},decided_by=${actor.id},decided_at=now(),rule_revision=${revision} WHERE id=${proposal}`)
    return {decision,revision}
  })
})
app.get('/api/organizations/:id/archive-profile/:channel',async req=>{
  const org=z.string().parse(req.params.id),channel=z.string().parse(req.params.channel)
  await organization(req,org)
  const owner=await db.execute(sql`SELECT id FROM channels WHERE id=${channel} AND org_id=${org}`)
  if(!owner.rowCount) fail(404,'Канал недоступен')
  const rows=await db.execute(sql`SELECT a.original_text,a.source_url,a.external_id FROM publication_archive a
    JOIN channels c ON c.id=a.channel_id WHERE c.org_id=${org} AND c.id=${channel}
    ORDER BY a.published_at DESC,a.id DESC LIMIT 100`)
  return summarizeChannelStyle(rows.rows)
})
async function importArchive(org,actor,channel,items) {
  return db.transaction(async tx=>{
    await requireMaterialEditor(tx,actor,org)
    const allowed=await tx.execute(sql`SELECT id FROM channels WHERE id=${channel} AND org_id=${org} FOR SHARE`)
    if(!allowed.rowCount) fail(422,'Выберите канал учреждения')
    return insertArchiveItems(tx,actor.id,channel,items)
  })
}
app.post('/api/organizations/:id/archive',async req=>{
  const org=z.string().parse(req.params.id),actor=await organization(req,org)
  const item=archiveEntry.extend({channel:z.string()}).parse(req.body)
  const result=await importArchive(org,actor,item.channel,[item])
  return {added:result.added===1}
})
app.post('/api/organizations/:id/archive/import',{bodyLimit:32*1024*1024},async req=>{
  const org=z.string().parse(req.params.id),actor=await organization(req,org)
  const {channel,items}=archiveBatch.parse(req.body)
  return importArchive(org,actor,channel,items)
})
app.get('/api/organizations/:id/model-routes',req=>readAiSettings(req,async(tx,org)=>{
  return (await tx.execute(sql`SELECT action,model,fallback,revision FROM local_model_routes WHERE org_id=${org}`)).rows
}))
app.put('/api/organizations/:id/model-routes',async req=>{
  const org=z.string().parse(req.params.id),actor=await user(req)
  const {action,model,revision,fallback}=z.object({action:z.enum(['process-step','generate','adapt','hashtags','revise','review','feed-topics',...Object.keys(editorialTasks)]),model:z.string().trim().max(200),fallback:z.string().trim().max(200).optional(),revision:z.number().int().nonnegative()}).parse(req.body)
  return db.transaction(async tx=>{
    await requireOrganizationOwner(tx,actor,org,fail)
    const row=revision===0 ? await tx.execute(sql`INSERT INTO local_model_routes(org_id,action,model,fallback) VALUES(${org},${action},${model},${fallback ?? ''}) ON CONFLICT DO NOTHING RETURNING revision,fallback`)
      : await tx.execute(sql`UPDATE local_model_routes SET model=${model},fallback=COALESCE(${fallback ?? null}::text,fallback),revision=revision+1 WHERE org_id=${org} AND action=${action} AND revision=${revision} RETURNING revision,fallback`)
    if(!row.rowCount) fail(409,'Настройка изменилась. Откройте настройки заново.')
    return {action,model,fallback:row.rows[0].fallback,revision:row.rows[0].revision}
  })
})
app.post('/api/shared-events',async req=>{
  const actor=await user(req)
  const {id,title,date}=z.object({id:z.uuid(),title:z.string().trim().min(1).max(180),date:z.union([z.iso.date(),z.literal('')])}).parse(req.body)
  return db.transaction(async tx=>{
    const access=await tx.execute(sql`SELECT org_id FROM memberships WHERE user_id=${actor.id} AND org_id IN ('parks','ministry') AND role IN ('editor','approver','admin') FOR SHARE`)
    if(access.rowCount!==2) fail(403,'Требуется доступ к обоим учреждениям')
    const created=await tx.execute(sql`INSERT INTO editorial_events(id,title,event_date,created_by) VALUES(${id},${title},NULLIF(${date},'')::date,${actor.id}) ON CONFLICT DO NOTHING RETURNING id`)
    if(!created.rowCount) {
      const match=await tx.execute(sql`SELECT id FROM editorial_events WHERE id=${id} AND created_by=${actor.id} AND title=${title} AND event_date IS NOT DISTINCT FROM NULLIF(${date},'')::date`)
      if(!match.rowCount) fail(409,'Повод уже изменился')
    } else for(const org of ['parks','ministry']) {
      const channel=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${org} ORDER BY (platform='telegram') DESC,id LIMIT 1`)).rows[0]
      if(!channel) fail(422,'Для учреждения отсутствует канал')
      const post={title,body:'',date:'',time:'',eventDate:date,tag:'',platforms:[channel.platform],organization:org,status:'draft',placed:[]}
      await tx.execute(sql`INSERT INTO materials(id,org_id,event_id,title,content) VALUES(${randomUUID()},${org},${id},${title},${JSON.stringify(post)}::jsonb)`)
    }
    return {id}
  })
})
app.put('/api/shared-events/:id/fact',async req=>{
  const actor=await user(req),id=z.uuid().parse(req.params.id)
  const {claim,revision}=z.object({claim:z.string().trim().min(1).max(1000),revision:z.number().int().nonnegative()}).parse(req.body)
  return db.transaction(async tx=>{
    const access=await tx.execute(sql`SELECT org_id FROM memberships WHERE user_id=${actor.id} AND org_id IN ('parks','ministry') AND role IN ('editor','approver','admin') FOR SHARE`)
    if(access.rowCount!==2) fail(403,'Требуется доступ к обоим учреждениям')
    const event=await tx.execute(sql`UPDATE editorial_events SET shared_fact=${claim},fact_revision=fact_revision+1 WHERE id=${id} AND fact_revision=${revision} RETURNING fact_revision`)
    if(!event.rowCount) fail(409,'Обновите список событий перед исправлением')
    const linked=await tx.execute(sql`SELECT id,content FROM materials WHERE event_id=${id} ORDER BY id FOR UPDATE`)
    for(const row of linked.rows) {
      const content=row.content
      const facts=(content.facts ?? []).filter(fact=>fact.id!==id)
      facts.push({id,claim,sourceId:'',verified:false})
      const next={...content,facts}
      if(content.status==='ready') {
        next.status='draft'
        next.placed=[]
      }
      await tx.execute(sql`UPDATE materials SET content=${JSON.stringify(next)}::jsonb,revision=revision+1 WHERE id=${row.id}`)
    }
    return {revision:event.rows[0].fact_revision}
  })
})
const credentials=z.object({login:z.string().trim().min(1).max(120),password:z.string().min(12).max(256)})
const supportedPlatform=z.enum(['telegram','vk','max','youtube','instagram','tiktok','rutube','ok'])
app.post('/api/organizations',async req=>{
  const actor=await user(req)
  const input=z.object({id:z.uuid(),name:z.string().trim().min(1).max(180),platforms:z.array(supportedPlatform).min(1).max(8),sourceOrg:z.string().min(1).optional()}).parse(req.body)
  return db.transaction(async tx=>{
    // Take the owner snapshot before inserting each new organization, including concurrent creations.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('create-organization'))`)
    const permission=(await tx.execute(sql`SELECT m.org_id,m.delegated_admin FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.user_id=${actor.id} AND NOT u.disabled AND m.role='admin' AND (${input.sourceOrg??null}::text IS NULL OR m.org_id=${input.sourceOrg??null})
      ORDER BY m.delegated_admin,m.org_id LIMIT 1 FOR SHARE OF m,u`)).rows[0]
    if(!permission)fail(403,'Недостаточно прав для добавления организации')
    const owners=(await tx.execute(sql`SELECT u.id FROM users u WHERE NOT u.disabled AND NOT EXISTS (
      SELECT 1 FROM organizations o WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=u.id
        AND m.org_id=o.id AND m.role='admin' AND NOT m.delegated_admin))`)).rows
    const created=await tx.execute(sql`INSERT INTO organizations(id,name) VALUES(${input.id},${input.name}) ON CONFLICT DO NOTHING RETURNING *`)
    if(created.rowCount){
      await tx.execute(sql`SELECT set_config('cm.actor',${actor.id},true),set_config('cm.request_id',${req.id},true)`)
      if(!owners.length && permission.delegated_admin){
        owners.push(...(await tx.execute(sql`SELECT u.id FROM memberships m JOIN users u ON u.id=m.user_id
          WHERE m.org_id=${permission.org_id} AND m.role='admin' AND NOT m.delegated_admin AND NOT u.disabled FOR SHARE OF m,u`)).rows)
        if(!owners.length)fail(409,'Для новой организации нужен действующий владелец.')
      }
      await tx.execute(sql`INSERT INTO memberships(user_id,org_id,role,delegated_admin)
        VALUES(${actor.id},${input.id},'admin',${permission.delegated_admin})`)
      for(const owner of owners)if(owner.id!==actor.id)await tx.execute(sql`INSERT INTO memberships(user_id,org_id,role) VALUES(${owner.id},${input.id},'admin')`)
      for(const platform of new Set(input.platforms)){
        await tx.execute(sql`INSERT INTO channels(id,org_id,platform) VALUES(${input.id+'-'+platform},${input.id},${platform})`)
      }
    }
    const organization=(await tx.execute(sql`SELECT o.id,o.name,o.revision,m.role,NOT m.delegated_admin AS "isOwner" FROM organizations o JOIN memberships m ON m.org_id=o.id
      WHERE o.id=${input.id} AND o.name=${input.name} AND m.user_id=${actor.id} AND m.role='admin'`)).rows[0]
    if(!organization)fail(409,'Не удалось создать организацию с этим идентификатором')
    return {organization,channels:(await tx.execute(sql`SELECT * FROM channels WHERE org_id=${input.id} ORDER BY id`)).rows,
      rubrics:(await tx.execute(sql`SELECT * FROM editorial_rubrics WHERE org_id=${input.id} ORDER BY name`)).rows}
  })
})
app.post('/api/organizations/:id/channels',async req=>{
  const actor=await user(req),org=z.string().parse(req.params.id)
  const {platform,displayName,address}=z.object({platform:supportedPlatform,displayName:z.string().trim().min(1).max(180).optional(),address:z.uuid().optional()}).parse(req.body)
  const key=address?platform+'~'+address:platform
  return db.transaction(async tx=>{
    const permission=await tx.execute(sql`SELECT 1 FROM memberships WHERE org_id=${org} AND user_id=${actor.id} AND role='admin' FOR SHARE`)
    if(!permission.rowCount) fail(403,'Требуются права администратора учреждения')
    const result=await tx.execute(sql`INSERT INTO channels(id,org_id,platform,display_name) VALUES(${org+'-'+key},${org},${key},${displayName||''})
      ON CONFLICT DO NOTHING RETURNING *`)
    if(!result.rowCount && address){
      const existing=(await tx.execute(sql`SELECT * FROM channels WHERE id=${org+'-'+key} AND org_id=${org} AND platform=${key} AND display_name=${displayName||''}`)).rows[0]
      if(existing)return existing
    }
    if(!result.rowCount) fail(409,'Площадка уже добавлена')
    return result.rows[0]
  })
})
app.post('/api/organizations/:id/members',async req=>{
  const actor=await user(req)
  const org=z.string().parse(req.params.id)
  const input=credentials.extend({role:staffRole}).parse(req.body)
  return db.transaction(async tx=>{
    checkStaffRole(await peopleManager(tx,actor,org,fail),input.role,fail)
    const hash=await hashPassword(input.password)
    const id=randomUUID()
    const created=await tx.execute(sql`INSERT INTO users(id,login,hash) VALUES(${id},${input.login},${hash}) ON CONFLICT(login) DO NOTHING RETURNING id`)
    if(!created.rowCount) fail(409,'Этот логин уже занят')
    await tx.execute(sql`SELECT set_config('cm.actor',${actor.id},true),set_config('cm.request_id',${req.id},true)`)
    await tx.execute(sql`INSERT INTO memberships(user_id,org_id,role,delegated_admin) VALUES(${id},${org},${storedRole(input.role)},${input.role==='administrator'})`)
    return {id,login:input.login,role:input.role}
  })
})
app.post('/api/organizations/:id/members/assign',async req=>{
  const actor=await user(req)
  const org=z.string().parse(req.params.id)
  const input=credentials.pick({login:true}).extend({role:staffRole}).parse(req.body)
  return db.transaction(async tx=>{
    const manager=await peopleManager(tx,actor,org,fail)
    checkStaffRole(manager,input.role,fail)
    await tx.execute(sql`SELECT set_config('cm.actor',${actor.id},true),set_config('cm.request_id',${req.id},true)`)
    const result=await tx.execute(sql`INSERT INTO memberships(user_id,org_id,role,delegated_admin)
      SELECT u.id,${org},${storedRole(input.role)},${input.role==='administrator'} FROM users u WHERE login=${input.login} AND NOT disabled
      AND (${manager.owner} OR NOT EXISTS (SELECT 1 FROM memberships w WHERE w.user_id=u.id AND w.role='admin' AND NOT w.delegated_admin)) FOR UPDATE OF u
      ON CONFLICT DO NOTHING RETURNING user_id`)
    if(!result.rowCount) fail(409,'Проверьте логин и наличие доступа к учреждению')
    return {login:input.login,role:input.role}
  })
})
app.get('/api/organizations/:id/members',async req=>{
  const actor=await user(req), org=z.string().parse(req.params.id)
  return db.transaction(async tx=>{
    const manager=await peopleManager(tx,actor,org,fail)
    return (await tx.execute(sql`SELECT u.id,u.login,u.disabled,CASE WHEN m.delegated_admin THEN 'administrator' ELSE m.role END AS role,
      (u.id<>${actor.id} AND (m.role<>'admin' OR (m.delegated_admin AND ${manager.owner}))
       AND (${manager.owner} OR NOT EXISTS (SELECT 1 FROM memberships w WHERE w.user_id=u.id AND w.role='admin' AND NOT w.delegated_admin))) AS "canManageRole",
      ${canManageAccount(actor.id,sql`u.id`,org)} AS "canManageAccount"
      FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${org} ORDER BY lower(u.login),u.id`)).rows
  })
})
app.patch('/api/organizations/:id/members/:member',async req=>{
  const actor=await user(req), org=z.string().parse(req.params.id), member=z.uuid().parse(req.params.member)
  const input=z.object({previous:z.enum(['editor','approver','administrator','viewer']),role:staffRole.nullable()}).parse(req.body)
  await db.transaction(async tx=>{
    const manager=await peopleManager(tx,actor,org,fail)
    if(actor.id===member)fail(403,'Изменить собственные права здесь нельзя.')
    checkStaffRole(manager,input.previous,fail)
    checkStaffRole(manager,input.role,fail)
    await tx.execute(sql`SELECT id FROM users WHERE id=${member} FOR UPDATE`)
    if(!manager.owner && (await tx.execute(sql`SELECT 1 FROM memberships WHERE user_id=${member} AND role='admin' AND NOT delegated_admin`)).rowCount)
      fail(403,'Доступ владельца защищён.')
    const target=sql`WHERE user_id=${member} AND org_id=${org} AND role=${storedRole(input.previous)} AND delegated_admin=${input.previous==='administrator'}`
    await tx.execute(sql`SELECT set_config('cm.actor',${actor.id},true),set_config('cm.request_id',${req.id},true)`)
    const result=await tx.execute(input.role===null?sql`DELETE FROM memberships ${target}`:sql`UPDATE memberships SET role=${storedRole(input.role)},delegated_admin=${input.role==='administrator'} ${target}`)
    if(!result.rowCount) fail(409,'Доступ сотрудника изменился. Обновите список.')
    if(input.previous!==input.role){
      await tx.execute(sql`UPDATE account_links SET used_at=now() WHERE used_at IS NULL AND
        (target=${member} OR (org_id=${org} AND issuer=${member} AND ${input.previous==='administrator'}))`)
    }
  })
  return {saved:true}
})
app.get('/api/analytics/placements',async req=>{
  const actor=await user(req)
  const query=z.object({start:z.iso.date(),end:z.iso.date(),organization:z.string(),
    channel:z.string().default(''),rubric:z.string().default(''),format:z.string().default(''),view:z.enum(['cells','report']).default('cells'),platform:z.string().default('all')}).parse(req.query)
  if(query.end<query.start) fail(422,'Проверьте период')
  const rows=(await db.execute(sql`WITH visible AS (
    SELECT p.material_id,p.revision,c.platform,
      (extract(isodow from local_time)::int-1) AS day,extract(hour from local_time)::int AS hour
    FROM confirmed_channel_placements p JOIN channels c ON c.id=p.channel_id
    JOIN memberships m ON m.org_id=c.org_id AND m.user_id=${actor.id}
    JOIN material_approvals a ON a.material_id=p.material_id AND a.revision=p.revision
    CROSS JOIN LATERAL (SELECT p.confirmed_at AT TIME ZONE 'Europe/Moscow' AS local_time) t
    WHERE local_time::date BETWEEN ${query.start}::date AND ${query.end}::date
    AND (${query.organization}='all' OR c.org_id=${query.organization})
    AND (${query.platform}='all' OR c.platform=${query.platform})
    AND (${query.channel}='' OR c.id=${query.channel}) AND (${query.rubric}='' OR btrim(a.snapshot->>'tag')=${query.rubric})
    AND (${query.format}='' OR btrim(a.snapshot->>'format')=${query.format})
  ) SELECT platform,day,hour,count(*)::int AS count,
    CASE WHEN grouping(platform)=1 THEN count(DISTINCT material_id)::int END AS materials,
    CASE WHEN grouping(platform)=1 THEN count(DISTINCT (material_id,revision))::int END AS revisions
    FROM visible GROUP BY GROUPING SETS ((platform,day,hour),())`)).rows
  const cells=rows.filter(row=>row.platform!==null).map(({platform,day,hour,count})=>({platform,day,hour,count}))
  if(query.view==='cells')return cells
  const totals=rows.find(row=>row.platform===null)
  return {cells,materials:totals.materials,revisions:totals.revisions,placements:totals.count}
})
app.get('/api/health',async()=>{await db.execute(sql`select 1`);return {ready:true}})
app.get('/api/setup',async()=>({required:!(await db.execute(sql`SELECT 1 FROM users LIMIT 1`)).rowCount}))
app.post('/api/setup',{config:{rateLimit:{max:5}}},async req=>{
  const input=credentials.extend({key:z.string()}).parse(req.body)
  if(!process.env.BOOTSTRAP_KEY || !timingSafeEqual(Buffer.from(digest(input.key)),Buffer.from(digest(process.env.BOOTSTRAP_KEY))))fail(403,'Неверный ключ установки')
  const hash=await hashPassword(input.password), id=randomUUID()
  await db.transaction(async tx=>{await tx.execute(sql`SELECT pg_advisory_xact_lock(684205)`)
    if((await tx.execute(sql`SELECT 1 FROM users LIMIT 1`)).rowCount)fail(409,'Настройка завершена')
    await tx.execute(sql`INSERT INTO users(id,login,hash) VALUES(${id},${input.login},${hash})`)
    await tx.execute(sql`SELECT set_config('cm.actor',${id},true),set_config('cm.request_id',${req.id},true)`)
    await tx.execute(sql`INSERT INTO memberships SELECT ${id}::uuid,id,'admin' FROM organizations`)})
  return {created:true}})
app.post('/api/session',{config:{rateLimit:{max:10}}},async(req,res)=>{
  const input=credentials.parse(req.body)
  const u=(await db.execute(sql`SELECT id,hash FROM users WHERE login=${input.login} AND NOT disabled`)).rows[0]
  const match=await verifyPassword(input.password,String(u?.hash || unknownUserHash))
  if(!u||!match)fail(401,'Неверный логин или пароль')
  const token=randomBytes(32).toString('hex')
  await db.transaction(async tx=>{
    const current=await tx.execute(sql`SELECT id FROM users WHERE id=${u.id} AND hash=${u.hash} AND NOT disabled FOR UPDATE`)
    if(!current.rowCount)fail(401,'Данные аккаунта изменились. Войдите заново.')
    if(!String(u.hash).startsWith('$argon2id$')){
      await tx.execute(sql`UPDATE users SET hash=${await hashPassword(input.password)} WHERE id=${u.id}`)
    }
    await tx.execute(sql`INSERT INTO sessions VALUES(${digest(token)},${u.id},now()+interval '12 hours')`)
  })
  res.setCookie('session',token,{httpOnly:true,path:'/',sameSite:'strict',secure:process.env.COOKIE_SECURE!=='false',maxAge:43200})
  return {login:input.login}})
app.delete('/api/session',async(req,res)=>{await db.execute(sql`DELETE FROM sessions WHERE digest=${digest(req.cookies.session||'')}`);res.clearCookie('session',{path:'/'});return {closed:true}})
app.get('/api/workspace',async req=>{const u=await user(req)
 const organizations=(await db.execute(sql`SELECT o.id,o.name,o.revision,m.role,(m.role='admin' AND NOT m.delegated_admin) AS "isOwner"
   FROM organizations o JOIN memberships m ON m.org_id=o.id WHERE m.user_id=${u.id} ORDER BY o.id`)).rows
 const isWorkspaceOwner=await administersAllOrganizations(db,new Set(organizations.filter(org=>org.isOwner).map(org=>org.id)))
 return {user:u,organizations,isWorkspaceOwner,canManageAiCatalog:isWorkspaceOwner,templates:(await db.execute(sql`SELECT t.* FROM channel_templates t JOIN memberships m ON m.org_id=t.org_id WHERE m.user_id=${u.id}`)).rows,rubrics:(await db.execute(sql`SELECT r.* FROM editorial_rubrics r JOIN memberships m ON m.org_id=r.org_id WHERE m.user_id=${u.id} ORDER BY r.name`)).rows,channels:(await db.execute(sql`SELECT c.* FROM channels c JOIN memberships m ON m.org_id=c.org_id WHERE m.user_id=${u.id} ORDER BY c.id`)).rows}})
const logoRaster=z.object({
  width:z.number().int().min(1).max(384),height:z.number().int().min(1).max(384),
  pixels:z.base64().max(384*384*4*4/3)
}).refine(value=>Buffer.from(value.pixels,'base64').length===value.width*value.height*4,'Некорректный размер логотипа')
const coverSettings=z.object({
  format:z.enum(['Квадрат','Вертикальная карточка','Горизонтальная обложка']),
  position:z.number().int().min(0).max(100),corner:z.enum(['left','right']),logo:logoRaster.nullable()
})
app.get('/api/organizations/:id/cover-templates',async req=>{
  const actor=await user(req),org=z.string().parse(req.params.id)
  return (await db.execute(sql`SELECT t.name,t.revision FROM cover_templates t JOIN memberships m ON m.org_id=t.org_id
    WHERE m.org_id=${org} AND m.user_id=${actor.id} ORDER BY t.name`)).rows
})
app.get('/api/organizations/:id/cover-template',async req=>{
  const actor=await user(req),org=z.string().parse(req.params.id)
  const {name}=z.object({name:z.string().min(1).max(100)}).parse(req.query)
  const result=await db.execute(sql`SELECT t.name,t.revision,t.settings FROM cover_templates t JOIN memberships m ON m.org_id=t.org_id
    WHERE m.org_id=${org} AND m.user_id=${actor.id} AND t.name=${name}`)
  if(!result.rowCount) fail(404,'Шаблон недоступен')
  return result.rows[0]
})
app.put('/api/organizations/:id/cover-template',async req=>{
  const actor=await user(req),org=z.string().parse(req.params.id)
  const {name,settings,revision}=z.object({name:z.string().trim().min(1).max(100),settings:coverSettings,revision:z.number().int().nonnegative()}).parse(req.body)
  return db.transaction(async tx=>{
    const membership=await tx.execute(sql`SELECT 1 FROM memberships WHERE org_id=${org} AND user_id=${actor.id} AND role='admin' FOR SHARE`)
    if(!membership.rowCount) fail(403,'Только администратор учреждения может сохранять шаблоны')
    const data=JSON.stringify(settings)
    const result=revision===0
      ? await tx.execute(sql`INSERT INTO cover_templates(org_id,name,settings) VALUES(${org},${name},${data}::jsonb) ON CONFLICT DO NOTHING RETURNING revision`)
      : await tx.execute(sql`UPDATE cover_templates SET revision=revision+1,settings=${data}::jsonb WHERE org_id=${org} AND name=${name} AND revision=${revision} RETURNING revision`)
    if(!result.rowCount) fail(409,'Шаблон уже существует или изменился. Откройте его актуальную версию либо сохраните под другим именем.')
    return result.rows[0]
  })
})
app.put('/api/organizations/:id/template',async req=>{
  const actor=await user(req),org=z.string().parse(req.params.id)
  const input=z.object({platform:z.string(),scope:z.string().max(120),layout:z.string().max(12000),tag:z.string().trim().max(180),revision:z.number().int().nonnegative()}).parse(req.body)
  if(!input.layout.includes('{текст}') || (input.tag && (!/^#[\p{L}\p{N}_]+$/u.test(input.tag)||!input.layout.includes('{тег}')))) fail(422,'Проверьте текст и тег шаблона')
  return db.transaction(async tx=>{
    const permission=await tx.execute(sql`SELECT 1 FROM memberships m JOIN channels c ON c.org_id=m.org_id WHERE m.org_id=${org} AND m.user_id=${actor.id} AND m.role='admin' AND c.platform=${input.platform} FOR SHARE`)
    if(!permission.rowCount) fail(403,'Недостаточно прав для настройки канала')
    const result=input.revision===0?await tx.execute(sql`INSERT INTO channel_templates(org_id,platform,scope,layout,tag)
      VALUES(${org},${input.platform},${input.scope},${input.layout},${input.tag}) ON CONFLICT DO NOTHING RETURNING *`):
      await tx.execute(sql`UPDATE channel_templates SET layout=${input.layout},tag=${input.tag},revision=revision+1
        WHERE org_id=${org} AND platform=${input.platform} AND scope=${input.scope} AND revision=${input.revision} RETURNING *`)
    if(!result.rowCount) fail(409,'Шаблон изменился. Откройте настройки заново после обновления страницы.')
    return result.rows[0]
  })
})
app.patch('/api/rubrics/:id',async req=>{
  const actor=await user(req), id=z.uuid().parse(req.params.id)
  const input=z.object({name:z.string().trim().min(1).max(120).optional(),signature:z.string().trim().max(500).optional(),
    details:rubricSchema.optional(),state:z.enum(['active','disabled','archived']).optional(),revision:z.number().int().positive()})
    .refine(data=>data.name!==undefined || data.signature!==undefined || data.state!==undefined || data.details!==undefined).parse(req.body)
  try{
    const result=await db.execute(sql`UPDATE editorial_rubrics r SET name=coalesce(${input.name??null},r.name),
      details=coalesce(${input.details?JSON.stringify(input.details):null}::jsonb,r.details),signature=coalesce(${input.signature??null},r.signature),state=coalesce(${input.state??null},r.state),revision=r.revision+1
      FROM memberships m WHERE m.org_id=r.org_id AND m.user_id=${actor.id} AND m.role='admin'
      AND r.id=${id} AND r.revision=${input.revision} RETURNING r.*`)
    if(!result.rowCount)fail(409,'Рубрика изменилась или недоступна. Обновите страницу.')
    return result.rows[0]
  }catch(error){
    if(error.code==='23505' || error.cause?.code==='23505')fail(409,'Название рубрики уже занято.')
    throw error
  }
})
app.post('/api/organizations/:id/rubrics',async req=>{
  const actor=await user(req), org=z.string().parse(req.params.id)
  const input=z.object({source:z.string().trim().min(1).max(120).optional(),name:z.string().trim().min(1).max(120),signature:z.string().trim().max(500)}).parse(req.body)
  const result=await db.execute(sql`INSERT INTO editorial_rubrics(id,org_id,source_name,name,signature,details)
    SELECT ${randomUUID()}::uuid,m.org_id,${input.source??input.name},${input.name},${input.signature},coalesce((SELECT r.details FROM editorial_rubrics r WHERE r.org_id=m.org_id AND r.name=${input.source??null}),'{}'::jsonb) FROM memberships m
    WHERE m.org_id=${org} AND m.user_id=${actor.id} AND m.role='admin' ON CONFLICT DO NOTHING RETURNING *`)
  if(!result.rowCount) fail(409,'Название занято или недостаточно прав')
  return result.rows[0]
})
app.patch('/api/organizations/:id',async req=>{
  const actor=await user(req)
  const orgId=z.string().parse(req.params.id)
  const input=z.object({name:z.string().trim().min(1).max(240),revision:z.number().int().positive()}).parse(req.body)
  const result=await db.execute(sql`UPDATE organizations o SET name=${input.name},revision=revision+1
    FROM memberships m WHERE m.org_id=o.id AND m.user_id=${actor.id} AND m.role='admin'
    AND o.id=${orgId} AND o.revision=${input.revision} RETURNING o.id,o.name,o.revision`)
  if(!result.rowCount) fail(409,'Настройки изменились или у вас нет доступа.')
  return result.rows[0]
})
app.patch('/api/channels/:id',async req=>{
  const actor=await user(req)
  const id=z.string().parse(req.params.id)
  const input=z.object({url:z.union([z.url({protocol:/^https$/}).max(2048),z.literal('')]),external_id:z.string().trim().max(180).optional(),display_name:z.string().trim().max(180).optional(),revision:z.number().int().positive()}).parse(req.body)
  try {
    return await db.transaction(async tx=>{
      const current=(await tx.execute(sql`SELECT c.external_id,m.delegated_admin FROM channels c
        JOIN memberships m ON m.org_id=c.org_id WHERE c.id=${id} AND m.user_id=${actor.id} AND m.role='admin'
        FOR UPDATE OF c FOR SHARE OF m`)).rows[0]
      if(!current)fail(403,'Недостаточно прав для изменения канала.')
      const target=input.external_id===undefined?current.external_id:(input.external_id||null)
      if(current.delegated_admin && target!==current.external_id)fail(403,'Изменять подключение канала может владелец организации.')
      const result=await tx.execute(sql`UPDATE channels SET display_name=coalesce(${input.display_name??null},display_name),
        url=NULLIF(${input.url},''),external_id=${target},revision=revision+1 WHERE id=${id} AND revision=${input.revision} RETURNING *`)
      if(!result.rowCount)fail(409,'Настройки канала изменились. Обновите страницу.')
      return result.rows[0]
    })
  } catch(error) {
    if(error.cause?.code==='23505') fail(409,'Этот канал площадки уже указан в системе.')
    throw error
  }
})
function visiblePostQuery(actorId:string){
  return sql`SELECT (content-'archiveOrigin'-'transferSchedule') ||jsonb_strip_nulls(jsonb_build_object('lastEditorSaveId',p.editor_save_id,'transferSchedule',CASE WHEN w.target_material_id IS NOT NULL THEN jsonb_build_object('releaseAt',w.release_at,'intervalMinutes',w.interval_minutes,'sourceRevision',w.source_revision,'platforms',w.platforms) END,'archiveOrigin',CASE WHEN a.id IS NOT NULL THEN jsonb_build_object('url',a.source_url,'date',(a.published_at AT TIME ZONE 'Europe/Moscow')::date::text) END,'eventId',e.id,'eventTitle',e.title,'eventFact',e.shared_fact,'eventRevision',e.fact_revision)) ||jsonb_build_object('id',p.id,'organization',p.org_id,'title',p.title,'body',p.body,'date',coalesce(p.planned_on::text,''),'revision',p.revision) AS post FROM materials p LEFT JOIN interagency_release_windows w ON w.target_material_id=p.id LEFT JOIN publication_archive a ON a.id=p.archive_source_id LEFT JOIN editorial_events e ON e.id=p.event_id JOIN memberships m ON m.org_id=p.org_id WHERE m.user_id=${actorId}`
}
registerMaterialWindow(app,db,user,visiblePostQuery)
app.get('/api/posts',async req=>{
  const actor=await user(req)
  return (await db.execute(visiblePostQuery(actor.id))).rows.map(row=>row.post)
})
app.get('/api/posts/:id',async req=>{
  const actor=await user(req),id=z.uuid().parse(req.params.id)
  const row=(await db.execute(sql`${visiblePostQuery(actor.id)} AND p.id=${id}`)).rows[0]
  if(!row)fail(404,'Материал недоступен')
  return row.post
})
app.put('/api/posts/:id/calendar-date',async req=>{
  const actor=await user(req),id=z.uuid().parse(req.params.id)
  const input=z.strictObject({date:z.union([z.iso.date(),z.literal('')]),revision:z.number().int().positive(),
    returnToDraft:z.boolean().default(false)}).parse(req.body)
  return db.transaction(async tx=>{
    const row=(await tx.execute(sql`SELECT p.org_id,p.revision,p.content,coalesce(p.planned_on::text,'') AS day
      FROM materials p JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${actor.id}
      WHERE p.id=${id} FOR UPDATE OF p`)).rows[0]
    if(!row)fail(404,'Материал недоступен.')
    await requireMaterialEditor(tx,actor,row.org_id)
    if(row.revision!==input.revision)fail(409,'Карточка изменилась. Проверьте её перед переносом.')
    if(row.day!==input.date){
      const status=row.content.status
      if(status==='published'||row.content.placed?.length ||
        (await tx.execute(sql`SELECT 1 FROM channel_deliveries WHERE material_id=${id}
          AND (state IN ('sending','unknown') OR (revision=${row.revision} AND state='sent')) LIMIT 1`)).rowCount)
        fail(409,'У материала уже есть размещение или отправка на сверке.')
      if(status==='ready' && !input.returnToDraft)fail(409,'Подтвердите возврат согласованного материала в черновики.')
      const change={date:input.date,...(!input.date?{time:''}:{}),...(status==='ready'?{status:'draft'}:{})}
      await tx.execute(sql`UPDATE materials SET planned_on=nullif(${input.date},'')::date,revision=revision+1,
        content=content || ${JSON.stringify(change)}::jsonb WHERE id=${id}`)
    }
    return (await tx.execute(sql`${visiblePostQuery(actor.id)} AND p.id=${id}`)).rows[0].post
  })
})
app.put('/api/posts/:id',async req=>{
 const id=z.string().uuid().parse(req.params.id)
 const calendarDate=z.union([z.iso.date(),z.literal('')])
 const source=materialSource
 const review=z.object({text:z.string().max(30000),target:z.string().max(64),org:z.string(),createdAt:z.iso.datetime(),
   evidence:z.array(source).max(8),findings:z.array(z.object({quote:z.string().min(1).max(30000),comment:z.string().max(2000),severity:z.enum(['critical','warning','recommendation']).optional(),replacement:z.string().max(2000).optional(),source:z.number().int().min(1).max(8).nullable()})).max(12)
 }).refine(row=>row.findings.every(f=>row.text.includes(f.quote) && (f.source===null || f.source<=row.evidence.length)))
 const resolution=z.strictObject({key:z.string().regex(/^[a-f0-9]{1,8}$/),note:z.string().max(2000)})
 const imageUrl=z.url({protocol:/^https?$/}).max(2048).refine(value=>{const parsed=new URL(value);return !parsed.username && !parsed.password})
 const imageReference=z.object({id:z.uuid(),title:z.string().trim().max(500),imageUrl,url:z.union([imageUrl,z.literal('')]),
   author:z.string().trim().max(500),terms:z.string().trim().max(4000),verified:z.boolean()})
   .refine(row=>!row.verified || (row.url && row.author && row.terms))
 const fact=z.object({id:z.uuid(),state:z.enum(['pending','confirmed','disputed','outdated']).optional(),assignee:z.string().trim().max(180).optional(),due:z.union([z.iso.date(),z.literal('')]).optional(),claim:z.string().max(1000),sourceId:z.union([z.uuid(),z.literal('')]),verified:z.boolean()})
 const channelFile=z.object({id:z.uuid(),variantOf:z.uuid().optional(),name:z.string().min(1).max(200),caption:z.string().max(2000)})
 const aiContext=z.object({org:z.string(),action:z.enum(['generate','adapt','revise','review','hashtags']),model:z.string().max(500),
   styleExamples:z.array(z.object({platform:z.string().max(64),url:z.url({protocol:/^https?$/}).max(2048),
     excerpt:z.string().max(1200),rule:z.string().max(1000)})).max(6).optional(),
   promptRevision:z.number().int().nonnegative(),instruction:z.string().max(4000),rulesRevision:z.number().int().nonnegative(),rules:z.string().max(4000)})
 const p=z.object({dataClass:dataClass.optional(),sensitivityFlags:sensitivityFlags.optional(),visualPurpose:z.enum(['','illustration','documentary']).optional(),visualFactId:z.union([z.uuid(),z.literal('')]).optional(),visualFrames:z.array(frameInput).max(10).optional(),videoStoryboard:z.array(z.object({shot:z.string().max(500),speech:z.string().max(500),seconds:z.number().min(1).max(3600)})).max(30).optional(),repeatExceptions:z.record(z.uuid(),z.string().trim().min(1).max(200)).optional(),generatedCitations:z.array(z.object({quote:z.string().min(1).max(2000),sourceId:z.uuid().nullable()})).max(30).optional(),channelSchedule:z.record(z.string().max(64),z.strictObject({date:z.iso.date(),time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)})).optional(),strictStructure:z.strictObject({title:z.string().min(1).max(180),sections:z.array(z.string().max(180)).min(1).max(24)}).nullable().optional(),ideaDetails:z.strictObject({season:z.string().max(2000).optional(),priority:z.string().max(2000).optional(),origin:z.string().max(2000).optional(),stage:z.string().max(2000).optional()}).optional(),lastEditorialContext:aiContext.optional(),imageReferences:z.array(imageReference).max(30).refine(items=>new Set(items.map(item=>item.id)).size===items.length).optional(),channelFiles:z.record(z.string().max(64),z.array(channelFile).max(10)).optional(),planningLocked:z.boolean().optional(),editorialBrief:z.string().max(4000).optional(),facts:z.array(fact).max(50).optional(),intakeAssetId:z.uuid().nullable().optional(),intakeAssetIds:z.array(z.uuid()).max(10).refine(ids=>new Set(ids).size===ids.length).optional(),aiReviews:z.record(z.string().regex(/^(?:base|(?:vk|telegram|max|instagram|tiktok|youtube|rutube|ok)(?:~[0-9a-f-]{36})?)$/),review).optional(),sources:z.array(source).max(30).optional(),sourceConflict:z.string().max(2000).optional(),sourceResolution:resolution.optional(),organization:z.string(),imageAssetId:z.uuid().nullable().optional(),eventDate:calendarDate.optional(),preparationDue:calendarDate.optional(),approvalDue:calendarDate.optional(),format:z.string().trim().max(120).optional(),title:z.string().trim().min(1).max(180),body:z.string(),date:calendarDate,revision:z.number().int().positive().optional(),status:z.enum(['draft','review','ready','published']),platforms:z.array(z.string().min(1).max(64)).min(1).max(64)}).passthrough().parse(req.body)
 validatePreparation(p)
 const writer=await organization(req,p.organization)
 if(p.facts?.some(fact=>(fact.sourceId && !p.sources?.some(item=>item.id===fact.sourceId)) ||
    (fact.verified && (!fact.sourceId || !fact.claim.trim())))) fail(422,'Проверьте связи фактов с источниками материала')
 if(p.lastEditorialContext?.org && p.lastEditorialContext.org!==p.organization)fail(422,'Контекст ответа ИИ относится к другой организации.')
 const citations=[...(p.sources??[]),...Object.values(p.aiReviews??{}).flatMap(review=>review.evidence)].filter(s=>s.snapshotId)
 if(citations.length){
   const ids=[...new Set(citations.map(s=>s.snapshotId))]
   const snapshots=await db.execute(sql`SELECT id,url FROM source_page_snapshots WHERE org_id=${p.organization}
     AND id IN(SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`)
   const urls=new Map(snapshots.rows.map(row=>[row.id,row.url]))
   if(citations.some(s=>urls.get(s.snapshotId)!==s.url))fail(422,'Снимок источника недоступен или относится к другой ссылке.')
 }
 const available=(await db.execute(sql`SELECT platform FROM channels WHERE org_id=${p.organization}`)).rows
 const supported=new Set(available.map(channel=>channel.platform))
 if(new Set(p.platforms).size!==p.platforms.length || p.platforms.some(platform=>!supported.has(platform)))
   fail(422,'Выберите разные площадки из каналов учреждения.')
 const originals=p.intakeAssetIds ?? (p.intakeAssetId?[p.intakeAssetId]:[])
 if(p.intakeAssetId && originals[0]!==p.intakeAssetId)fail(422,'Проверьте первое вложение входящей темы.')
 if(originals.length){
   const assets=await db.execute(sql`SELECT id FROM assets WHERE org_id=${p.organization}
     AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(originals)}::jsonb))`)
   if(assets.rowCount!==originals.length)fail(422,'Вложение входящей темы недоступно в этом учреждении.')
   p.intakeAssetId=originals[0]
 }
 if(p.channelFiles){
   for(const [platform,files] of Object.entries(p.channelFiles)){
     if(!supported.has(platform) || new Set(files.map(file=>file.id)).size!==files.length)
       fail(422,'Проверьте площадку и список вложений')
   }
   const ids=[...new Set(Object.values(p.channelFiles).flat().map(file=>file.id))]
   if(ids.length){
     const assets=await db.execute(sql`SELECT a.id,a.name,v.source_id AS original,x.channel FROM assets a LEFT JOIN asset_photo_variant_attachments x ON x.asset_id=a.id
       LEFT JOIN asset_photo_variants v ON v.id=x.variant_id WHERE a.org_id=${p.organization} AND a.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`)
     if(assets.rowCount!==ids.length)fail(422,'Вложение недоступно учреждению')
     const originals=new Map(assets.rows.map(asset=>[asset.id,asset]))
     for(const [platform,files] of Object.entries(p.channelFiles))for(const file of files){
       const asset=originals.get(file.id)
       file.name=asset.name
       if(asset.original){
         if(asset.channel!==platform)fail(422,'Копия подготовлена для другой площадки.')
         file.variantOf=asset.original
       }else delete file.variantOf
     }
   }
 }
 if(p.imageAssetId && !(await db.execute(sql`SELECT 1 FROM assets WHERE id=${p.imageAssetId} AND org_id=${p.organization}`)).rowCount)
   fail(422,'Оригинал изображения недоступен в этом учреждении.')
 if (!['draft','review'].includes(p.status)) fail(422,'Для подтверждения используйте действия согласования и размещения.')
 const saveId=z.uuid().optional().parse(p.saveRequestId)
 delete p.saveRequestId
 delete p.lastEditorSaveId
 delete p.transferSchedule
 delete p.archiveOrigin
 return db.transaction(async tx=>{
 await requireMaterialEditor(tx,writer,p.organization)
 if(p.revision){
   const previous=(await tx.execute(sql`SELECT p.content,m.role FROM materials p JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${writer.id}
     WHERE p.id=${id} AND p.org_id=${p.organization} FOR UPDATE OF p`)).rows[0]
   if(previous){
     const old=previous.content
     if(p.dataClass===undefined&&old.dataClass!==undefined)p.dataClass=old.dataClass
     if(p.sensitivityFlags===undefined&&old.sensitivityFlags!==undefined)p.sensitivityFlags=old.sensitivityFlags
     const lowering=(old.dataClass==='restricted'&&p.dataClass!=='restricted')||(old.sensitivityFlags??[]).some(flag=>!p.sensitivityFlags?.includes(flag))
     if(lowering&&!['admin','approver'].includes(previous.role))fail(403,'Снятие ограничений требует согласования.')
   }
 }
 const content=JSON.stringify({...p,placed:[]})
 const replaySave=async()=>saveId && (await tx.execute(sql`SELECT revision FROM materials
   WHERE id=${id} AND org_id=${p.organization} AND editor_save_id=${saveId}
     AND revision=${(p.revision??0)+1} AND content=${content}::jsonb FOR SHARE`)).rows[0]
 const previousSave=await replaySave()
 if(previousSave)return {revision:previousSave.revision}
 if(p.status==='review')await checkRubricFrequency(tx,p.organization,id,p,fail)
 if(typeof p.tag==='string' && p.tag){
   const rubric=(await tx.execute(sql`SELECT state FROM editorial_rubrics WHERE org_id=${p.organization} AND name=${p.tag} FOR SHARE`)).rows[0]
   if(rubric && rubric.state!=='active'){
     const kept=await tx.execute(sql`SELECT 1 FROM materials WHERE id=${id} AND org_id=${p.organization} AND content->>'tag'=${p.tag}`)
     if(!kept.rowCount)fail(409,'Эта рубрика больше не доступна для новых материалов. Выберите другую.')
   }
 }
 const citationsOf=value=>[...(value?.sources??[]),...Object.values(value?.aiReviews??{}).flatMap(review=>review.evidence??[])]
 const knowledge=citationsOf(p).filter(s=>s.knowledgeRef)
 if(knowledge.length){
   const prior=p.revision?(await tx.execute(sql`SELECT content FROM materials WHERE id=${id} AND org_id=${p.organization} AND revision=${p.revision} FOR UPDATE`)).rows[0]:null
   await verifyKnowledgeCitations(tx,p.organization,knowledge,citationsOf(prior?.content))
 }
 const result=p.revision?await tx.execute(sql`UPDATE materials SET editor_save_id=${saveId??null},title=${p.title},body=${p.body},planned_on=NULLIF(${p.date},'')::date,content=${content}::jsonb,revision=revision+1 WHERE id=${id} AND org_id=${p.organization} AND revision=${p.revision} RETURNING revision`):await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,planned_on,content,editor_save_id) VALUES(${id},${p.organization},${p.title},${p.body},NULLIF(${p.date},'')::date,${content}::jsonb,${saveId??null}) ON CONFLICT DO NOTHING RETURNING revision`)
 if(!result.rowCount && saveId){
   const concurrentSave=await replaySave()
   if(concurrentSave)return {revision:concurrentSave.revision}
 }
 if(!result.rowCount && !p.revision && p.intake===true){
   const replay=await tx.execute(sql`SELECT revision FROM materials WHERE id=${id} AND org_id=${p.organization}
     AND revision=1 AND content=${content}::jsonb FOR SHARE`)
   if(replay.rowCount)return {revision:replay.rows[0].revision}
 }
 if(!result.rowCount)fail(409,'Материал изменился. Сохраните свой текст и обновите страницу.')
 return {revision:result.rows[0].revision}
 })
})
app.get('/api/posts/:id/approvals/:revision',async req=>{
  const actor=await user(req), id=z.uuid().parse(req.params.id)
  const revision=z.coerce.number().int().positive().max(2147483647).parse(req.params.revision)
  const record=(await db.execute(sql`SELECT a.snapshot FROM material_approvals a
    JOIN materials p ON p.id=a.material_id JOIN memberships m ON m.org_id=p.org_id
    WHERE p.id=${id} AND m.user_id=${actor.id} AND a.revision=${revision}`)).rows[0]
  if(!record) fail(404,'Согласованная версия недоступна')
  return record.snapshot
})
app.get('/api/posts/:id/history',async req=>{
  const actor=await user(req), id=z.uuid().parse(req.params.id)
  return (await db.execute(sql`WITH visible AS (
    SELECT p.id FROM materials p JOIN memberships m ON m.org_id=p.org_id
    WHERE p.id=${id} AND m.user_id=${actor.id}
  ), events AS (
    SELECT a.revision,a.approved_at AS occurred,a.approved_by AS actor,'approve' AS kind,NULL::text AS platform,NULL::text AS reason,
      NULL::timestamptz AS published_at,NULL::text AS external_id,NULL::text AS publication_url
    FROM material_approvals a JOIN visible v ON v.id=a.material_id
    UNION ALL
    SELECT p.revision,p.confirmed_at,p.confirmed_by,'confirm',c.platform,NULL,p.published_at,p.external_id,p.publication_url
    FROM manual_placements p JOIN visible v ON v.id=p.material_id JOIN channels c ON c.id=p.channel_id
    UNION ALL
    SELECT r.revision,r.occurred,r.reviewer,'return',NULL,r.reason,NULL,NULL,NULL FROM review_returns r JOIN visible v ON v.id=r.material_id
  ) SELECT e.revision,e.occurred,e.kind,e.platform,e.reason,u.login,e.published_at,e.external_id,e.publication_url FROM events e JOIN users u ON u.id=e.actor
    ORDER BY e.occurred DESC,e.kind DESC,e.platform`)).rows
})
const taskAssignment=z.object({assignee:z.uuid(),due:z.iso.date()})
app.get('/api/organizations/:id/matrix',async req=>{
  const org=z.string().parse(req.params.id)
  await organization(req,org)
  const {scope,from,to}=z.object({scope:z.string().min(1),from:z.iso.date(),to:z.iso.date()}).parse(req.query)
  if(from>to) fail(422,'Проверьте границы периода')
  const config=(await db.execute(sql`SELECT scope,groups,revision FROM content_matrices
    WHERE org_id=${org} AND scope IN ('all',${scope}) ORDER BY (scope=${scope}) DESC LIMIT 1`)).rows[0]
  const counts=await db.execute(sql`SELECT p.content->>'tag' AS tag,'plan' AS metric,count(*)::int AS count
    FROM materials p JOIN channels c ON c.org_id=p.org_id AND coalesce(p.content->'platforms',jsonb_build_array(p.content->>'platform')) ? c.platform
    WHERE p.org_id=${org} AND p.planned_on BETWEEN ${from}::date AND ${to}::date AND (${scope}='all' OR c.platform=${scope}) GROUP BY 1
    UNION ALL SELECT a.snapshot->>'tag','actual',count(*)::int FROM confirmed_channel_placements m JOIN channels c ON c.id=m.channel_id
    JOIN material_approvals a ON a.material_id=m.material_id AND a.revision=m.revision
    WHERE c.org_id=${org} AND (m.confirmed_at AT TIME ZONE 'Europe/Moscow')::date BETWEEN ${from}::date AND ${to}::date
    AND (${scope}='all' OR c.platform=${scope}) GROUP BY 1`)
  return {groups:config?.groups ?? initialMatrix(org),revision:config?.scope===scope?config.revision:0,counts:counts.rows}
})
app.put('/api/organizations/:id/matrix',async req=>{
  const org=z.string().parse(req.params.id),actor=await user(req)
  const group=z.object({name:z.string().trim().min(1).max(160),tags:z.array(z.string().trim().min(1).max(160)).max(150),
    target:z.number().int().min(0).max(100),min:z.number().int().min(0),max:z.number().int().min(0).nullable(),tolerance:z.number().int().min(0).max(100)})
  const {scope,groups,revision}=z.object({scope:z.string().min(1),groups:z.array(group).min(1).max(80),revision:z.number().int().nonnegative()}).parse(req.body)
  const tags=groups.flatMap(g=>g.tags)
  if(groups.reduce((sum,g)=>sum+g.target,0)!==100 || new Set(tags).size!==tags.length || groups.some(g=>g.max!==null && g.max<g.min))
    fail(422,'Сумма целей должна быть 100%, рубрики должны быть уникальны, максимум не может быть меньше минимума.')
  return db.transaction(async tx=>{
    const membership=await tx.execute(sql`SELECT 1 FROM memberships WHERE org_id=${org} AND user_id=${actor.id} AND role='admin' FOR SHARE`)
    if(!membership.rowCount) fail(403,'Цели задаёт администратор учреждения')
    if(scope!=='all' && !(await tx.execute(sql`SELECT 1 FROM channels WHERE org_id=${org} AND platform=${scope}`)).rowCount) fail(422,'Площадка недоступна')
    const data=JSON.stringify(groups)
    const result=revision===0?await tx.execute(sql`INSERT INTO content_matrices(org_id,scope,groups) VALUES(${org},${scope},${data}::jsonb) ON CONFLICT DO NOTHING RETURNING revision`):
      await tx.execute(sql`UPDATE content_matrices SET groups=${data}::jsonb,revision=revision+1 WHERE org_id=${org} AND scope=${scope} AND revision=${revision} RETURNING revision`)
    if(!result.rowCount) fail(409,'Матрица изменилась. Откройте её заново.')
    return result.rows[0]
  })
})
app.get('/api/weekly-series',async req=>{
  const actor=await user(req)
  return (await db.execute(sql`SELECT s.*,s.starts_on::text AS starts_on,s.ends_on::text AS ends_on FROM weekly_series s JOIN memberships m ON m.org_id=s.org_id WHERE m.user_id=${actor.id} ORDER BY s.title,s.id`)).rows
})
const recurrence=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('standard')}),
  z.object({kind:z.literal('daily')}),
  z.object({kind:z.literal('weekdays'),days:z.array(z.number().int().min(1).max(7)).min(1).max(7)}),
  z.object({kind:z.literal('interval'),anchor:z.iso.date(),every:z.number().int().min(1).max(3660)}),
  z.object({kind:z.literal('yearly'),anchor:z.iso.date()}),
  z.object({kind:z.literal('dates'),dates:z.array(z.iso.date()).min(1).max(366)})
]).and(z.object({excluded_dates:z.array(z.iso.date()).max(366).optional(),months:z.array(z.number().int().min(1).max(12)).min(1).max(12).optional()}))
app.put('/api/organizations/:id/weekly-series/:series',async req=>{
  const actor=await user(req),org=z.string().parse(req.params.id),id=z.uuid().parse(req.params.series)
  const p=z.object({sequence_titles:z.array(z.string().trim().min(1).max(100)).max(32).optional(),scope:z.enum(['rule','future','all']).default('rule'),title:z.string().trim().min(1).max(180),tag:z.string().trim().min(1).max(120),platform:z.string(),platforms:z.array(z.string()).min(1).max(64).optional(),
    automatic:z.boolean().optional(),use_bank:z.boolean().optional(),body_template:z.string().trim().min(1).max(12000).nullish(),recurrence:recurrence.nullish(),template_scopes:z.record(z.string(),z.string().max(120)).optional(),horizon_days:z.number().int().min(0).max(366).nullish(),assignee_id:z.uuid().nullish(),starts_on:z.iso.date().nullish(),ends_on:z.iso.date().nullish(),post_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullish(),
    weekday:z.number().int().min(1).max(7),month_day:z.number().int().min(1).max(31).nullable().optional(),enabled:z.boolean(),revision:z.number().int().nonnegative()}).parse(req.body)
  if(p.starts_on && p.ends_on && p.starts_on>p.ends_on) fail(422,'Окончание серии раньше начала')
  if(p.sequence_titles?.length && (!p.starts_on || !p.ends_on || Date.parse(p.ends_on)-Date.parse(p.starts_on)>3660*86400000))
    fail(422,'Для цикла задайте начало и конец в пределах десяти лет.')
  return db.transaction(async tx=>{
    const selected=p.platforms ?? [p.platform]
    if(selected[0]!==p.platform || new Set(selected).size!==selected.length) fail(422,'Выберите разные каналы учреждения')
    const permission=await tx.execute(sql`SELECT c.platform FROM memberships m JOIN channels c ON c.org_id=m.org_id WHERE m.org_id=${org} AND
      m.user_id=${actor.id} AND m.role='admin' FOR SHARE`)
    if(!permission.rowCount) fail(403,'Недостаточно прав для настройки серии')
    if(selected.some(channel=>!permission.rows.some(row=>row.platform===channel))) fail(422,'Канал недоступен учреждению')
    if(p.assignee_id) await eligibleAssignee(tx,org,p.assignee_id)
    if(p.template_scopes) {
      if(Object.keys(p.template_scopes).some(channel=>!selected.includes(channel))) fail(422,'Шаблон относится к отключённой площадке')
      await seriesTemplates(tx,org,p.template_scopes)
    }
    const serialized=JSON.stringify(selected)
    const result=p.revision===0?await tx.execute(sql`INSERT INTO weekly_series(id,org_id,title,tag,platform,platforms,weekday,month_day,enabled,starts_on,ends_on,post_time,horizon_days,assignee_id,template_scopes,recurrence,body_template,use_bank,automation_owner)
      VALUES(${id},${org},${p.title},${p.tag},${p.platform},${serialized}::jsonb,${p.weekday},${p.month_day ?? null},${p.enabled},${p.starts_on ?? null},${p.ends_on ?? null},${p.post_time ?? null},${p.horizon_days ?? null},${p.assignee_id ?? null},${JSON.stringify(p.template_scopes ?? {})}::jsonb,${p.recurrence?JSON.stringify(p.recurrence):null}::jsonb,${p.body_template ?? null},${p.use_bank ?? false},${p.automatic?actor.id:null}) ON CONFLICT DO NOTHING RETURNING *`)
      :await tx.execute(sql`UPDATE weekly_series SET title=${p.title},tag=${p.tag},platforms=CASE WHEN ${p.platforms!==undefined} OR platform<>${p.platform} THEN ${serialized}::jsonb ELSE platforms END,platform=${p.platform},weekday=${p.weekday},month_day=CASE WHEN ${p.month_day!==undefined} THEN ${p.month_day ?? null}::integer ELSE month_day END,
        starts_on=CASE WHEN ${p.starts_on!==undefined} THEN ${p.starts_on ?? null}::date ELSE starts_on END,
        ends_on=CASE WHEN ${p.ends_on!==undefined} THEN ${p.ends_on ?? null}::date ELSE ends_on END,
        automation_owner=CASE WHEN ${p.automatic!==undefined} THEN ${p.automatic?actor.id:null}::uuid ELSE automation_owner END,use_bank=coalesce(${p.use_bank ?? null}::boolean,use_bank),body_template=CASE WHEN ${p.body_template!==undefined} THEN ${p.body_template ?? null}::text ELSE body_template END,
        recurrence=CASE WHEN ${p.recurrence!==undefined} THEN ${p.recurrence?JSON.stringify(p.recurrence):null}::jsonb ELSE recurrence END,
        template_scopes=CASE WHEN ${p.template_scopes!==undefined} THEN ${JSON.stringify(p.template_scopes ?? {})}::jsonb
          ELSE coalesce((SELECT jsonb_object_agg(k,v) FROM jsonb_each(template_scopes) e(k,v) WHERE
            (CASE WHEN ${p.platforms!==undefined} OR platform<>${p.platform} THEN ${serialized}::jsonb ELSE platforms END) ? k),'{}'::jsonb) END,
        horizon_days=CASE WHEN ${p.horizon_days!==undefined} THEN ${p.horizon_days ?? null}::integer ELSE horizon_days END,
        assignee_id=CASE WHEN ${p.assignee_id!==undefined} THEN ${p.assignee_id ?? null}::uuid ELSE assignee_id END,
        post_time=CASE WHEN ${p.post_time!==undefined} THEN ${p.post_time ?? null}::text ELSE post_time END,enabled=${p.enabled},revision=revision+1
        WHERE id=${id} AND org_id=${org} AND revision=${p.revision} RETURNING *`)
    if(!result.rowCount) fail(409,'Правило изменилось. Откройте его заново.')
    let saved=result.rows[0]
    if(p.sequence_titles!==undefined)saved=(await tx.execute(sql`UPDATE weekly_series SET sequence_titles=${JSON.stringify(p.sequence_titles)}::jsonb WHERE id=${id} RETURNING *`)).rows[0]
    await reviseSeriesDrafts(tx,org,saved,p.scope)
    return saved
  })
})
app.get('/api/organizations/:id/planning-reserves',async req=>{
  const org=z.string().parse(req.params.id)
  await organization(req,org)
  const {from,to}=z.object({from:z.iso.date(),to:z.iso.date()}).parse(req.query)
  return (await db.execute(sql`SELECT id,platform,day::text AS day FROM planning_reserves WHERE org_id=${org} AND day BETWEEN ${from}::date AND ${to}::date ORDER BY day,platform`)).rows
})
app.post('/api/organizations/:id/planning-reserves',async req=>{
  const org=z.string().parse(req.params.id),actor=await user(req)
  const {platform,day}=z.object({platform:z.string(),day:z.iso.date()}).parse(req.body)
  return db.transaction(async tx=>{
    await requireMaterialEditor(tx,actor,org)
    const permission=await tx.execute(sql`SELECT 1 FROM organizations o JOIN channels c ON c.org_id=o.id
      WHERE o.id=${org} AND c.platform=${platform} FOR UPDATE OF o FOR SHARE OF c`)
    if(!permission.rowCount) fail(403,'Площадка учреждения недоступна')
    const existing=await tx.execute(sql`SELECT id FROM planning_reserves WHERE org_id=${org} AND platform=${platform} AND day=${day}`)
    if(existing.rowCount) return existing.rows[0]
    const occupied=await tx.execute(sql`SELECT 1 FROM materials p WHERE p.org_id=${org} AND p.planned_on=${day} AND
      coalesce(p.content->'platforms',jsonb_build_array(p.content->>'platform')) ? ${platform} LIMIT 1`)
    if(occupied.rowCount) fail(409,'На эту дату уже запланирована публикация площадки.')
    return (await tx.execute(sql`INSERT INTO planning_reserves(org_id,platform,day) VALUES(${org},${platform},${day}) RETURNING id`)).rows[0]
  })
})
app.delete('/api/organizations/:id/planning-reserves/:reserve',async req=>{
  const org=z.string().parse(req.params.id),id=z.uuid().parse(req.params.reserve),actor=await user(req)
  return db.transaction(async tx=>{
    await requireMaterialEditor(tx,actor,org)
    const result=await tx.execute(sql`DELETE FROM planning_reserves WHERE org_id=${org} AND id=${id}`)
    if(!result.rowCount) fail(404,'Резерв уже снят или недоступен')
    return {removed:true}
  })
})
app.get('/api/weekly-series/preview',async req=>{
  const actor=await user(req)
  const {org,from,to}=z.object({org:z.string(),from:z.iso.date(),to:z.iso.date()}).parse(req.query)
  if(from>to || Date.parse(to)-Date.parse(from)>366*86400000) fail(422,'Выберите период до года')
  return previewSeries(db,actor,org,from,to)
})
app.post('/api/organizations/:id/weekly-series/apply',async req=>{
  const actor=await user(req),org=z.string().parse(req.params.id)
  const rows=z.array(z.object({id:z.uuid(),date:z.iso.date(),revision:z.number().int().positive(),idea_id:z.uuid().optional(),idea_revision:z.number().int().positive().optional()})).min(1).max(500).parse(req.body)
  return applySeries(db,actor,org,rows)
})
const ideaPeriod=z.object({prefer:z.string().max(4500).refine(raw=>!raw || raw.split(',').every(id=>z.uuid().safeParse(id).success)).default(''),exclude:z.string().max(18500).refine(raw=>!raw || raw.split(',').every(id=>z.uuid().safeParse(id).success)).default(''),mode:z.enum(['ideas','reschedule']).default('ideas'),from:z.iso.date(),to:z.iso.date(),dailyLimit:z.coerce.number().int().min(1).max(50).default(1),platform:z.string().max(64).optional(),tag:z.string().trim().max(120).optional()}).refine(p=>p.from<=p.to && Date.parse(p.to)-Date.parse(p.from)<=366*86400000)
app.get('/api/organizations/:id/idea-plan',async req=>{
  const org=z.string().parse(req.params.id)
  await organization(req,org)
  const {from,to,...options}=ideaPeriod.parse(req.query)
  return planIdeas(db,org,from,to,options)
})
app.post('/api/organizations/:id/idea-plan',async req=>{
  const org=z.string().parse(req.params.id),actor=await organization(req,org)
  const {from,to,...options}=ideaPeriod.parse(req.body)
  const {selected}=z.object({selected:z.array(z.object({id:z.uuid(),date:z.iso.date(),revision:z.number().int().positive()})).min(1).max(500)}).parse(req.body)
  return db.transaction(async tx=>{
    return scheduleIdeas(tx,actor,org,from,to,options,selected,requireMaterialEditor,fail)
  })
})
app.get('/api/organizations/:id/planning-batches',async req=>{
  const org=z.string().parse(req.params.id),actor=await user(req)
  const {from,to}=z.object({from:z.iso.date(),to:z.iso.date()}).parse(req.query)
  return (await db.execute(sql`SELECT b.id,b.created_at,b.first_day::text,b.last_day::text,b.created_count,b.undone_at,b.restored_count,b.removed_count,b.kept_count,u.login,
    (b.author=${actor.id} OR m.role='admin') AS can_undo FROM planning_batches b JOIN users u ON u.id=b.author
    JOIN memberships m ON m.org_id=b.org_id AND m.user_id=${actor.id}
    WHERE b.org_id=${org} AND b.first_day<=${to}::date AND b.last_day>=${from}::date ORDER BY b.created_at DESC`)).rows
})
app.post('/api/organizations/:id/planning-batches/:batch/undo',async req=>{
  const org=z.string().parse(req.params.id),id=z.uuid().parse(req.params.batch),actor=await user(req)
  return db.transaction(async tx=>{
    await requireMaterialEditor(tx,actor,org)
    const batch=(await tx.execute(sql`SELECT b.*,m.role FROM planning_batches b JOIN memberships m ON m.org_id=b.org_id AND m.user_id=${actor.id}
      WHERE b.id=${id} AND b.org_id=${org} FOR UPDATE OF b FOR SHARE OF m`)).rows[0]
    if(!batch) fail(404,'Пакет недоступен')
    if(batch.author!==actor.id && batch.role!=='admin') fail(403,'Пакет может отменить его автор или администратор')
    if(batch.undone_at) return {removed:batch.removed_count,kept:batch.kept_count,...(batch.restored_count?{restored:batch.restored_count}:{})}
    const result=await tx.execute(sql`DELETE FROM materials p WHERE p.org_id=${org} AND p.planning_batch_id=${id}
      AND p.revision=1 AND p.content->>'planningLocked' IS DISTINCT FROM 'true' AND p.content->>'status'='draft' AND NOT EXISTS(SELECT 1 FROM material_approvals a WHERE a.material_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM review_returns r WHERE r.material_id=p.id)`)
    const removed=Number(result.rowCount)
    const moves=await tx.execute(sql`SELECT material_id FROM planned_idea_moves WHERE batch_id=${id}`)
    const restored=Number((await tx.execute(sql`UPDATE materials p SET planned_on=m.previous_day,
      weekly_series_id=CASE WHEN m.original_series_content IS NULL THEN p.weekly_series_id END,
      series_date=CASE WHEN m.original_series_content IS NULL THEN p.series_date END,
      content=coalesce(m.original_series_content,jsonb_set(p.content,'{date}',to_jsonb(coalesce(m.previous_day::text,'')))),revision=p.revision+1
      FROM planned_idea_moves m WHERE m.batch_id=${id} AND m.material_id=p.id AND p.org_id=${org} AND p.revision=m.applied_revision
      AND p.content->>'status'='draft' AND p.content->>'planningLocked' IS DISTINCT FROM 'true'`)).rowCount)
    const kept=moves.rows.length-restored+Number((await tx.execute(sql`SELECT count(*) AS n FROM materials WHERE planning_batch_id=${id}`)).rows[0].n)
    await tx.execute(sql`UPDATE planning_batches SET undone_at=now(),restored_count=${restored},removed_count=${removed},kept_count=${kept} WHERE id=${id}`)
    return {removed,kept,...(restored?{restored}:{})}
  })
})
app.get('/api/ecology-dates',async req=>{
  const actor=await user(req)
  return (await db.execute(sql`SELECT e.id,e.org_id,e.title,e.event_date::text,e.lead_days,e.end_on::text AS end_on,e.region,e.rubric,e.event_kind,(e.automation_owner IS NOT NULL) AS automatic,(e.event_date-e.lead_days)::text AS suggest_on,
    e.source_url,e.source_excerpt,e.source_date::text,e.material_id FROM ecology_dates e JOIN memberships m ON m.org_id=e.org_id
    WHERE m.user_id=${actor.id} ORDER BY e.event_date,e.title,e.id`)).rows
})
app.post('/api/ecology-dates',async req=>{
  const input=z.object({org:z.string(),id:z.uuid(),title:z.string().trim().min(1).max(180),date:z.iso.date(),
    lead:z.number().int().min(0).max(365),url:z.url({protocol:/^https?$/}).max(2048).refine(value=>{
      const parsed=new URL(value);return !parsed.username && !parsed.password
    }),excerpt:z.string().trim().min(1).max(4000),sourceDate:z.iso.date()}).parse(req.body)
  const actor=await user(req)
  return db.transaction(async tx=>{
    await requireMaterialEditor(tx,actor,input.org)
    const result=await tx.execute(sql`INSERT INTO ecology_dates(id,org_id,title,event_date,lead_days,source_url,source_excerpt,source_date)
    VALUES(${input.id},${input.org},${input.title},${input.date},${input.lead},${input.url},${input.excerpt},${input.sourceDate})
    ON CONFLICT DO NOTHING RETURNING id`)
  if(!result.rowCount) fail(409,'Дата с этим идентификатором уже существует')
    return {id:input.id}
  })
})
app.post('/api/ecology-dates/:id/draft',async req=>{
  const actor=await user(req),id=z.uuid().parse(req.params.id)
  return db.transaction(async tx=>{
    const row=(await tx.execute(sql`SELECT e.*,e.event_date::text AS day,e.source_date::text AS cited FROM ecology_dates e
      JOIN memberships m ON m.org_id=e.org_id AND m.user_id=${actor.id} WHERE e.id=${id} FOR UPDATE OF e FOR SHARE OF m`)).rows[0]
    if(!row) fail(404,'Дата недоступна')
    await requireMaterialEditor(tx,actor,row.org_id)
    return createEcologyDraft(tx,row)
  })
})
app.get('/api/revision-tasks',async req=>{
  const actor=await user(req)
  return (await db.execute(sql`SELECT t.material_id,p.title,t.assignee,u.login,t.due_on::text AS due,t.reason,t.returned_revision,t.revision
    FROM revision_tasks t JOIN materials p ON p.id=t.material_id JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${actor.id}
    JOIN users u ON u.id=t.assignee WHERE NOT t.closed ORDER BY t.due_on,p.title`)).rows
})
app.get('/api/organizations/:id/task-assignees',async req=>{
  const org=z.string().parse(req.params.id),actor=await organization(req,org)
  return (await db.execute(sql`SELECT u.id,u.login FROM users u JOIN memberships m ON m.user_id=u.id AND m.org_id=${org}
    JOIN memberships manager ON manager.org_id=m.org_id AND manager.user_id=${actor.id} AND manager.role IN ('approver','admin')
    WHERE NOT u.disabled AND m.role IN ('editor','admin','approver') ORDER BY u.login`)).rows
})
app.patch('/api/posts/:id/revision-task',async req=>{
  const actor=await user(req),id=z.uuid().parse(req.params.id)
  const input=taskAssignment.extend({revision:z.number().int().positive()}).parse(req.body)
  return db.transaction(async tx=>{
    const row=(await tx.execute(sql`SELECT p.org_id FROM materials p JOIN memberships m ON p.org_id=m.org_id
      WHERE p.id=${id} AND m.user_id=${actor.id} AND m.role IN ('admin','approver') FOR UPDATE OF p FOR SHARE OF m`)).rows[0]
    if(!row) fail(403,'Недостаточно прав')
    await eligibleAssignee(tx,row.org_id,input.assignee)
    const result=await tx.execute(sql`UPDATE revision_tasks SET assignee=${input.assignee},due_on=${input.due},revision=revision+1
      WHERE material_id=${id} AND NOT closed AND revision=${input.revision} RETURNING revision`)
    if(!result.rowCount) fail(409,'Задача изменилась. Откройте её заново.')
    return result.rows[0]
  })
})
app.post('/api/posts/:id/workflow', async req => {
  const actor = await user(req)
  const id = z.string().uuid().parse(req.params.id)
  const action = z.discriminatedUnion('kind', [
    z.object({kind:z.enum(['approve','mark_ready']), revision:z.number().int().positive()}),
    z.object({kind:z.literal('return'), revision:z.number().int().positive(), reason:z.string().trim().min(1).max(2000),assignment:taskAssignment.optional()}),
    z.object({kind:z.literal('confirm'), revision:z.number().int().positive(), channel:z.string(),
      publishedAt:z.iso.datetime({offset:true}).optional(),externalId:z.string().trim().min(1).max(250).optional(),
      publicationUrl:z.url({protocol:/^https?$/}).max(2048).refine(value=>{
        const url=new URL(value)
        return !url.username && !url.password
      }).optional()}),
  ]).parse(req.body)
  const releaseReview=['approve','mark_ready'].includes(action.kind)?await independentReleaseReview(db,id,action.revision,actor,vault):null
  return db.transaction(async tx => {
    const record = (await tx.execute(sql`SELECT p.*,m.role FROM materials p
      JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${actor.id}
      WHERE p.id=${id} FOR UPDATE OF p`)).rows[0]
    if (!record) fail(404,'Материал недоступен')
    if (!['admin','approver'].includes(String(record.role))) fail(403,'Недостаточно прав')
    if (record.revision !== action.revision) fail(409,'Версия изменилась. Откройте материал заново.')
    const post = record.content as {status:string, platforms:string[], placed:string[]}
    if(action.kind!=='return')await ensurePublicationAllowed(tx,record,fail)
    if (action.kind === 'return') {
      if(post.status!=='review') fail(409,'Материал уже снят с проверки.')
      await tx.execute(sql`INSERT INTO review_returns(material_id,revision,reviewer,reason) VALUES(${id},${action.revision},${actor.id},${action.reason})`)
      if(action.assignment) {
        const {assignee,due}=action.assignment
        await eligibleAssignee(tx,record.org_id,assignee)
        await tx.execute(sql`INSERT INTO revision_tasks(material_id,assignee,due_on,reason,returned_revision)
          VALUES(${id},${assignee},${due},${action.reason},${action.revision})
          ON CONFLICT(material_id) DO UPDATE SET assignee=excluded.assignee,due_on=excluded.due_on,reason=excluded.reason,
          returned_revision=excluded.returned_revision,closed=false,revision=revision_tasks.revision+1`)
      } else {
        await tx.execute(sql`UPDATE revision_tasks SET reason=${action.reason},returned_revision=${action.revision},revision=revision+1 WHERE material_id=${id} AND NOT closed`)
      }
      post.status='draft'
      await tx.execute(sql`UPDATE materials SET revision=revision+1,content=${JSON.stringify(post)}::jsonb WHERE id=${id}`)
      return {status:post.status,revision:action.revision+1,placed:[]}
    } else if (action.kind === 'approve' || action.kind === 'mark_ready') {
      const rubricFrequency=await checkRubricFrequency(tx,record.org_id,id,record.content,fail)
      await checkPreparation(record.content,fail,tx,id)
      await checkRubricRelease(tx,record.org_id,record.content,action.kind,fail)
      const transfer=(await tx.execute(sql`SELECT platforms FROM interagency_release_windows WHERE target_material_id=${id}`)).rows[0]
      if(transfer && post.platforms.some(platform=>!transfer.platforms.includes(platform)))fail(409,'В версии получателя выбрана площадка вне условий передачи')
      if(criticalReview({...post,organization:record.org_id,body:record.body}))fail(409,'Исправьте критические замечания рецензента к текущей редакции.')
      if(action.kind==='mark_ready'){
        if(record.role!=='admin')fail(403,'Недостаточно прав для подготовки черновика к размещению.')
        if(post.status!=='draft')fail(409,'Откройте актуальную версию черновика.')
      }else if(post.status!=='review')fail(409,'Сначала передайте материал на проверку.')
      const mediaIds=[...new Set([record.content.imageAssetId,...post.platforms.flatMap(
        platform=>(record.content.channelFiles?.[platform] ?? []).map(file=>file.id)
      )].filter(Boolean))]
      const media=mediaIds.length?(await tx.execute(sql`SELECT id,name,state,origin,sha256,(SELECT to_jsonb(rights) FROM
        (SELECT ${rightsFields} FROM asset_rights_versions WHERE asset_id=assets.id ORDER BY revision DESC LIMIT 1) rights) AS rights
        FROM assets WHERE org_id=${record.org_id}
        AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(mediaIds)}::jsonb)) FOR SHARE`)).rows:[]
      if(media.length!==mediaIds.length) fail(409,'Оригинал согласуемой версии недоступен')
      for(const file of media){
        if(file.state!=='clean')fail(409,'Дождитесь проверки вложения «'+file.name+'».')
        if(file.origin!=='generated')continue
        if(record.content.visualPurpose!=='illustration')fail(409,'Выберите художественное назначение ИИ-изображения в визуальном проекте или замените его документальным оригиналом.')
        if(record.content.visualFactId && !record.content.facts?.some(f=>f.id===record.content.visualFactId))
          fail(409,'Выберите актуальный тематический факт для иллюстрации.')
        if(/репортаж|фотодоказательство|документальн/iu.test(String(record.content.format??'')))
          fail(409,'Для документального формата замените ИИ-иллюстрацию проверенным оригиналом.')
        for(const platform of post.platforms){
          const attachment=record.content.channelFiles?.[platform]?.find(item=>item.id===file.id)
          if((file.id===record.content.imageAssetId || attachment) && !/ИИ[- ]иллюстрация/iu.test(attachment?.caption??'')
            && !/ИИ[- ]иллюстрация/iu.test(record.content.versions?.[platform]??record.body??''))
            fail(409,'Укажите «ИИ-иллюстрация» в подписи или тексте версии '+platform+'.')
        }
      }
      const approvalSnapshot={...post,releaseReview,rubricFrequency,approvedFiles:Object.fromEntries(media.map(file=>[file.id,{name:file.name,origin:file.origin,sha256:file.sha256,...(file.rights?{rights:file.rights}:{})}]))}
      await tx.execute(sql`INSERT INTO material_approvals(material_id,revision,snapshot,approved_by)
        VALUES(${id},${action.revision},${JSON.stringify(approvalSnapshot)}::jsonb,${actor.id})`)
      await tx.execute(sql`UPDATE revision_tasks SET closed=true,revision=revision+1 WHERE material_id=${id} AND NOT closed`)
      post.status='ready'
    } else {
      if (!['ready','published'].includes(post.status)) fail(409,'Требуется согласование текущей версии.')
      const approved=await tx.execute(sql`SELECT 1 FROM material_approvals WHERE material_id=${id} AND revision=${action.revision}`)
      if(!approved.rowCount) fail(409,'После изменения материала требуется повторное согласование.')
      const target=(await tx.execute(sql`SELECT platform FROM channels WHERE id=${action.channel} AND org_id=${record.org_id}`)).rows[0]
      if (!target || !post.platforms.includes(String(target.platform))) fail(422,'Канал не входит в материал')
      const window=(await tx.execute(sql`SELECT release_at,now()>=release_at AS can_release,platforms FROM interagency_release_windows WHERE target_material_id=${id}`)).rows[0]
      if(window && !window.platforms.includes(target.platform))fail(409,'Площадка отсутствует в условиях передачи')
      if(window && !window.can_release)fail(409,window.release_at?'Интервал после публикации источника ещё не истёк':'Сначала подтвердите публикацию исходной версии')
      const unresolved=await tx.execute(sql`SELECT 1 FROM channel_deliveries WHERE material_id=${id}
        AND channel_id=${action.channel} AND state IN ('sending','unknown')`)
      if(unresolved.rowCount)fail(409,'Дождитесь результата отправки или выполните сверку в очереди доставки')
      if(action.publishedAt && Date.parse(action.publishedAt)>Date.now())fail(422,'Время фактической публикации ещё не наступило')
      const placed=await tx.execute(sql`INSERT INTO manual_placements(material_id,revision,channel_id,confirmed_by,published_at,external_id,publication_url)
        VALUES(${id},${action.revision},${action.channel},${actor.id},${action.publishedAt??null},${action.externalId??null},${action.publicationUrl??null})
        ON CONFLICT DO NOTHING RETURNING channel_id`)
      if(!placed.rowCount && (action.publishedAt || action.externalId || action.publicationUrl)){
        const same=await tx.execute(sql`SELECT 1 FROM manual_placements WHERE material_id=${id} AND revision=${action.revision}
          AND channel_id=${action.channel} AND published_at IS NOT DISTINCT FROM ${action.publishedAt??null}::timestamptz
          AND external_id IS NOT DISTINCT FROM ${action.externalId??null} AND publication_url IS NOT DISTINCT FROM ${action.publicationUrl??null}`)
        if(!same.rowCount)fail(409,'Размещение уже подтверждено с другими реквизитами. Проверьте историю.')
      }
      const placements=await tx.execute(sql`SELECT channel_id FROM manual_placements WHERE material_id=${id} AND revision=${action.revision}`)
      post.placed=[...new Set([...(post.placed ?? []),...placements.rows.map(row=>String(row.channel_id))])]
      if(post.placed.length===new Set(post.platforms).size) post.status='published'
    }
    await tx.execute(sql`UPDATE materials SET content=${JSON.stringify(post)}::jsonb WHERE id=${id}`)
    return {status:post.status,placed:post.placed??[]}
  })
})
app.delete('/api/posts/:id',async req=>{const u=await user(req);const id=z.string().uuid().parse(req.params.id)
 const revision=z.coerce.number().int().positive().parse(req.query.revision)
 await db.transaction(async tx=>{
   const target=await tx.execute(sql`SELECT p.id,p.org_id FROM materials p JOIN memberships m ON m.org_id=p.org_id
     WHERE p.id=${id} AND p.revision=${revision} AND m.user_id=${u.id} FOR UPDATE OF p FOR SHARE OF m`)
   if(!target.rowCount) fail(409,'Материал недоступен или изменился')
   await requireMaterialEditor(tx,u,target.rows[0].org_id)
   if((await tx.execute(sql`SELECT 1 FROM material_approvals WHERE material_id=${id} UNION ALL SELECT 1 FROM review_returns WHERE material_id=${id} LIMIT 1`)).rowCount)
     fail(409,'Удаление невозможно: у материала есть история согласования.')
   await tx.execute(sql`DELETE FROM materials WHERE id=${id}`)
 })
 return {deleted:true}})
async function visibleAsset(req) {
 const actor=await user(req),id=z.uuid().parse(req.params.id)
 const asset=(await db.execute(sql`SELECT a.* FROM assets a JOIN memberships m ON m.org_id=a.org_id WHERE a.id=${id} AND m.user_id=${actor.id}`)).rows[0]
 if(!asset) fail(404,'Оригинал недоступен')
 return asset
}
app.get('/api/assets/:id',async req=>{
 const {id,name,state,bytes,sha256,org_id,origin}=await visibleAsset(req)
 return {id,name,state,bytes,sha256,organization:org_id,origin}
})
registerMediaAcquisition(app,db,user,vault)
registerAssetRecognition(app,db,user,fail,vault)
async function cleanVideoAsset(req) {
  const asset=await visibleAsset(req)
  if(asset.state!=='clean') fail(409,'Оригинал должен пройти проверку')
  return asset
}
registerVideoLibrary(app,db,user,fail,vault)
app.get('/api/assets/:id/video-jobs',async req=>{
  const asset=await cleanVideoAsset(req)
  return (await db.execute(sql`SELECT id,kind,start_ms,end_ms,state,error,options FROM video_exports WHERE asset_id=${asset.id} ORDER BY created_at DESC,id`)).rows
})
app.get('/api/assets/:id/video-jobs/:job/download',async(req,res)=>{
  const asset=await cleanVideoAsset(req),job=z.uuid().parse(req.params.job)
  const result=await pool.query("SELECT kind,start_ms,end_ms,result FROM video_exports WHERE asset_id=$1 AND id=$2 AND state='ready'",[asset.id,job])
  if(!result.rowCount) fail(404,'Файл недоступен')
  const row=result.rows[0],format={clip:['video/mp4','mp4'],cover:['image/jpeg','jpg'],captions:['text/vtt','vtt']}[row.kind]
  return res.type(format[0]).header('Content-Disposition','attachment; filename="'+row.kind+'-'+row.start_ms+'-'+row.end_ms+'.'+format[1]+'"')
    .header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff').send(row.result)
})
let exportingVideo=false
app.post('/api/assets/:id/video-export',async(req,res)=>{
  const asset=await visibleAsset(req)
  await requireMaterialEditor(db,await user(req),asset.org_id)
  if(asset.state!=='clean') fail(409,'Оригинал должен пройти проверку')
  const input=z.object({kind:z.enum(['clip','cover','captions']),start:z.number().nonnegative(),end:z.number().nonnegative()}).parse(req.body)
  if(input.kind!=='cover' && (input.end<=input.start || input.end-input.start>120)) fail(422,'Выберите фрагмент длительностью до 120 секунд')
  if(exportingVideo) fail(429,'Сервер обрабатывает видео. Повторите позже.')
  exportingVideo=true
  try {
    const path=resolve(vault,String(asset.id))
    const result=await withMediaInput(path,async inputPath=>{
      if(await fileDigest(inputPath)!==asset.sha256) fail(409,'Контрольная сумма оригинала не совпадает')
      return exportVideo(inputPath,input)
    })
    const formats={cover:['image/jpeg','jpg'],captions:['text/vtt','vtt'],clip:['video/mp4','mp4']}
    const [mime,extension]=formats[input.kind]
    return res.type(mime).header('Content-Disposition','attachment; filename="'+input.kind+'.'+extension+'"')
      .header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff').send(result)
  } finally {exportingVideo=false}
})
app.get('/api/assets/:id/download',async(req,res)=>{
 const asset=await visibleAsset(req)
 if(asset.state!=='clean') fail(409,'Оригинал не прошёл проверку')
 if(req.query.sha256!==undefined && req.query.sha256!==asset.sha256) fail(409,'Контрольная сумма оригинала изменилась. Обновите комплект.')
 const path=resolve(vault,String(asset.id))
 const stream=await verifiedStream(path,asset.sha256)
 const filename=encodeURIComponent(String(asset.name)).replace(/'/g,'%27')
 return res.header('Content-Disposition',"attachment; filename*=UTF-8''"+filename).header('Cache-Control','no-store')
   .header('X-Content-Type-Options','nosniff').type('application/octet-stream').send(stream)
})
app.post('/api/assets',{bodyLimit:29*1024*1024},async req=>{const p=z.object({org:z.string(),name:z.string().min(1).max(200),base64:z.base64().max(Math.ceil(20*1024*1024/3)*4)}).parse(req.body)
 const writer=await organization(req,p.org)
 await requireMaterialEditor(db,writer,p.org)
 const id=randomUUID(), path=resolve(vault,id), bytes=Buffer.from(p.base64,'base64')
 if(bytes.length>20*1024*1024) fail(413,'Максимальный размер файла — 20 МБ')
 await writeFile(path,bytes,{flag:'wx',mode:0o600})
 const checksum=createHash('sha256').update(bytes).digest('hex')
 try {await db.transaction(async tx=>{
   await requireMaterialEditor(tx,writer,p.org)
   await tx.execute(sql`INSERT INTO assets(id,org_id,name,bytes,sha256) VALUES(${id},${p.org},${p.name},${bytes.length},${checksum})`)
 })} catch(e){await unlink(path);throw e}
 return {id,state:'quarantine'}})
await app.register(serveStatic,{root:resolve('dist')})
app.addHook('onClose',async()=>{await pool.end()})
let closing=false
async function stopServer(){
  if(closing)return
  closing=true
  try{await app.close()}
  catch(error){console.error('API shutdown failed',error);process.exitCode=1}
}
process.once('SIGTERM',stopServer)
process.once('SIGINT',stopServer)
await app.listen({host:process.env.HOST||'127.0.0.1',port:Number(process.env.PORT||3000)})





























