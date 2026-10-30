import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { makeStore } from '../server/store.js';
import { createApi } from '../server/api.js';
import { defaults, visitInput, personInput, nextStatus, approverGroups, sheetText, decisionState } from '../server/domain.js';
import { passwordHash, passwordMatches, sign, verify, waSignature } from '../server/security.js';

const env={APP_URL:'https://reception.example',SESSION_SECRET:'test-session-secret-32-characters-minimum',N8N_WEBHOOK_SECRET:'test-workflow-secret-32-characters-minimum',ADMIN_PASSWORD:'fictional-testing-password-only',DATABASE_URL:'test-only'};
async function fixture(){
 const pg=new PGlite(); await pg.exec(readFileSync(new URL('../db/001-schema.sql',import.meta.url),'utf8'));
 const db={query:(s,p)=>pg.query(s,p),transaction:fn=>pg.transaction(tx=>fn(tx))};
 const store=makeStore(db,env);
 const people=[personInput({name:'Priya Shah',department:'Operations',email:'priya@example.com',phone:'919111111111',is_poc:true}),personInput({name:'Amit Mehta',email:'amit@example.com',phone:'919222222222',is_poc:true}),personInput({name:'Fixed approver',email:'fixed@example.com',phone:'919333333333',is_fixed:true})];
 for(const p of people)await store.savePerson(p);
 await store.saveSettings({...defaults,enabled:true,emailEnabled:true,whatsappEnabled:true,welcomeEnabled:true,senderEmail:'communications@example.com',replyToEmail:'replies@example.com',phoneNumberId:'123456789',wifiName:'Guest only',wifiPassword:'fictional-guest-password',companyLinks:[{label:'Video',url:'https://example.com/video'}]});
 const input=()=>visitInput({name:'Visitor Example',email:'visitor@example.com',phone:'919876543210',purpose:'Scheduled project meeting',pocIds:people.slice(0,2).map(p=>p.id),other:'',requestKey:randomUUID(),whatsappConsent:true});
 async function created(i=input()){const result=await store.createVisit(i);const visit=(await store.list({},1,true)).rows.find(v=>v.reference===result.reference);return{visit,detail:await store.detail(visit.id)};}
 return{pg,db,store,people,input,created,close:()=>pg.close()};
}
test('POC contacts are optional; fixed contacts are required; empty approver lists never auto-reject',()=>{
 const p=personInput({name:'Name only',is_poc:true});assert.equal(p.email,'');assert.equal(p.phone,'');
 assert.throws(()=>personInput({name:'Fixed',is_fixed:true}),/needs an email/);
 assert.equal(nextStatus([]),'pending');assert.equal(nextStatus([{decision:'reject'},{decision:'pending'}]),'pending');assert.equal(nextStatus([{decision:'approve'},{decision:'reject'}]),'approved');
});
test('recipient grouping deduplicates shared contacts transitively without merging equal names',()=>{
 const a={id:'1',name:'Person',email:'a@example.com',phone:'+919111111111'},b={id:'2',name:'Person',email:'b@example.com',phone:'+919222222222'},c={id:'3',name:'Bridge',email:a.email,phone:b.phone};
 assert.equal(approverGroups([a,b],[]).length,2);const g=approverGroups([a,b],[c]);assert.equal(g.length,1);assert.equal(g[0].emails.length,2);assert.deepEqual(g[0].roles,['poc','fixed']);
});
test('action signatures reject tampering, wrong purposes and expiry; password hashes reject wrong passwords',()=>{
 const token=sign({purpose:'approval',exp:Date.now()+10000},env.SESSION_SECRET);assert.equal(verify(token,env.SESSION_SECRET,'approval').purpose,'approval');
 assert.throws(()=>verify(token+'x',env.SESSION_SECRET,'approval'));assert.throws(()=>verify(token,env.SESSION_SECRET,'admin'));assert.throws(()=>verify(sign({purpose:'approval',exp:1},env.SESSION_SECRET),env.SESSION_SECRET,'approval'));
 const h=passwordHash('fictional test password');assert(passwordMatches('fictional test password',h));assert(!passwordMatches('wrong',h));
});
test('check-in snapshots selected and fixed approvers, queues welcome, and repeated submissions create no duplicates',async()=>{
 const f=await fixture();try{const input=f.input(),a=await f.store.createVisit(input),b=await f.store.createVisit(input);assert.equal(a.reference,b.reference);assert(b.repeated);
 const visits=await f.store.list({},1,true);assert.equal(visits.total,1);const d=await f.store.detail(visits.rows[0].id);assert.equal(d.approvals.length,3);assert(d.approvals.some(a=>a.roles.includes('fixed')));assert.equal(d.jobs.filter(j=>j.kind==='arrival').length,6);assert.equal(d.jobs.filter(j=>j.kind==='welcome').length,2);assert.equal(d.audit.filter(a=>a.action==='visitor_checked_in').length,1);
 await assert.rejects(f.store.createVisit({...input,purpose:'Changed body'}),/already used/);
 }finally{await f.close();}
});
test('a final approval is immutable, identifies its actor, and queues each outcome once',async()=>{
 const f=await fixture();try{const{visit,detail}=await f.created(),[a,b]=detail.approvals;
 assert.equal((await f.store.decide({visitId:visit.id,approverId:a.id},'approve','','email/link')).status,'approved');
 const later=await f.store.decide({visitId:visit.id,approverId:b.id},'reject','Unavailable at this time','email/link');assert(later.already);assert.equal(later.finalizedBy,a.name);
 const d=await f.store.detail(visit.id);assert.equal(d.audit.filter(a=>a.action==='visit_approved').length,1);assert.equal(d.jobs.filter(j=>j.kind==='outcome').length,4);assert(!d.jobs.some(j=>j.kind==='outcome'&&j.recipient===a.emails[0]));
 }finally{await f.close();}
});

test('arrival controls go only to selected hosts; fixed-only recipients get informational email and WhatsApp',async()=>{
 const f=await fixture();try{
 const {visit}=await f.created(),jobs=(await f.db.query("SELECT channel,recipient,payload FROM jobs WHERE visit_id=$1 AND kind='arrival'",[visit.id])).rows;
 for(const person of f.people){
  const mail=jobs.find(j=>j.channel==='email'&&j.recipient===person.email),wa=jobs.find(j=>j.channel==='whatsapp'&&j.recipient===person.phone),host=person.is_poc;
  assert(mail&&wa);assert.equal(mail.payload._approvalRequest,host);assert.equal(wa.payload._approvalRequest,host);
  assert.equal(mail.payload.html.includes('/respond#'),host);assert.equal(mail.payload.html.includes('Approve request'),host);
  assert.equal(wa.payload.body.template.name,host?defaults.requestTemplate:defaults.arrivalTemplate);
  assert.equal(wa.payload.body.template.components.filter(c=>c.type==='button').length,host?2:0);
  assert.equal(wa.payload.body.template.components[0].parameters.length,6);
 }
 }finally{await f.close();}
});

test('a selected host who is also fixed gets one arrival request per channel and one later outcome per channel',async()=>{
 const f=await fixture();try{
 await f.store.savePerson({...f.people[0],is_fixed:true});
 const {visit,detail}=await f.created({...f.input(),pocIds:[f.people[0].id]}),host=detail.approvals.find(a=>a.roles.includes('poc'));
 assert.deepEqual(host.roles,['poc','fixed']);
 const arrival=(await f.db.query("SELECT channel,recipient,payload FROM jobs WHERE visit_id=$1 AND kind='arrival'",[visit.id])).rows;
 for(const [channel,recipient] of [['email',f.people[0].email],['whatsapp',f.people[0].phone]]){
  const matching=arrival.filter(j=>j.channel===channel&&j.recipient===recipient);assert.equal(matching.length,1);assert(matching[0].payload._approvalRequest);
 }
 await f.store.decide({visitId:visit.id,approverId:host.id},'approve','','email/link');
 const final=await f.store.detail(visit.id);
 for(const [channel,recipient] of [['email',f.people[0].email],['whatsapp',f.people[0].phone]])assert.equal(final.jobs.filter(j=>j.kind==='outcome'&&j.channel===channel&&j.recipient===recipient).length,1);
 }finally{await f.close();}
});
test('all selected hosts must reject; fixed recipients do not hold up the final host rejection',async()=>{
 const f=await fixture();try{const{visit,detail}=await f.created(),hosts=detail.approvals.filter(a=>a.roles.includes('poc'));for(let i=0;i<hosts.length;i++){const a=hosts[i],r=await f.store.decide({visitId:visit.id,approverId:a.id},'reject','Please reschedule this meeting','email/link');assert.equal(r.status,i===hosts.length-1?'rejected':'pending');}const d=await f.store.detail(visit.id);assert.equal(d.approvals.filter(a=>a.reason).length,2);assert(d.visit.is_final);assert.equal(d.approvals.find(a=>a.roles.includes('fixed')).decision,'pending');
 }finally{await f.close();}
});
test('host priority also applies when one recipient has both host and fixed roles',()=>{
 const result=decisionState([{roles:['poc','fixed'],decision:'reject'},{roles:['fixed'],decision:'approve'}]);assert.equal(result.status,'rejected');assert(result.isFinal);assert.equal(result.source,'host');
 const pending=decisionState([{roles:['poc'],decision:'pending'},{roles:['fixed'],decision:'approve'}]);assert.equal(pending.status,'pending');assert(!pending.isFinal);assert.equal(decisionState([{roles:['fixed'],decision:'reject'}]).status,'pending');
});
test('a fixed rejection attempt is blocked; host approval sends the final update only to fixed recipients and visitor',async()=>{
 const f=await fixture();try{
 const{visit,detail}=await f.created(),fixed=detail.approvals.find(a=>a.roles.includes('fixed')),host=detail.approvals.find(a=>a.roles.includes('poc'));
 const before=await f.store.decide({visitId:visit.id,approverId:fixed.id},'reject','Please reschedule this visit','email/link');assert.equal(before.status,'pending');assert(before.already);assert(!before.isFinal);
 const view=await f.store.actionView({visitId:visit.id,approverId:host.id});assert(view.canRespond);assert.equal(view.visit.decision_source,'none');
 const after=await f.store.decide({visitId:visit.id,approverId:host.id},'approve','','email/link');assert.equal(after.status,'approved');assert(after.isFinal);assert.equal(after.source,'host');
 const d=await f.store.detail(visit.id);assert(d.audit.some(a=>a.action==='decision_change_blocked'&&a.actor===fixed.name));assert(d.audit.some(a=>a.action==='visit_approved'&&a.actor===host.name));
 assert.equal(d.jobs.filter(j=>j.kind==='outcome'&&j.status==='pending').length,4);
 const payloads=(await f.db.query("SELECT payload FROM jobs WHERE visit_id=$1 AND kind='outcome' AND status='pending'",[visit.id])).rows;
 const email=payloads.find(r=>r.payload.subject)?.payload;assert(email.subject.includes('approved'));assert(email.html.includes(host.name));
 const wa=payloads.find(r=>r.payload.body)?.payload.body;assert.equal(wa.template.components[0].parameters.length,4);assert.equal(wa.template.components[0].parameters[3].text,host.name);
 }finally{await f.close();}
});
test('a fixed approval attempt cannot decide a visit; all selected hosts must reject with the correct final actor',async()=>{
 const f=await fixture();try{
 const{visit,detail}=await f.created(),fixed=detail.approvals.find(a=>a.roles.includes('fixed')),hosts=detail.approvals.filter(a=>a.roles.includes('poc'));
 const blocked=await f.store.decide({visitId:visit.id,approverId:fixed.id},'approve','','email/link');assert(blocked.already);assert.equal(blocked.status,'pending');
 const partial=await f.store.decide({visitId:visit.id,approverId:hosts[0].id},'reject','Not available for this meeting','email/link');assert.equal(partial.status,'pending');assert(!partial.isFinal);assert.equal(partial.finalizedBy,hosts[0].name);
 const final=await f.store.decide({visitId:visit.id,approverId:hosts[1].id},'reject','Please reschedule this meeting','email/link');assert.equal(final.status,'rejected');assert(final.isFinal);assert.equal(final.finalizedBy,hosts[1].name);
 const d=await f.store.detail(visit.id);assert(d.audit.some(a=>a.action==='visit_rejected'));assert.equal(d.approvals.find(a=>a.id===fixed.id).decision,'pending');
 }finally{await f.close();}
});
test('fixed recipients cannot respond after any host responds, even while other hosts are still pending',async()=>{
 const f=await fixture();try{
 const{visit,detail}=await f.created(),fixed=detail.approvals.find(a=>a.roles.includes('fixed')),hosts=detail.approvals.filter(a=>a.roles.includes('poc'));
 await f.store.decide({visitId:visit.id,approverId:hosts[0].id},'reject','Not available today','email/link');
 const view=await f.store.actionView({visitId:visit.id,approverId:fixed.id});assert(!view.canRespond);assert(view.blockedReason.includes('Only the person'));
 const blocked=await f.store.decide({visitId:visit.id,approverId:fixed.id},'approve','','email/link');assert(blocked.already);assert.equal(blocked.status,'pending');
 const d=await f.store.detail(visit.id);assert.equal(d.approvals.find(a=>a.id===fixed.id).decision,'pending');assert(d.audit.some(a=>a.action==='decision_change_blocked'));
 const result=await f.store.decide({visitId:visit.id,approverId:hosts[1].id},'approve','','email/link');assert.equal(result.status,'approved');assert(result.isFinal);
 }finally{await f.close();}
});
test('fixed recipients never gain fallback approval rights; unlisted-only requests remain pending',async()=>{
 const f=await fixture();try{
 const{visit,detail}=await f.created(),fixed=detail.approvals.find(a=>a.roles.includes('fixed'));await f.store.decide({visitId:visit.id,approverId:fixed.id},'approve','','email/link');
 assert.equal((await f.store.previewCleanup({from:'2000-01-01',to:'2099-12-31'})).count,1);
 const other=await f.created({...f.input(),pocIds:[],other:'Unlisted person'}),watcher=other.detail.approvals[0];const result=await f.store.decide({visitId:other.visit.id,approverId:watcher.id},'approve','','email/link');assert(!result.isFinal);assert.equal(result.status,'pending');assert(result.already);
 }finally{await f.close();}
});
test('a final host decision suppresses obsolete host action requests while preserving fixed informational arrival alerts',async()=>{
 const f=await fixture();try{
 const{visit,detail}=await f.created(),fixed=detail.approvals.find(a=>a.roles.includes('fixed')),hosts=detail.approvals.filter(a=>a.roles.includes('poc'));
 const jobs=await f.store.claimJobs(),claimed=jobs.find(j=>j.kind==='arrival'&&j.payload._approvalRequest),info=jobs.find(j=>j.kind==='arrival'&&j.payload._approvalRequest===false);assert(claimed&&info);assert((await f.store.preflightJob(claimed.id,claimed.claim_token)).send);
 await f.store.decide({visitId:visit.id,approverId:hosts[0].id},'approve','','email/link');assert(!(await f.store.preflightJob(claimed.id,claimed.claim_token)).send);
 assert.equal((await f.db.query('SELECT status FROM jobs WHERE id=$1',[claimed.id])).rows[0].status,'cancelled');
 assert((await f.store.preflightJob(info.id,info.claim_token)).send);
 const current=(await f.store.claimJobs()).find(j=>j.kind==='outcome');assert(current);assert((await f.store.preflightJob(current.id,current.claim_token)).send);
 }finally{await f.close();}
});
test('WhatsApp host actions finalize the request while fixed-only action payloads remain blocked',async()=>{
 const f=await fixture();try{
 const{visit,detail}=await f.created(),fixed=detail.approvals.find(a=>a.roles.includes('fixed')),host=detail.approvals.find(a=>a.roles.includes('poc'));await f.store.decide({visitId:visit.id,approverId:fixed.id},'reject','Cannot accept this visit','email/link');
 const app=createApi(f.store,env),send=async(a,action)=>{const payload=`rms|${action}|${a.id}|${waSignature(a.id,env.SESSION_SECRET)}`;return app(new Request(env.APP_URL+'/api/automation/whatsapp',{method:'POST',headers:{'x-reception-secret':env.N8N_WEBHOOK_SECRET},body:JSON.stringify({from:a.phones[0].slice(1),button:{payload}})}));};
 const response=await send(host,'approve');assert.equal(response.status,200);const result=await response.json();assert.equal(result.status,'approved');assert(result.isFinal);
 const late=await(await send(fixed,'reject')).json();assert(late.already);assert(late.followUp.text.includes(host.name));
 }finally{await f.close();}
});
test('the upgrade preserves old responses but only selected hosts count toward the request decision',async()=>{
 const f=await fixture();try{
 const{visit,detail}=await f.created(),fixed=detail.approvals.find(a=>a.roles.includes('fixed')),host=detail.approvals.find(a=>a.roles.includes('poc'));
 await f.db.query("UPDATE approvals SET decision='approve',decided_at=now() WHERE id=$1",[fixed.id]);await f.db.query("UPDATE visits SET status='approved',finalized_by=$1,finalized_at=now() WHERE id=$2",[fixed.name,visit.id]);
 const legacyJob=randomUUID();await f.db.query("INSERT INTO jobs(id,visit_id,dedupe_key,channel,kind,recipient,payload) VALUES($1,$2,$3,'email','outcome','test@example.com','{}'::jsonb)",[legacyJob,visit.id,'legacy-outcome']);
 const migration=readFileSync(new URL('../db/002-host-only-approvals.sql',import.meta.url),'utf8');await f.pg.exec(migration);assert.equal((await f.db.query('SELECT status FROM jobs WHERE id=$1',[legacyJob])).rows[0].status,'cancelled');
 const migrated=await f.store.detail(visit.id);assert(!migrated.visit.is_final);assert.equal(migrated.visit.decision_source,'none');assert.equal(migrated.visit.status,'pending');assert.equal(migrated.approvals.find(a=>a.id===fixed.id).decision,'approve');
 await f.store.decide({visitId:visit.id,approverId:host.id},'approve','','email/link');await f.pg.exec(migration);const result=await f.store.detail(visit.id);assert(result.visit.is_final);assert.equal(result.visit.finalized_by,host.name);
 }finally{await f.close();}
});
test('empty rejection reasons fail; an individual response cannot be overwritten',async()=>{
 const f=await fixture();try{const{visit,detail}=await f.created(),claim={visitId:visit.id,approverId:detail.approvals[0].id};await assert.rejects(f.store.decide(claim,'reject',' ','email/link'),/reason/);await f.store.decide(claim,'reject','Not available today','email/link');const later=await f.store.decide(claim,'approve','','email/link');assert(later.already);assert.equal(later.status,'pending');}finally{await f.close();}
});
test('POCs without contacts and unlisted names remain recorded; fixed recipients still receive informational alerts',async()=>{
 const f=await fixture();try{const p=personInput({name:'No contact details',is_poc:true});await f.store.savePerson(p);const{detail}=await f.created({...f.input(),pocIds:[p.id],other:'Unlisted, Visitor Requested Name'});assert.equal(detail.approvals.length,2);assert(detail.approvals.some(a=>a.name===p.name&&a.emails.length===0));assert(detail.jobs.some(j=>j.kind==='arrival'&&j.recipient==='fixed@example.com'));assert(detail.visit.requested_names.includes(p.name));assert(detail.visit.requested_names.includes('Unlisted, Visitor Requested Name'));}finally{await f.close();}
});
test('WhatsApp welcome requires consent; sender alias and reply-to are preserved',async()=>{
 const f=await fixture();try{const{visit}=await f.created({...f.input(),whatsappConsent:false}),rows=(await f.db.query('SELECT payload,channel,kind FROM jobs WHERE visit_id=$1',[visit.id])).rows;assert(!rows.some(j=>j.kind==='welcome'&&j.channel==='whatsapp'));const mail=rows.find(j=>j.channel==='email').payload;assert.equal(mail.from.email,'communications@example.com');assert.equal(mail.replyTo,'replies@example.com');assert(!mail.html.includes('fictional-guest-password'));}finally{await f.close();}
});
test('WhatsApp payloads fit 128 characters and cannot be used by another phone number',async()=>{
 const f=await fixture();try{const{visit,detail}=await f.created(),job=(await f.db.query("SELECT payload FROM jobs WHERE visit_id=$1 AND kind='arrival' AND channel='whatsapp' AND payload->>'_approvalRequest'='true' LIMIT 1",[visit.id])).rows[0].payload,buttons=job.body.template.components.filter(c=>c.type==='button');assert.equal(buttons.length,2);assert(buttons.every(b=>b.parameters[0].payload.length<=128));
 const app=createApi(f.store,env),a=detail.approvals[0],payload=`rms|approve|${a.id}|${waSignature(a.id,env.SESSION_SECRET)}`;
 const r=await app(new Request(env.APP_URL+'/api/automation/whatsapp',{method:'POST',headers:{'x-reception-secret':env.N8N_WEBHOOK_SECRET},body:JSON.stringify({from:'919999999999',button:{payload}})}));assert.equal(r.status,403);
 }finally{await f.close();}
});
test('accepted and ambiguous sends are never automatically retried, and callbacks are idempotent',async()=>{
 const f=await fixture();try{await f.created();const jobs=await f.store.claimJobs();assert.equal(jobs.length,8);await f.store.finishJob(jobs[0].id,jobs[0].claim_token,'sent','provider-id');await f.store.finishJob(jobs[1].id,jobs[1].claim_token,'unknown','','Timeout');await assert.rejects(f.store.retryJob(jobs[0].id),/confirmed failed/);await assert.rejects(f.store.retryJob(jobs[1].id),/confirmed failed/);assert.equal((await f.store.claimJobs()).length,0);assert(!(await f.store.finishJob(jobs[0].id,jobs[0].claim_token,'sent','provider-id')).recorded);}finally{await f.close();}
});
test('date filters include complete IST days and spreadsheet strings cannot execute formulas',async()=>{
 const f=await fixture();try{const{visit}=await f.created();await f.db.query("UPDATE visits SET created_at='2026-10-27T18:45:00Z' WHERE id=$1",[visit.id]);assert.equal((await f.store.list({from:'2026-10-28',to:'2026-10-28'},1,true)).total,1);assert.equal((await f.store.list({from:'2026-10-27',to:'2026-10-27'},1,true)).total,0);assert.equal(sheetText('=HYPERLINK("x")')[0],"'");assert.equal(sheetText('+919876543210')[0],"'");}finally{await f.close();}
});
test('cleanup includes pending requests, blocks active sends, cascades visit data and records a deletion audit',async()=>{
 const f=await fixture();try{const{visit,detail}=await f.created();await f.store.decide({visitId:visit.id,approverId:detail.approvals[0].id},'approve','','email/link');const pending=await f.created({...f.input(),email:'another@example.com'}),preview=await f.store.previewCleanup({from:'2000-01-01',to:'2099-12-31'});assert.equal(preview.count,2);assert.deepEqual(preview.counts,{pending:1,approved:1,rejected:0});const jobs=await f.store.claimJobs();await assert.rejects(f.store.cleanup(preview,preview.rows.map(row=>row.id)),/currently sending/);for(const j of jobs)await f.store.finishJob(j.id,j.claim_token,'sent','test-provider');assert.equal((await f.store.cleanup(preview,preview.rows.map(row=>row.id))).deleted,2);assert.equal((await f.store.list({},1,true)).total,0);await assert.rejects(f.store.detail(pending.visit.id),/Visit not found/);assert.equal((await f.db.query('SELECT * FROM approvals WHERE visit_id=$1',[visit.id])).rows.length,0);assert.equal((await f.db.query("SELECT * FROM audit WHERE action='history_deleted'")).rows.length,1);}finally{await f.close();}
});
test('public APIs hide POC contacts; admin access needs authentication and mutations need CSRF protection',async()=>{
 const f=await fixture();try{const app=createApi(f.store,env);let r=await app(new Request(env.APP_URL+'/api/public/config'));const c=await r.json();assert(!('email' in c.pocs[0]));assert(!('phone' in c.pocs[0]));r=await app(new Request(env.APP_URL+'/api/admin/people'));assert.equal(r.status,401);r=await app(new Request(env.APP_URL+'/api/public/visits',{method:'POST',body:JSON.stringify(f.input())}));assert.equal(r.status,403);r=await app(new Request(env.APP_URL+'/api/login',{method:'POST',headers:{origin:env.APP_URL},body:JSON.stringify({password:env.ADMIN_PASSWORD})}));assert.equal(r.status,200);const login=await r.json(),cookie=r.headers.get('set-cookie').split(';')[0];r=await app(new Request(env.APP_URL+'/api/admin/settings',{method:'PUT',headers:{origin:env.APP_URL,cookie},body:JSON.stringify(defaults)}));assert.equal(r.status,403);r=await app(new Request(env.APP_URL+'/api/admin/people',{headers:{cookie}}));assert.equal(r.status,200);assert(login.csrf);}finally{await f.close();}
});
