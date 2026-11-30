import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {defaults,settingsInput} from '../server/domain.js';
import {flowJobs} from '../server/visit-flow-messages.js';
import {makeJobs} from '../server/messages.js';
import {env} from './helpers.js';

const at='2026-11-29T05:00:00.000Z';
const visit={id:randomUUID(),reference:'VIS-TEMPLATE-TEST',visitor_name:'Example Guest',phone:'+919876543210',email:'guest@example.com',office_location:'Pune',visitor_category:'regular',requested_names:['Example Host'],purpose:'Project meeting',group_size:1,scheduled_at:at,created_at:at,entry_verified_at:at,entry_verified_by:'desk@example.com',entry_decided_at:at,entry_decided_by:'Example Host',entered_at:at,status:'approved',finalized_by:'Example Host',whatsapp_consent:true,decision_version:1};
const host={id:randomUUID(),name:'Example Host',roles:['poc','fixed'],phones:['+919111111111'],emails:['host@example.com'],decision:'pending',token_expires_at:'2026-12-14T05:00:00.000Z'};
const desk={id:randomUUID(),name:'Desk',roles:['fixed'],phones:['+919222222222'],emails:['desk@example.com'],decision:'pending'};
const approvals=[host,desk];
const settings={...defaults,emailEnabled:true,whatsappEnabled:true,welcomeEnabled:true,visitWhatsappReady:false,senderEmail:'communications@example.com',phoneNumberId:'123456789'};
const wa=jobs=>jobs.filter(j=>j.channel==='whatsapp');
const bodyValues=job=>job.payload.body.template.components[0].parameters.map(p=>p.text);

test('regular advance bookings and pre-approved VIP bookings use email only',()=>{
 for(const category of ['regular','vip']){
  const jobs=flowJobs({...visit,visitor_category:category},approvals,settings,'booking',env);
  assert(jobs.length>0);assert(jobs.every(j=>j.channel==='email'));
  assert(jobs.some(j=>j.recipient===host.emails[0]));assert(jobs.some(j=>j.recipient===desk.emails[0]));
  const request=jobs.find(j=>j.recipient===host.emails[0]);
  assert.equal(request.payload.html.includes('>Approve</a>'),category==='regular');
 }
});

test('actual-arrival templates have exactly the legacy six-variable wire contract and signed buttons',()=>{
 const jobs=wa(flowJobs(visit,approvals,settings,'arrival_request',env));
 const legacy=wa(makeJobs(visit,approvals,settings,'arrival',env));
 for(const old of legacy){
  const current=jobs.find(j=>j.recipient===old.recipient);assert(current);
  assert.deepEqual(current.payload.body,old.payload.body);
  assert.deepEqual(bodyValues(current),['SRV Media','Example Guest','Example Host','Project meeting','+919876543210','VIS-TEMPLATE-TEST']);
 }
 assert.equal(jobs.filter(j=>j.recipient===host.phones[0]).length,1);
 const hostJob=jobs.find(j=>j.recipient===host.phones[0]),fixedJob=jobs.find(j=>j.recipient===desk.phones[0]);
 assert.equal(hostJob.payload.body.template.name,'reception_visitor_approval');
 assert.equal(hostJob.payload._stage,'arrival');
 assert.equal(hostJob.payload.body.template.components.length,3);
 assert.equal(fixedJob.payload.body.template.name,'reception_visitor_arrival');
 assert.equal(fixedJob.payload.body.template.components.length,1);
 assert.equal(fixedJob.payload._stage,undefined); // Keep informational arrival alerts after a fast host decision.
});

test('existing decision and welcome templates work before the entry-pass template is ready and keep consent boundaries',()=>{
 for(const status of ['approved','rejected']){
  const responses=approvals.map(a=>({...a,decision:status==='approved'?'approve':'reject',reason:'Host unavailable'}));
  const jobs=wa(flowJobs({...visit,status},responses,settings,'booking_decision',env));
  const legacy=wa(makeJobs({...visit,status},responses,settings,'outcome',env));
  for(const old of legacy)assert.deepEqual(jobs.find(j=>j.recipient===old.recipient).payload.body,old.payload.body);
  assert(jobs.some(j=>j.recipient===visit.phone));
  const optedOut=wa(flowJobs({...visit,status,whatsapp_consent:false},responses,settings,'booking_decision',env));
  assert(!optedOut.some(j=>j.recipient===visit.phone));assert(optedOut.length>0);
 }
 const welcome=wa(flowJobs(visit,approvals,settings,'arrival_request',env)).find(j=>j.recipient===visit.phone);
 assert.equal(welcome.payload.body.template.name,'reception_visitor_welcome');assert.deepEqual(bodyValues(welcome),[visit.visitor_name,visit.reference]);
 for(const patch of [{whatsapp_consent:false},{}]){
  const s=Object.keys(patch).length?settings:{...settings,welcomeEnabled:false};
  assert(!wa(flowJobs({...visit,...patch},approvals,s,'arrival_request',env)).some(j=>j.recipient===visit.phone));
 }
});

test('only the Authentication Copy code entry-pass template depends on its readiness switch',()=>{
 const extra={code:'012345',passId:randomUUID(),expiresAt:'2026-12-14T05:00:00.000Z'};
 const pending=flowJobs(visit,approvals,settings,'entry_pass',env,extra);
 assert(pending.length>0);assert(pending.every(j=>j.channel==='email'));
 for(const j of pending){assert(j.payload.html.includes(extra.code));assert(j.payload.html.includes(visit.reference));assert.match(j.payload.html,/14 Dec 2026.*10:30.*IST/);}
 const jobs=wa(flowJobs(visit,approvals,{...settings,visitWhatsappReady:true},'entry_pass',env,extra));
 assert.deepEqual(jobs.map(j=>j.recipient).sort(),[visit.phone,host.phones[0],desk.phones[0]].sort());
 for(const j of jobs){
  assert.equal(j.payload.body.template.name,'reception_entry_pass');
  assert.deepEqual(j.payload.body.template.components,[{type:'body',parameters:[{type:'text',text:extra.code}]},{type:'button',sub_type:'url',index:'0',parameters:[{type:'text',text:extra.code}]}]);
  assert.deepEqual(bodyValues(j),[extra.code]);
  assert.equal(j.payload._stage,'entry_pass');assert.equal(j.payload._passId,extra.passId);
 }
 const optedOut=wa(flowJobs({...visit,whatsapp_consent:false},approvals,{...settings,visitWhatsappReady:true},'entry_pass',env,extra));
 assert(!optedOut.some(j=>j.recipient===visit.phone));
});

test('configured existing template names are respected and routine attendance events remain email only',()=>{
 const s={...settings,requestTemplate:'existing_host_template',arrivalTemplate:'existing_fixed_template',welcomeTemplate:'existing_welcome_template'};
 assert.deepEqual(wa(flowJobs(visit,approvals,s,'arrival_request',env)).map(j=>j.payload.body.template.name).sort(),['existing_host_template','existing_fixed_template','existing_welcome_template'].sort());
 for(const kind of ['schedule','checked_in','entry_decision','exit_requested','checked_out']){
  const jobs=flowJobs(visit,approvals,s,kind,env,{previous:at,reason:'Schedule changed',actor:'Desk',code:'123456',expiresAt:at,names:['Example Guest'],departureAt:at});
  assert(jobs.length>0);assert(jobs.every(j=>j.channel==='email'),kind);
 }
 for(const kind of ['arrival_request','booking_decision','entry_pass'])assert.equal(wa(flowJobs(visit,approvals,{...settings,whatsappEnabled:false,visitWhatsappReady:true},kind,env,{expiresAt:at,code:'123456'})).length,0);
});

test('settings require only the new entry-pass name and discard unused draft-template fields',()=>{
 const input={...settings,visitFlowEnabled:true,visitWhatsappReady:true,bookingRequestTemplate:'unused invalid!',bookingAlertTemplate:'',arrivalRequestTemplate:'',vipAlertTemplate:''};
 const saved=settingsInput(input);assert.equal(saved.entryPassTemplate,'reception_entry_pass');
 for(const name of ['bookingRequestTemplate','bookingAlertTemplate','arrivalRequestTemplate','vipAlertTemplate'])assert(!Object.hasOwn(saved,name));
 assert.throws(()=>settingsInput({...input,entryPassTemplate:'Invalid template!'}),/entry-pass template/);
});
