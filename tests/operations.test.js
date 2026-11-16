import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fixture,env} from './helpers.js';
import {visitInput,personInput,filters} from '../server/domain.js';
import {checkoutToken} from '../server/operations.js';
import {verify,sign} from '../server/security.js';
import {createApi} from '../server/api.js';
import {upgradeSql} from '../server/migration.js';
import {dashboardFilters,filterParams} from '../src/filter-state.js';
const group=f=>({...f.input(),office:'Kolkata',company:'Example Company',designation:'Director',registrationType:'group',members:[{id:randomUUID(),name:'Guest Two'},{id:randomUUID(),name:'Guest Three'}],privacyConsent:true});
test('office selection is enforced on the server; legacy all-office hosts still work; bulk import preserves locations',async()=>{
 const f=await fixture();try{
  await f.store.savePerson({...f.people[0],offices:['Pune']});
  await assert.rejects(f.store.createVisit({...group(f),pocIds:[f.people[0].id]}),/office you are visiting/);
  const registered=await f.created({...group(f),pocIds:[f.people[1].id]});assert.equal(registered.visit.office_location,'Kolkata');
  const preview=await f.store.previewHostImport([{...f.people[0],offices:['Kolkata','Delhi']}]);await f.store.importHosts(preview.rows,preview);assert.deepEqual((await f.store.people()).find(p=>p.id===f.people[0].id).offices,['Kolkata','Delhi']);
  assert.throws(()=>personInput({name:'Wrong office',is_poc:true,offices:['Mumbai']}),/office/);
 }finally{await f.close();}
});
test('group arrivals count people, preserve companion names and company, and filter offices and departures',async()=>{
 const f=await fixture();try{
  const {visit,detail}=await f.created(group(f));assert.equal(visit.group_size,3);assert.equal(detail.members.length,3);assert.equal(detail.members.find(m=>m.is_lead).name,visit.visitor_name);
  assert.equal(visit.company,'Example Company');assert.equal(visit.verification_status,'unverified');const stats=await f.store.stats({offices:['Kolkata']});assert.equal(stats.total,1);assert.equal(stats.total_people,3);assert.equal(stats.year_people,3);assert.equal(stats.onsite,3);assert.equal((await f.store.stats({offices:['Pune']})).total_people,0);
  assert.equal((await f.store.list({offices:['Pune']},1,true)).total,0);
  const dashboardList=metric=>f.store.list(Object.fromEntries(filterParams(dashboardFilters(metric,['Kolkata'],stats.date_ist))));
  const onsite=await dashboardList('onsite');
  assert.equal(onsite.total,1);
  assert.deepEqual(onsite.rows[0].onsite_names,[visit.visitor_name,'Guest Three','Guest Two']);
  assert.equal((await dashboardList('today')).total,1);
  assert.equal((await dashboardList('year_people')).total,1);
  assert.equal((await dashboardList('total_people')).total,1);
  assert.equal((await dashboardList('pending')).total,1);
  assert.equal((await dashboardList('approved')).total,0);
  assert.equal((await dashboardList('rejected')).total,0);
  await f.db.query("UPDATE visits SET status='approved',is_final=false WHERE id=$1",[visit.id]);
  assert.equal((await dashboardList('pending')).total,1,'include provisional decisions in the awaiting-final KPI');
  assert.throws(()=>filters({offices:['Elsewhere']}));assert.throws(()=>visitInput({...f.input(),registrationType:'group',members:[]}));
 }finally{await f.close();}
});
test('host and reception checkout race preserves each first departure, displays its actor and records a single event per confirmed change',async()=>{
 const f=await fixture();try{
  const {visit,detail}=await f.created(group(f)),[a,b]=detail.approvals.filter(a=>a.roles.includes('poc')),lead=detail.members.find(m=>m.is_lead),others=detail.members.filter(m=>!m.is_lead);
  const av=await f.store.checkoutView({visitId:visit.id,approverId:a.id});assert.equal(av.complete,false);assert(av.members.every(m=>!m.checked_out_at));
  const first=await f.store.checkout({visitId:visit.id,approverId:a.id},{memberIds:[lead.id]});assert.equal(first.complete,false);assert.equal(first.members.find(m=>m.id===lead.id).checked_out_by,a.name);
  const remaining=(await f.store.list({attendance:['onsite']})).rows[0];
  assert.equal(remaining.onsite_count,2);
  assert.deepEqual(remaining.onsite_names,['Guest Three','Guest Two']);
  const repeated=await f.store.checkout({visitId:visit.id,approverId:b.id},{memberIds:[lead.id]});assert(repeated.already);assert.equal(repeated.members.find(m=>m.id===lead.id).checked_out_by,a.name);
  const [host,reception]=await Promise.all([f.store.checkout({visitId:visit.id,approverId:b.id},{memberIds:others.map(m=>m.id)}),f.store.checkout({visitId:visit.id},{memberIds:others.map(m=>m.id)},'Reception Operator')]);
  assert(host.complete&&reception.complete);const d=await f.store.detail(visit.id);assert.equal(d.audit.filter(a=>a.action==='visitors_checked_out').length,2);assert.equal(d.members.find(m=>m.id===lead.id).checked_out_by,a.name);
  assert.equal((await f.store.stats()).onsite,0);assert.equal((await f.store.list({attendance:['out']},1,true)).total,1);assert.equal((await f.store.list({attendance:['onsite']},1,true)).total,0);
  const emails=(await f.db.query("SELECT payload FROM jobs WHERE kind='checkout'")).rows;assert(emails.some(j=>j.payload.html.includes(a.name)));assert(!emails.some(j=>j.payload.body));
 }finally{await f.close();}
});
test('checkout links are scoped to selected hosts; GET/view do not mutate; invalid dates or foreign members fail',async()=>{
 const f=await fixture();try{
  const {visit,detail}=await f.created(),host=detail.approvals.find(a=>a.roles.includes('poc')),fixed=detail.approvals.find(a=>!a.roles.includes('poc')),member=detail.members[0];
  await assert.rejects(f.store.checkoutView({visitId:visit.id,approverId:fixed.id}),/selected host/);
  await assert.rejects(f.store.checkout({visitId:visit.id,approverId:host.id},{memberIds:[randomUUID()]}),/this visit/);
  for(const date of ['2000-01-01T00:00:00Z','2099-01-01T00:00:00Z','invalid'])await assert.rejects(f.store.checkout({visitId:visit.id,approverId:host.id},{memberIds:[member.id],departureAt:date}),/Departure/);
  const token=checkoutToken(host,visit,env);assert.throws(()=>verify(token,env.SESSION_SECRET,'approval'));const app=createApi(f.store,env);
  const view=await app(new Request(env.APP_URL+'/api/checkout/view',{method:'POST',body:JSON.stringify({token})}));assert.equal(view.status,200);assert.equal((await f.store.detail(visit.id)).members[0].checked_out_at,null);
  assert.equal((await app(new Request(env.APP_URL+'/api/checkout/confirm',{method:'GET'}))).status,404);
  assert.equal((await app(new Request(env.APP_URL+'/api/checkout/confirm',{method:'POST',body:JSON.stringify({token,memberIds:[member.id]})}))).status,403);
 }finally{await f.close();}
});
test('required selfies are tied to each registration/member/name and foreign Drive IDs cannot be attached',async()=>{
 const f=await fixture();try{
  await f.store.saveSettings({...await f.store.settings(),selfiesRequired:true});const input=group(f);
  await assert.rejects(f.store.createVisit(input),/every visitor/);assert.equal((await f.store.list({},1,true)).total,0);
  input.photoIds=[];for(const member of [{id:input.requestKey,name:input.name},...input.members]){const id=randomUUID();input.photoIds.push(id);await f.db.query('INSERT INTO visitor_uploads(id,request_key,member_id,visitor_name,file_id,file_name) VALUES($1,$2,$3,$4,$5,$6)',[id,input.requestKey,member.id,member.name,'private_drive_'+id,member.name+'.webp']);}
  await assert.rejects(f.store.createVisit({...input,photoIds:[...input.photoIds,randomUUID()]}),/photo is unavailable/);
  const {visit,detail}=await f.created(input);assert(detail.members.every(m=>m.has_photo));assert.equal((await f.store.visitorPhoto(detail.members[0].id)).photo_name,input.name+'.webp');assert.equal((await f.db.query('SELECT count(*) FROM visitor_uploads WHERE visit_id=$1',[visit.id])).rows[0].count,3);
 }finally{await f.close();}
});
test('the additive migration backfills legacy people once without changing decisions or erasing history',async()=>{
 const f=await fixture();try{const {visit}=await f.created(group(f));await f.pg.exec(upgradeSql);await f.pg.exec(upgradeSql);assert.equal((await f.store.detail(visit.id)).members.length,3);assert.equal((await f.store.list({},1,true)).total,1);
  const runtime=readFileSync(new URL('../server/migration.js',import.meta.url),'utf8');assert(runtime.includes('pg_advisory_xact_lock'));
 }finally{await f.close();}
});
