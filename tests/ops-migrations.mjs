import {readFile,readdir} from 'node:fs/promises'

export async function migrateOpsDatabase(pool){
  const base=new URL('../server/',import.meta.url)
  for(const name of (await readdir(base)).filter(n=>/^\d{3}\.sql$/.test(n)).sort()){
    if(name==='002.sql')await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY,org_id text NOT NULL REFERENCES organizations,name text NOT NULL,bytes int NOT NULL,state text NOT NULL DEFAULT 'quarantine')")
    try{await pool.query(await readFile(new URL(name,base),'utf8'))}catch(error){throw new Error(name+' · '+error.message,{cause:error})}
  }
}
