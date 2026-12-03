import {readFile} from 'node:fs/promises'

// The integration fixtures initialize only tables used by the feature under test.
export async function editorialMigration(pool,tables){
  const revision=(await Promise.all(['100','113','123','143','147','148'].map(n=>readFile(new URL('../server/'+n+'.sql',import.meta.url),'utf8')))).join('\n')
  for(const statement of revision.split(';').map(s=>s.trim()).filter(Boolean)){
    const table=statement.match(/^(?:ALTER|CREATE) TABLE (\w+)/)?.[1]
    if(tables.includes(table))await pool.query(statement)
  }
}
