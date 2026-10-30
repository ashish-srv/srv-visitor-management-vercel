import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,env} from './helpers.js';
import {createApi} from '../server/api.js';
import {sign,verify} from '../server/security.js';
import {actionToken} from '../server/messages.js';

const csrf='test-cleanup-csrf';
const cookie='srv_admin='+sign({purpose:'admin',csrf,exp:Date.now()+600000},env.SESSION_SECRET);
const headers={cookie,origin:env.APP_URL,'x-csrf-token':csrf,'content-type':'application/json'};
const post=(app,path,body)=>app(new Request(env.APP_URL+path,{method:'POST',headers,body:JSON.stringify(body)}));
async function at(f,timestamp,decision){
 const item=await f.created({...f.input(),pocIds:[f.people[0].id]});
 if(decision){const host=item.detail.approvals.find(a=>a.roles.includes('poc'));await f.store.decide({visitId:item.visit.id,approverId:host.id},decision,decision==='reject'?'Cannot meet today':'','email/link');}
 await f.db.query('UPDATE visits SET created_at=$1 WHERE id=$2',[timestamp,item.visit.id]);
 return item;
}

test('date-range API preview counts every status and confirmed deletion removes exactly the full IST days',async()=>{
 const f=await fixture();try{
  const before=await at(f,'2026-10-28T18:29:59.999Z');
  const pending=await at(f,'2026-10-28T18:30:00.000Z');
  const approved=await at(f,'2026-10-29T06:00:00.000Z','approve');
  const rejected=await at(f,'2026-10-29T18:29:59.999Z','reject');
  const after=await at(f,'2026-10-29T18:30:00.000Z');
  const app=createApi(f.store,env),range={from:'2026-10-29',to:'2026-10-29'};
  let response=await post(app,'/api/admin/cleanup/preview',range);
  assert.equal(response.status,200,await response.clone().text());
  const preview=await response.json();assert.equal(preview.count,3);assert.deepEqual(preview.counts,{pending:1,approved:1,rejected:1});assert(preview.token);assert.equal(preview.rows.length,3);assert(!('rows' in verify(preview.token,env.SESSION_SECRET,'cleanup')),'Visitor rows must not be embedded in the confirmation token');
  const body={token:preview.token,selectedIds:preview.rows.map(row=>row.id),password:env.ADMIN_PASSWORD,confirmation:'DELETE'};
  response=await post(app,'/api/admin/cleanup',{...body,password:'incorrect-password'});assert.equal(response.status,403);
  response=await post(app,'/api/admin/cleanup',{...body,confirmation:'delete'});assert.equal(response.status,403);
  assert.equal((await f.store.list({},1,true)).total,5);
  const host=pending.detail.approvals.find(a=>a.roles.includes('poc')),token=actionToken(host,pending.visit,env);
  response=await post(app,'/api/admin/cleanup',body);assert.equal(response.status,200,await response.clone().text());assert.equal((await response.json()).deleted,3);
  const remaining=await f.store.list({},1,true);assert.equal(remaining.total,2);assert.deepEqual(new Set(remaining.rows.map(v=>v.id)),new Set([before.visit.id,after.visit.id]));
  const ids=[pending.visit.id,approved.visit.id,rejected.visit.id];
  for(const table of ['approvals','jobs','audit'])assert.equal(Number((await f.db.query(`SELECT count(*) FROM ${table} WHERE visit_id=ANY($1::uuid[])`,[ids])).rows[0].count),0,table);
  const audit=(await f.db.query("SELECT detail FROM audit WHERE action='history_deleted'")).rows;assert.equal(audit.length,1);assert.deepEqual(audit[0].detail,{count:3,counts:{pending:1,approved:1,rejected:1},from:range.from,to:range.to});
  assert.equal((await post(app,'/api/action/view',{token})).status,410);
  assert(!(await f.store.finishJob(pending.detail.jobs[0].id,randomUUID(),'sent','late-provider')).recorded);
  assert((await f.store.claimJobs()).every(j=>[before.visit.id,after.visit.id].includes(j.visit_id)),'Deleted visits cannot queue further notifications');
 }finally{await f.close();}
});

test('preview validates dates, reports empty ranges, and confirmation rejects changed matches or a tampered token',async()=>{
 const f=await fixture();try{
  const app=createApi(f.store,env);
  for(const range of [{},{from:'2026-10-29'},{from:'29-10-2026',to:'2026-10-30'},{from:'2026-10-30',to:'2026-10-28'}])assert.equal((await post(app,'/api/admin/cleanup/preview',range)).status,400);
  const range={from:'2000-01-01',to:'2099-12-31'};
  const empty=await(await post(app,'/api/admin/cleanup/preview',range)).json();assert.equal(empty.count,0);assert.deepEqual(empty.counts,{pending:0,approved:0,rejected:0});
  const created=await f.created();
  let response=await post(app,'/api/admin/cleanup',{token:empty.token,selectedIds:[created.visit.id],password:env.ADMIN_PASSWORD,confirmation:'DELETE'});assert.equal(response.status,409);assert((await response.json()).error.includes('Preview'));
  const fresh=await(await post(app,'/api/admin/cleanup/preview',range)).json();assert.equal(fresh.count,1);assert.equal(fresh.counts.pending,1);
  response=await post(app,'/api/admin/cleanup',{token:'tampered.'+fresh.token,selectedIds:[created.visit.id],password:env.ADMIN_PASSWORD,confirmation:'DELETE'});assert.equal(response.status,409);assert((await response.json()).error.includes('Preview matching visits again'));
  const expired=sign({purpose:'cleanup',...await f.store.previewCleanup(range),exp:Date.now()-1000},env.SESSION_SECRET);
  response=await post(app,'/api/admin/cleanup',{token:expired,selectedIds:[created.visit.id],password:env.ADMIN_PASSWORD,confirmation:'DELETE'});assert.equal(response.status,409);
  assert.equal((await app(new Request(env.APP_URL+'/api/session',{headers}))).status,200,'An expired deletion preview must not invalidate the staff session');
  assert.equal((await f.store.list({},1,true)).total,1);
 }finally{await f.close();}
});

test('active notification sends pause deletion; expired worker claims cannot block pending-request cleanup forever',async()=>{
 const f=await fixture();try{
  const {visit}=await f.created(),preview=await f.store.previewCleanup({from:'2000-01-01',to:'2099-12-31'});
  const jobs=await f.store.claimJobs();assert(jobs.length);assert((await f.store.preflightJob(jobs[0].id,jobs[0].claim_token)).send);
  await assert.rejects(f.store.cleanup(preview,preview.rows.map(row=>row.id)),/currently sending/);
  assert.equal((await f.store.detail(visit.id)).visit.status,'pending');
  await f.db.query("UPDATE jobs SET claimed_at=now()-interval '11 minutes' WHERE visit_id=$1",[visit.id]);
  assert.equal((await f.store.cleanup(preview,preview.rows.map(row=>row.id))).deleted,1);
  for(const job of jobs){assert.equal((await f.store.preflightJob(job.id,job.claim_token)).send,false);assert.equal((await f.store.finishJob(job.id,job.claim_token,'sent','late-provider')).recorded,false);}
  assert.equal((await f.store.stats()).total,0);assert.equal((await f.store.claimJobs()).length,0);
 }finally{await f.close();}
});


test('selected deletion preserves deselected visits even when their notifications are sending and rejects out-of-preview IDs',async()=>{
 const f=await fixture();try{
  const selected=await at(f,'2026-10-29T06:00:00Z');
  const deselected=await at(f,'2026-10-29T07:00:00Z');
  const approved=await at(f,'2026-10-29T08:00:00Z','approve');
  const outside=await at(f,'2026-10-30T08:00:00Z');
  await f.db.query("UPDATE jobs SET status='processing',claimed_at=now(),claim_token=$1 WHERE visit_id=$2",[randomUUID(),deselected.visit.id]);
  const app=createApi(f.store,env),range={from:'2026-10-29',to:'2026-10-29'};
  const preview=await(await post(app,'/api/admin/cleanup/preview',range)).json();assert.equal(preview.count,3);
  const body={token:preview.token,password:env.ADMIN_PASSWORD,confirmation:'DELETE'};
  for(const selectedIds of [undefined,[],'all',['not-a-uuid'],[outside.visit.id]]){
   const response=await post(app,'/api/admin/cleanup',{...body,selectedIds});assert.equal(response.status,400,await response.clone().text());
  }
  const response=await post(app,'/api/admin/cleanup',{...body,selectedIds:[selected.visit.id,selected.visit.id]});assert.equal(response.status,200,await response.clone().text());assert.equal((await response.json()).deleted,1);
  assert.deepEqual(new Set((await f.store.list({},1,true)).rows.map(v=>v.id)),new Set([deselected.visit.id,approved.visit.id,outside.visit.id]));
  assert.equal((await f.store.detail(deselected.visit.id)).visit.status,'pending');
  assert((await f.db.query("SELECT id FROM jobs WHERE visit_id=$1 AND status='processing'",[deselected.visit.id])).rows.length);
  const audit=(await f.db.query("SELECT detail FROM audit WHERE action='history_deleted'")).rows[0].detail;assert.equal(audit.count,1);assert.deepEqual(audit.counts,{pending:1,approved:0,rejected:0});
 }finally{await f.close();}
});

test('the largest supported selection uses a compact preview token and fits the cleanup request limit',async()=>{
 const rows=Array.from({length:5000},(_,i)=>({id:randomUUID(),reference:'VIS-'+i,visitor_name:'Example visitor '+i,created_at:'2026-10-29T06:00:00Z',status:'pending'}));
 let received;
 const app=createApi({previewCleanup:async()=>({count:rows.length,rows,counts:{pending:rows.length,approved:0,rejected:0},hash:'a'.repeat(64),filters:{from:'2026-10-29',to:'2026-10-29'}}),rateLimit:async()=>{},cleanup:async(preview,selectedIds)=>{received=selectedIds;assert.equal(preview.count,5000);return{deleted:selectedIds.length};}},env);
 const response=await post(app,'/api/admin/cleanup/preview',{from:'2026-10-29',to:'2026-10-29'});assert.equal(response.status,200);
 const preview=await response.json();assert.equal(preview.rows.length,5000);assert(preview.token.length<2000);assert(!('rows' in verify(preview.token,env.SESSION_SECRET,'cleanup')));
 const body={token:preview.token,selectedIds:rows.map(row=>row.id),password:env.ADMIN_PASSWORD,confirmation:'DELETE'};assert(Buffer.byteLength(JSON.stringify(body))>100000);
 const removed=await post(app,'/api/admin/cleanup',body);assert.equal(removed.status,200,await removed.clone().text());assert.equal((await removed.json()).deleted,5000);assert.deepEqual(received,body.selectedIds);
});
