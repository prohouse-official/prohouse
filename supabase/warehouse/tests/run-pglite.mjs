import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
const db=new PGlite();
try {
const version=await db.query('select version() version');
await db.exec(await fs.readFile(path.join(root,'tests/bootstrap_local.sql'),'utf8'));
await db.exec(await fs.readFile(path.join(root,'../sql/warehouse_receiving.sql'),'utf8'));
const optionalSeedPath=process.env.WAREHOUSE_CATALOG_SEED;
if(optionalSeedPath){
 const catalogSql=await fs.readFile(optionalSeedPath,'utf8');
 await db.exec(catalogSql);
 await db.exec(catalogSql);
}
const catalog=await db.query("select (select count(*)::int from warehouse_private.stock_items) items,(select count(*)::int from warehouse_private.stock_items where opening_countable) eligible,(select count(*)::int from warehouse_private.ledger) movements,(select count(*)::int from warehouse_private.openings) openings");
if(catalog.rows[0].movements!==0 || catalog.rows[0].openings!==0 || (!optionalSeedPath&&catalog.rows[0].items!==0))throw new Error('Catalog metadata load created physical stock or an opening');
const integrationSql=await fs.readFile(path.join(root,'tests/integration.sql'),'utf8');
const results=await db.exec(integrationSql.replace(/ROLLBACK;\s*$/,''));
const passed=results.flatMap(r=>r.rows||[]).filter(r=>r.passed===true);
await db.exec('SET LOCAL ROLE service_role');
await db.query("select set_config('request.headers',$1,true)",[JSON.stringify({'x-session-token':'_wh_fixture_owner'})]);
const serviceResult=await db.query("select public.warehouse_overview('_wh_test_location','2027-01-02') as overview");
if(serviceResult.rows[0].overview?.permissions?.can_write!==true)throw new Error('Valid server-role session did not read the overview');
await db.exec('RESET ROLE');
let denied=false;
await db.exec('SAVEPOINT anon_denial_check; SET LOCAL ROLE anon');
try { await db.query("select public.warehouse_overview('main_warehouse',NULL)"); } catch(e) { denied=e.code==='42501'; }
await db.exec('ROLLBACK TO SAVEPOINT anon_denial_check; RESET ROLE; ROLLBACK');
if(!denied)throw new Error('Real anon transport unexpectedly executed warehouse RPC');
const fixtures=await db.query("select count(*)::int count from public.employees where id like '_wh_test_%'");
if(fixtures.rows[0].count!==0)throw new Error('Fixture rollback failed');
const report={engine:'PGlite 0.6.4 / actual PostgreSQL WASM',postgres_version:version.rows[0].version,production_touched:false,sql_assertions:passed.length,assertions:passed,catalog_seed_loaded:!!optionalSeedPath,catalog_seed:catalog.rows[0],catalog_second_run_idempotent:!!optionalSeedPath,real_service_role_session_read_verified:true,real_anon_execute_denied:denied,fixture_rollback_verified:true,multi_connection_race_tested:false,notes:['PGlite is single connection. Concurrency correctness uses invoice row locks, transaction advisory locks, unique delivery keys, immutable movements and revision checks; a genuine parallel-client race is not exercised here.']};
await fs.writeFile(path.join(root,optionalSeedPath?'TEST-RESULTS-catalog-private.json':'TEST-RESULTS.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
await db.close();
} catch(e) {
 console.error(JSON.stringify({message:e.message,code:e.code,detail:e.detail,where:e.where,position:e.position},null,2));
 await db.close();
 process.exitCode=1;
}
