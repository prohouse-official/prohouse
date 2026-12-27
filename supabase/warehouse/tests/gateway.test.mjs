import fs from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
const source=await fs.readFile(new URL('../../functions/warehouse/index.ts',import.meta.url),'utf8');
let handler;
let role='owner', active=true, sessionExists=true, rpcError=null;
const calls=[];
const scopedHeaders=[];
function createClient(_url,_key,options){
 if(options?.global?.headers)scopedHeaders.push(options.global.headers);
 const chain={select(){return this},eq(){return this},gt(){return this},async maybeSingle(){return {data:sessionExists?{employee_id:'fixture',employees:{id:'fixture',active,role}}:null,error:null}}};
 return {from(){return chain},async rpc(name,args){calls.push({name,args});return {data:{schema_version:1,ok:true},error:rpcError}}};
}
const js=stripTypeScriptTypes(source.replace(/^import .*createClient.*;\s*$/m,''),{mode:'strip'});
vm.runInNewContext(js,{createClient,Deno:{env:{get:k=>({SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake-server-key-for-test-only'}[k])},serve:f=>{handler=f}},Request,Response,TextEncoder,Set,Array,JSON,Date,Number,String},{filename:'warehouse-gateway.transpiled.js'});
const make=(body,headers={})=>new Request('https://fixture.invalid/functions/v1/warehouse',{method:'POST',headers:{'Content-Type':'application/json','x-session-token':'fixture-session',origin:'https://prohouse-ashen.vercel.app',...headers},body:JSON.stringify(body)});
let tests=0;
async function check(name,req,status){const res=await handler(req);assert.equal(res.status,status,name);tests++;return res;}
await check('missing session',make({action:'overview'},{'x-session-token':''}),401);
await check('foreign origin',make({action:'overview'},{origin:'https://untrusted.invalid'}),403);
sessionExists=false; await check('expired or unknown session',make({action:'overview'}),401);sessionExists=true;
active=false;await check('inactive employee',make({action:'overview'}),401);active=true;
role='employee';await check('unapproved role',make({action:'overview'}),403);
role='accountant';await check('accountant reads',make({action:'overview'}),200);
await check('accountant cannot save',make({action:'receipt_save',p_row:{}}),403);
role='chef';await check('chef saves draft',make({action:'receipt_save',p_row:{idempotency_key:'fixture'}}),200);
await check('chef cannot approve opening',make({action:'opening_approve'}),403);
await check('chef cannot reverse',make({action:'receipt_reverse'}),403);
role='owner';await check('owner posts via whitelist',make({action:'receipt_post',p_id:'fixture-id',p_revision:2,idempotency_key:'fixture-key'}),200);
assert.equal(calls.at(-1).name,'warehouse_receipt_post');assert.equal(calls.at(-1).args.p_idempotency_key,'fixture-key');tests++;
assert.equal(scopedHeaders.at(-1)['x-session-token'],'fixture-session');tests++;
await check('unknown SQL function cannot be selected',make({action:'execute_sql'}),400);
rpcError={code:'42501',message:'منع من قاعدة البيانات'};await check('database authorization remains enforced',make({action:'overview'}),403);
rpcError={code:'XX000',message:'private database failure details'};const failed=await check('unexpected details are suppressed',make({action:'overview'}),500);assert.doesNotMatch(await failed.text(),/private database/);tests++;
rpcError=null;
const report={gateway_behavior_tests:tests,typeScript_stripped_and_executed:true,real_network_calls:false,production_touched:false};
await fs.writeFile(new URL('../GATEWAY-TEST-RESULTS.json',import.meta.url),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
