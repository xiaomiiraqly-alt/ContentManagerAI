import {readFile} from 'node:fs/promises'

// The integration fixtures initialize only tables used by the feature under test.
export async function editorialMigration(pool,tables){
  const revision=await readFile(new URL('../server/100.sql',import.meta.url),'utf8')
  for(const statement of revision.split(';').map(s=>s.trim()).filter(Boolean)){
    const table=statement.match(/^(?:ALTER|CREATE) TABLE (\w+)/)?.[1]
    if(tables.includes(table))await pool.query(statement)
  }
}
