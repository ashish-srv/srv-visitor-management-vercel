import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,env} from './helpers.js';
import {makeStore} from '../server/store.js';
import {filters,hostLabel,defaults} from '../server/domain.js';
import {filterParams,filterState,emptyFilters} from '../src/filter-state.js';
import {setupStatus} from '../server/setup.js';
import {createApi} from '../server/api.js';
import {sign} from '../server/security.js';
import ExcelJS from 'exceljs';

test('multi-select filters preserve commas and punctuation, combine selections and support legacy status links',async()=>{
 const f=await fixture();try{
  const a=await f.created({...f.input(),pocIds:[f.people[0].id]}),b=await f.created({...f.input(),pocIds:[f.people[1].id]}),c=await f.created({...f.input(),pocIds:[],other:'Sam, QA (%_)'});
  await f.db.query("UPDATE visits SET status='approved' WHERE id=$1",[a.visit.id]);await f.db.query("UPDATE visits SET status='rejected' WHERE id=$1",[b.visit.id]);
  const query=Object.fromEntries(filterParams({...emptyFilters(),statuses:['approved','rejected'],hosts:[hostLabel(f.people[0]),'Sam, QA (%_)']}));
  assert.equal((await f.store.list(query)).total,1);
  assert.equal((await f.store.list({hosts:JSON.stringify([hostLabel(f.people[1]),'Sam, QA (%_)'])})).total,2);
  assert.equal((await f.store.list({hosts:['Sam, QA (%_)']})).rows[0].id,c.visit.id);
  assert.equal((await f.store.list({hosts:["x') OR true --"]})).total,0);
  const cookie='srv_admin='+sign({purpose:'admin',exp:Date.now()+60000,csrf:'test'},env.SESSION_SECRET),app=createApi(f.store,env);
  const csv=await(await app(new Request(env.APP_URL+'/api/admin/export?'+filterParams(query,{format:'csv'}),{headers:{cookie}}))).text();assert(csv.includes(a.visit.reference));assert(!csv.includes(b.visit.reference));assert(!csv.includes(c.visit.reference));
  const excel=await app(new Request(env.APP_URL+'/api/admin/export?'+filterParams(query,{format:'xlsx'}),{headers:{cookie}})),book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await excel.arrayBuffer()));assert.equal(book.worksheets[0].rowCount,2);
  assert.equal((await f.store.list({status:'approved'})).total,1);assert.equal((await f.store.list({poc:'Operations Head'})).total,1);
  await f.store.savePerson({...f.people[0],designation:'Updated title'});
  const options=await f.store.filterOptions();assert(options.hosts.includes('Sam, QA (%_)'));assert(options.hosts.includes('Priya Shah (Operations Head)'));assert(options.hosts.includes('Priya Shah (Updated title)'));
 }finally{await f.close();}
});
test('filter validation rejects malformed or oversized selections and reset clears draft, applied filters and pagination',()=>{
 for(const input of [{statuses:'bad'},{statuses:['unknown']},{hosts:'{}'},{hosts:Array(21).fill('Host')},{from:'2026-02-30'}])assert.throws(()=>filters(input));
 const old={draft:{from:'2026-01-01',to:'2026-02-01',search:'Visitor',statuses:['pending'],hosts:['Host']},applied:{statuses:['approved']},page:4};
 const reset=filterState(old,{type:'reset'});assert.deepEqual(reset,{draft:emptyFilters(),applied:emptyFilters(),page:1});assert.notEqual(reset.draft,reset.applied);
 const next={...emptyFilters(),statuses:['approved','rejected']};assert.equal(filterState(old,{type:'apply',value:next}).page,1);assert.deepEqual(filters(Object.fromEntries(filterParams(next))).statuses,next.statuses);
});
test('draft settings save without n8n, while opening registration names the missing secret and preserves previous settings',async()=>{
 const f=await fixture();try{
  const store=makeStore(f.db,{...env,N8N_WEBHOOK_SECRET:''});
  await store.saveSettings({...defaults,enabled:false,officeName:'Draft office'});
  await assert.rejects(store.saveSettings({...defaults,enabled:true,senderEmail:'sender@example.com'}),/N8N_WEBHOOK_SECRET/);
  assert.equal((await store.settings()).officeName,'Draft office');assert(!(await store.settings()).enabled);
  const status=setupStatus({...env,N8N_WEBHOOK_SECRET:''});assert.deepEqual(status.registrationIssues.map(i=>i.variable),['N8N_WEBHOOK_SECRET']);assert(!JSON.stringify(status).includes(env.SESSION_SECRET));assert(!status.dispatchReady);
 }finally{await f.close();}
});
