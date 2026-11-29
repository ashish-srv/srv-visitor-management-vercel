import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,env} from './helpers.js';
import {makeStore} from '../server/store.js';
import {unseal} from '../server/google-storage.js';
import {recoveryUser,defaultPermissions} from '../src/permissions.js';
import {dayIST} from '../src/visit-flow.js';
import {createApi} from '../server/api.js';
import {sign,waSignature} from '../server/security.js';
import {visitInput} from '../server/domain.js';
async function setup(){
 const f=await fixture(),runtime={...env,VISIT_FLOW_READY:'true'},store=makeStore(f.db,runtime);
 await store.saveSettings({...await store.settings(),visitFlowEnabled:true,visitWhatsappReady:false});
 const input=patch=>({...f.input(),privacyConsent:true,company:'Example',designation:'Guest',visitorCategory:'regular',scheduledAt:new Date().toISOString(),...patch});
 async function book(patch={},context={}){const result=await store.createVisit(input(patch),context),v=(await f.db.query('SELECT * FROM visits WHERE reference=$1',[result.reference])).rows[0];return{v,result};}
 async function hosts(v,stage='booking'){return(await f.db.query("SELECT * FROM approvals WHERE visit_id=$1 AND stage=$2 AND 'poc'=ANY(roles)",[v.id,stage])).rows;}
 async function approve(v){const [a]=await hosts(v);return store.decide({visitId:v.id,approverId:a.id},'approve','','email/link');}
 async function code(v,purpose='entry'){return unseal((await f.db.query('SELECT code_sealed FROM visit_passes WHERE visit_id=$1 AND purpose=$2',[v.id,purpose])).rows[0].code_sealed,env.SESSION_SECRET);}
 return{...f,store,runtime,input,book,hosts,approve,code};
}
const desk={id:randomUUID(),name:'Pune Desk',email:'desk@example.com',role:'staff',offices:['Pune'],permissions:defaultPermissions('staff')};
test('advance approval issues one 15-day pass; actual arrival requires independent host approval and sends email once',async()=>{
 const f=await setup();try{
  const {v}=await f.book();assert.equal((await f.store.stats()).total_people,0);
  assert.equal((await f.store.deskList({state:'expected'},desk)).rows.length,1);
  await f.approve(v);const p=(await f.db.query("SELECT * FROM visit_passes WHERE visit_id=$1 AND purpose='entry'",[v.id])).rows[0];
  assert.equal(new Date(p.expires_at)-new Date(v.created_at),15*86400000);
  assert.equal((await f.db.query("SELECT count(*) FROM visit_passes WHERE visit_id=$1",[v.id])).rows[0].count,1);
  await f.store.verifyEntry(v.id,{code:await f.code(v)},desk);
  assert.equal((await f.store.getVisit(v.id)).entry_state,'waiting_host');
  assert.equal((await f.store.stats()).total_people,0);
  const [arrival]=await f.hosts(v,'arrival');
  const view=await f.store.actionView({visitId:v.id,approverId:arrival.id});assert(view.canRespond);assert.equal(view.stage,'arrival');assert.equal(view.visit.status,'pending');
  await f.store.decide({visitId:v.id,approverId:arrival.id},'approve','','email/link');
  assert.equal((await f.store.getVisit(v.id)).entry_state,'checked_in');assert.equal((await f.store.stats()).total_people,1);
  const emails=(await f.db.query("SELECT recipient,channel FROM jobs WHERE visit_id=$1 AND kind='flow_checked_in'",[v.id])).rows;
  assert(emails.some(j=>j.recipient==='priya@example.com'));assert(emails.some(j=>j.recipient==='fixed@example.com'));assert(emails.every(j=>j.channel==='email'));
  const duplicate=await f.store.decide({visitId:v.id,approverId:arrival.id},'approve','','email/link');assert(duplicate.already);
  assert.equal((await f.db.query("SELECT count(*) FROM jobs WHERE visit_id=$1 AND kind='flow_checked_in'",[v.id])).rows[0].count,emails.length);
  assert((await f.store.verifyEntry(v.id,{code:await f.code(v)},desk)).already);
 }finally{await f.close();}
});
test('rescheduling retains approval and original expiry; incorrect pass attempts persist and lock after five',async()=>{
 const f=await setup();try{
  const {v}=await f.book();await f.approve(v);
  const before=(await f.db.query('SELECT * FROM visit_passes WHERE visit_id=$1',[v.id])).rows[0];
  await f.store.reschedule(v.id,{scheduledAt:new Date(Date.now()+60000).toISOString(),reason:'Visitor arrived at another time'},desk);
  const after=(await f.db.query('SELECT * FROM visit_passes WHERE visit_id=$1',[v.id])).rows[0];assert.equal(before.id,after.id);assert.equal(+new Date(before.expires_at),+new Date(after.expires_at));assert.equal((await f.store.getVisit(v.id)).status,'approved');
  const actual=await f.code(v),wrong=actual==='000000'?'999999':'000000';
  for(let n=0;n<5;n++)await assert.rejects(f.store.verifyEntry(v.id,{code:wrong},desk),/Incorrect/);
  assert.equal((await f.db.query('SELECT attempts FROM visit_passes WHERE id=$1',[before.id])).rows[0].attempts,5);
  await assert.rejects(f.store.verifyEntry(v.id,{code:actual},desk),/locked/);
  await assert.rejects(f.store.verifyEntry(v.id,{code:actual},{...desk,offices:['Delhi']}),/outside/);
 }finally{await f.close();}
});
test('all selected hosts must reject the booking; no pass is issued and entry is blocked',async()=>{
 const f=await setup();try{
  const {v}=await f.book(),hosts=await f.hosts(v);
  await f.store.decide({visitId:v.id,approverId:hosts[0].id},'reject','Host is unavailable','email/link');assert.equal((await f.store.getVisit(v.id)).status,'pending');
  await f.store.decide({visitId:v.id,approverId:hosts[1].id},'reject','Host is unavailable too','email/link');
  assert.equal((await f.db.query('SELECT count(*) FROM visit_passes WHERE visit_id=$1',[v.id])).rows[0].count,0);
  await assert.rejects(f.store.verifyEntry(v.id,{code:'012345'},desk),/approve/);
 }finally{await f.close();}
});
test('VIP profile reuse needs no OTP, is pre-approved and permits selected-host or desk checkout without overwriting first exit',async()=>{
 const f=await setup();try{
  await assert.rejects(f.book({visitorCategory:'vip'},{staff:true,user:desk,actor:desk.email}),/VIP/);
  const {v}=await f.book({visitorCategory:'vip'},{staff:true,user:recoveryUser(),actor:'Master'});
  assert.equal(v.status,'approved');assert.equal((await f.db.query('SELECT count(*) FROM visit_passes WHERE visit_id=$1',[v.id])).rows[0].count,0);
  const profiles=await f.store.lookupProfiles(v.phone.slice(-6),desk);assert.equal(profiles.length,1);
  await f.store.verifyEntry(v.id,{},desk);const [host]=await f.hosts(v);
  const result=await f.store.hostExit({visitId:v.id,approverId:host.id},{});assert(result.complete);
  assert((await f.store.deskExit(v.id,{},desk)).already);
  const member=(await f.store.deskDetail(v.id,desk)).members[0];assert.equal(member.checked_out_by,host.name);
  const again=await f.book({profileId:profiles[0].id,visitorCategory:'vip'},{staff:true,user:desk,actor:desk.email});
  assert.notEqual(again.v.id,v.id);assert.equal(again.v.profile_id,v.profile_id);assert.equal(again.v.status,'approved');
 }finally{await f.close();}
});
test('no-contact service registration is desk-only; manual arrival still waits for host availability',async()=>{
 const f=await setup();try{
  const body={...f.input({visitorCategory:'service'}),phone:'',email:'',company:'',designation:'',unverifiedReason:'Visitor has no mobile'};
  assert.throws(()=>visitInput(body),/Complete/);
  const parsed=visitInput(body,{staff:true});const result=await f.store.createVisit(parsed,{staff:true,user:desk,actor:desk.email});
  const v=(await f.db.query('SELECT * FROM visits WHERE reference=$1',[result.reference])).rows[0];await f.approve(v);
  await assert.rejects(f.store.verifyEntry(v.id,{},desk),/reason/);
  await f.store.verifyEntry(v.id,{reason:'Identity confirmed at reception'},desk);assert.equal((await f.store.getVisit(v.id)).entry_state,'waiting_host');
 }finally{await f.close();}
});
test('regular checkout requests code by email only; desk verifies it and future or previous-day checkout is blocked',async()=>{
 const f=await setup();try{
  const {v}=await f.book();await f.approve(v);await f.store.verifyEntry(v.id,{code:await f.code(v)},desk);
  const [arrival]=await f.hosts(v,'arrival');await f.store.decide({visitId:v.id,approverId:arrival.id},'approve','','email/link');
  const [host]=await f.hosts(v);await f.store.hostExit({visitId:v.id,approverId:host.id},{});
  const messages=(await f.db.query("SELECT channel FROM jobs WHERE visit_id=$1 AND kind='flow_exit_requested'",[v.id])).rows;assert(messages.every(j=>j.channel==='email'));
  await assert.rejects(f.store.deskExit(v.id,{code:'bad'},desk),/Incorrect/);
  await f.store.deskExit(v.id,{code:await f.code(v,'exit')},desk);assert.equal((await f.store.getVisit(v.id)).entry_state,'checked_out');
  const jobs=(await f.db.query("SELECT channel FROM jobs WHERE visit_id=$1 AND kind='flow_checked_out'",[v.id])).rows;assert(jobs.every(j=>j.channel==='email'));
 }finally{await f.close();}
});
test('desk sessions are allowlisted, office scoped, CSRF protected and cannot read global history by default',async()=>{
 const f=await setup();try{
  const u=await f.store.saveAppUser({name:'Desk',email:'desk@srvmedia.com',role:'staff',offices:['Pune']},recoveryUser());await f.store.authorizeGoogle({email:u.email,sub:'desk-sub'});
  const token=sign({purpose:'admin',provider:'google',userId:u.id,sub:'desk-sub',hostedDomain:'srvmedia.com',csrf:'desk-csrf',exp:Date.now()+60000},env.SESSION_SECRET);
  const app=createApi(f.store,{...f.runtime,GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',GOOGLE_ALLOWED_DOMAINS:'srvmedia.com'});
  const headers={cookie:'srv_admin='+token,origin:env.APP_URL,'x-csrf-token':'desk-csrf','content-type':'application/json'};
  assert.equal((await app(new Request(env.APP_URL+'/api/admin/desk',{headers}))).status,200);
  assert.equal((await app(new Request(env.APP_URL+'/api/admin/visits',{headers}))).status,403);
  assert.equal((await app(new Request(env.APP_URL+'/api/admin/desk?office=Delhi',{headers}))).status,403);
  const {v}=await f.book();await f.approve(v);
  assert.equal((await app(new Request(env.APP_URL+'/api/admin/desk/entry',{method:'POST',headers:{cookie:headers.cookie,origin:env.APP_URL},body:JSON.stringify({visitId:v.id,code:await f.code(v)})}))).status,403);
 }finally{await f.close();}
});

test('arrival rejection preserves the prior booking decision, never admits the guest and sends only email for the arrival result',async()=>{
 const f=await setup();try{
  await f.store.saveSettings({...await f.store.settings(),visitWhatsappReady:true});
  const {v}=await f.book();await f.approve(v);await f.store.verifyEntry(v.id,{code:await f.code(v)},desk);
  const hosts=await f.hosts(v,'arrival');
  for(const a of hosts)await f.store.decide({visitId:v.id,approverId:a.id},'reject','Not available at this time','email/link');
  const current=await f.store.getVisit(v.id);assert.equal(current.status,'approved');assert.equal(current.entry_state,'rejected');assert.equal(current.entered_at,null);assert.equal((await f.store.stats()).total_people,0);
  const outcomes=(await f.db.query("SELECT channel FROM jobs WHERE visit_id=$1 AND kind='flow_entry_decision'",[v.id])).rows;
  assert(outcomes.length>0);assert(outcomes.every(j=>j.channel==='email'));
  const wa=(await f.db.query("SELECT payload FROM jobs WHERE visit_id=$1 AND channel='whatsapp' AND kind='flow_arrival_request'",[v.id])).rows;
  assert.equal(wa.filter(j=>j.payload.body.template.name==='reception_visitor_approval').length,2);assert.equal(wa.filter(j=>j.payload.body.template.name==='reception_visitor_arrival').length,1);assert.equal(wa.filter(j=>j.payload.body.template.name==='reception_visitor_welcome').length,1);
 }finally{await f.close();}
});
test('Super Admin receives only selected operational copies, with no pass code copied into the entry notification',async()=>{
 const f=await setup();try{
  await f.store.saveAppUser({email:'master@example.com',role:'super_admin',notifications:{mode:'custom',events:['checked_in']}},recoveryUser());
  const {v}=await f.book();await f.approve(v);
  assert.equal((await f.db.query("SELECT count(*) FROM jobs WHERE recipient='master@example.com'")).rows[0].count,0);
  const code=await f.code(v);await f.store.verifyEntry(v.id,{code},desk);
  const [host]=await f.hosts(v,'arrival');await f.store.decide({visitId:v.id,approverId:host.id},'approve','','email/link');
  const copies=(await f.db.query("SELECT payload FROM jobs WHERE recipient='master@example.com'")).rows;
  assert.equal(copies.length,1);assert(!copies[0].payload.html.includes(code));assert(copies[0].payload.html.includes(desk.email));
 }finally{await f.close();}
});
test('a pass expires at the original registration deadline and an earlier or later arrival must first be rescheduled',async()=>{
 const f=await setup();try{
  const tomorrow=new Date(Date.now()+86400000).toISOString(),{v}=await f.book({scheduledAt:tomorrow});await f.approve(v);
  const code=await f.code(v);
  await assert.rejects(f.store.verifyEntry(v.id,{code},desk),/scheduled arrival/);
  assert.equal((await f.db.query('SELECT verified_at FROM visit_passes WHERE visit_id=$1',[v.id])).rows[0].verified_at,null);
  await f.store.reschedule(v.id,{scheduledAt:new Date().toISOString(),reason:'Guest arrived before the planned date'},desk);
  await f.db.query("UPDATE visit_passes SET expires_at=now()-interval '1 second' WHERE visit_id=$1",[v.id]);
  await assert.rejects(f.store.verifyEntry(v.id,{code},desk),/expired/);
 }finally{await f.close();}
});
test('partial group exits issue a fresh code for remaining members and suppress obsolete queued exit codes',async()=>{
 const f=await setup();try{
  const {v}=await f.book({registrationType:'group',members:[{id:randomUUID(),name:'Companion'}]});await f.approve(v);await f.store.verifyEntry(v.id,{code:await f.code(v)},desk);
  const [arrival]=await f.hosts(v,'arrival');await f.store.decide({visitId:v.id,approverId:arrival.id},'approve','','email/link');
  const members=(await f.store.deskDetail(v.id,desk)).members,[host]=await f.hosts(v);
  await f.store.hostExit({visitId:v.id,approverId:host.id},{memberIds:[members[0].id]});
  const exitMail=(await f.db.query("SELECT payload FROM jobs WHERE visit_id=$1 AND payload->>'_stage'='exit_pass' LIMIT 1",[v.id])).rows[0];assert(exitMail.payload.html.includes('Visitors covered:</strong> '+members[0].name));
  const old=(await f.db.query("SELECT id FROM jobs WHERE visit_id=$1 AND payload->>'_stage'='exit_pass' LIMIT 1",[v.id])).rows[0],claim=randomUUID();
  await f.db.query("UPDATE jobs SET status='processing',claim_token=$1 WHERE id=$2",[claim,old.id]);
  await f.store.deskExit(v.id,{code:await f.code(v,'exit'),memberIds:[members[0].id]},desk);assert.equal((await f.store.stats()).onsite,1);
  await f.store.hostExit({visitId:v.id,approverId:host.id},{memberIds:[members[1].id]});
  assert.equal((await f.store.preflightJob(old.id,claim)).send,false);
  await f.store.deskExit(v.id,{code:await f.code(v,'exit'),memberIds:[members[1].id]},desk);assert.equal((await f.store.getVisit(v.id)).entry_state,'checked_out');
  const oldArrival=await f.store.actionView({visitId:v.id,approverId:arrival.id});assert.equal(oldArrival.visit.status,'approved');assert.equal(oldArrival.canRespond,false);
 }finally{await f.close();}
});
test('old-day entries cannot be checked out by host or desk and remain visible as Not checked out',async()=>{
 const f=await setup();try{
  const {v}=await f.book({visitorCategory:'vip'},{staff:true,user:recoveryUser(),actor:'Master'});await f.store.verifyEntry(v.id,{},desk);
  await f.db.query("UPDATE visits SET entered_at=now()-interval '1 day' WHERE id=$1",[v.id]);
  const [host]=await f.hosts(v);
  await assert.rejects(f.store.hostExit({visitId:v.id,approverId:host.id},{}),/today/);
  await assert.rejects(f.store.deskExit(v.id,{},desk),/today/);
  assert.equal((await f.store.deskList({state:'missing'},desk)).rows.length,1);
  assert.equal((await f.store.getVisit(v.id)).entry_state,'checked_in');
 }finally{await f.close();}
});

test('WhatsApp arrival buttons use their own approval stage; old booking buttons and other phones cannot admit a guest',async()=>{
 const f=await setup();try{
  const {v}=await f.book(),[booking]=await f.hosts(v);await f.approve(v);
  await f.store.verifyEntry(v.id,{code:await f.code(v)},desk);
  const app=createApi(f.store,f.runtime),[arrival]=await f.hosts(v,'arrival');
  const press=(a,from=a.phones[0])=>app(new Request(env.APP_URL+'/api/automation/whatsapp',{method:'POST',headers:{'content-type':'application/json','x-reception-secret':env.N8N_WEBHOOK_SECRET},body:JSON.stringify({from,button:{payload:'rms|approve|'+a.id+'|'+waSignature(a.id,env.SESSION_SECRET)}})}));
  assert.equal((await press(booking)).status,200);assert.equal((await f.store.getVisit(v.id)).entry_state,'waiting_host');
  assert.equal((await press(arrival,'919000000000')).status,403);assert.equal((await f.store.getVisit(v.id)).entered_at,null);
  const result=await press(arrival);assert.equal(result.status,200);assert.equal((await result.json()).status,'approved');
  assert.equal((await f.store.getVisit(v.id)).entry_state,'checked_in');
  assert.equal((await f.store.stats()).total_people,1);
  const publicView=await f.store.actionView({visitId:v.id,approverId:arrival.id});
  assert(!Object.hasOwn(publicView.visit,'settings_snapshot'));assert(!Object.hasOwn(publicView.visit,'request_hash'));
 }finally{await f.close();}
});
test('a repeated partial group checkout retains the first departure and rejects client-supplied dates',async()=>{
 const f=await setup();try{
  const {v}=await f.book({registrationType:'group',members:[{id:randomUUID(),name:'Companion'}]});await f.approve(v);await f.store.verifyEntry(v.id,{code:await f.code(v)},desk);
  const [arrival]=await f.hosts(v,'arrival');await f.store.decide({visitId:v.id,approverId:arrival.id},'approve','','email/link');
  const [member]=(await f.store.deskDetail(v.id,desk)).members,[host]=await f.hosts(v);
  await assert.rejects(f.store.hostExit({visitId:v.id,approverId:host.id},{departureAt:new Date().toISOString()}),/current time/);
  await assert.rejects(f.store.deskExit(v.id,{departureAt:new Date().toISOString()},desk),/current time/);
  await f.store.hostExit({visitId:v.id,approverId:host.id},{memberIds:[member.id]});
  await assert.rejects(f.store.deskExit(v.id,{memberIds:[]},desk),/valid members/);
  await assert.rejects(f.store.deskExit(v.id,{memberIds:['invalid']},desk),/valid members/);
  const code=await f.code(v,'exit');await f.store.deskExit(v.id,{code,memberIds:[member.id]},desk);
  const before=(await f.store.deskDetail(v.id,desk)).members.find(m=>m.id===member.id);
  assert((await f.store.deskExit(v.id,{code,memberIds:[member.id]},desk)).already);
  const after=(await f.store.deskDetail(v.id,desk)).members.find(m=>m.id===member.id);
  assert.equal(+new Date(before.checked_out_at),+new Date(after.checked_out_at));
 }finally{await f.close();}
});
