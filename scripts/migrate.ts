import { database, dataDirectory, schemaVersion, stats } from '../server/db'

await database()
if (process.argv.includes('--stats')) {
  const value = await stats()
  console.log(JSON.stringify({ database: dataDirectory(), ...value }, null, 2))
} else {
  console.log(`Datenbank ${dataDirectory()} ist auf Schema ${await schemaVersion()}.`)
}
