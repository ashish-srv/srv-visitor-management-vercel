import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,env,verifiedInput,otpRuntime} from './helpers.js';
import {createApi} from '../server/api.js';
import {makeStore} from '../server/store.js';
import {sign} from '../server/security.js';
import {defaultPermissions} from '../src/permissions.js';
const post=(app,path,body,headers={})=>app(new Request(env.APP_URL+path,{method:'POST',headers:{origin:env.APP_URL,'content-type':'application/json',...headers},body:JSON.stringify(body)}));
for(const modern of [false,true])test('public OTP requirement is enforced server-side with safe retries in '+(modern?'verified-entry':'legacy')+' mode',async()=>{
 const f=await fixture();try{
  const runtime={...otpRuntime,VISIT_FLOW_READY:'true'},store=makeStore(f.db,runtime);await store.saveSettings({...await store.settings(),visitFlowEnabled:modern});
  const app=createApi(store,runtime),input={...f.input(),company:'Example',designation:'Guest',privacyConsent:true};
  const cfg=await(await app(new Request(env.APP_URL+'/api/public/config'))).json();assert.equal(cfg.phoneVerificationRequired,true);
  const forged=await post(app,'/api/public/visits',{...input,verificationStatus:'verified',assisted:true,staff:true});assert.equal(forged.status,403);
  const off=createApi(store,{...runtime,OTP_ENABLED:'false'});assert.equal((await post(off,'/api/public/visits',input)).status,503);
  assert.equal((await f.db.query('SELECT count(*) FROM visits')).rows[0].count,0);assert.equal((await f.db.query('SELECT count(*) FROM jobs')).rows[0].count,0);
  const ready=await verifiedInput(f,input);assert.equal((await post(app,'/api/public/visits',{...ready,visitorCategory:'vip'})).status,403);assert.equal((await post(app,'/api/public/visits',{...ready,phone:'+919000000000'})).status,403);
  const good=await post(app,'/api/public/visits',ready);assert.equal(good.status,201,JSON.stringify(await good.clone().json()));
  const retry=await post(app,'/api/public/visits',ready);assert.equal(retry.status,201);assert((await retry.json()).repeated);
  assert.equal((await f.db.query('SELECT count(*) FROM visits')).rows[0].count,1);assert.equal((await f.db.query('SELECT verification_status FROM visits')).rows[0].verification_status,'verified');
  assert.equal((await post(app,'/api/public/visits',{...ready,requestKey:randomUUID()})).status,403);
 }finally{await f.close();}
});
test('new and returning public visitors each verify their phone; profiles persist but each booking receives its own entry pass',async()=>{
 const f=await fixture();try{
  const runtime={...otpRuntime,VISIT_FLOW_READY:'true'},store=makeStore(f.db,runtime);await store.saveSettings({...await store.settings(),visitFlowEnabled:true,visitWhatsappReady:true,entryPassTemplate:'reception_entry_pass_new'});
  const app=createApi(store,runtime),input={...f.input(),company:'Saved Company',designation:'Manager',privacyConsent:true};
  let delivery;const send=async(url,options)=>{delivery=JSON.parse(options.body);return Response.json({accepted:true,messageId:'wamid.'+randomUUID()});};
  const phone={phone:input.phone,requestKey:input.requestKey,consent:true},challenge=await store.startPhoneVerification(phone,send);
  assert.equal(delivery.template,'reception_phone_verification');assert.equal(delivery.expiresInSeconds,300);
  const verified=await store.verifyPhone({...phone,challengeId:challenge.challengeId,code:delivery.code});assert.equal(verified.profile,null);
  const first=await post(app,'/api/public/visits',{...input,verificationProof:verified.proof});assert.equal(first.status,201);
  const v=(await f.db.query('SELECT * FROM visits')).rows[0],host=(await f.db.query("SELECT * FROM approvals WHERE visit_id=$1 AND 'poc'=ANY(roles) LIMIT 1",[v.id])).rows[0];
  await store.decide({visitId:v.id,approverId:host.id},'approve','','email/link');
  const pass=(await f.db.query('SELECT * FROM visit_passes WHERE visit_id=$1',[v.id])).rows[0];assert.notEqual(pass.id,challenge.challengeId);assert.equal(+new Date(pass.expires_at)-+new Date(v.created_at),15*86400000);
  const message=(await f.db.query("SELECT payload FROM jobs WHERE visit_id=$1 AND channel='whatsapp' AND kind='flow_entry_pass' LIMIT 1",[v.id])).rows[0].payload;
  assert.equal(message.body.template.name,'reception_entry_pass_new');assert.equal(message.body.template.components.length,2);
  const [body,button]=message.body.template.components;assert.equal(body.parameters.length,1);assert.equal(button.parameters[0].text,body.parameters[0].text);assert.equal(button.sub_type,'url');
  await f.db.query("UPDATE visitor_otp SET created_at=now()-interval '61 seconds'");
  const next={...phone,requestKey:randomUUID()},nextChallenge=await store.startPhoneVerification(next,send),again=await store.verifyPhone({...next,challengeId:nextChallenge.challengeId,code:delivery.code});
  assert.equal(again.profile.name,input.name);assert.equal(again.profile.company,'Saved Company');assert.equal(again.profile.profileId,v.profile_id);assert(!JSON.stringify(again.profile).includes(v.reference));
  const returning={...input,...again.profile,requestKey:next.requestKey,verificationProof:again.proof},registered=await post(app,'/api/public/visits',returning);assert.equal(registered.status,201);
  const v2=(await f.db.query('SELECT * FROM visits WHERE request_key=$1',[next.requestKey])).rows[0];assert.equal(v2.profile_id,v.profile_id);assert.notEqual(v2.id,v.id);assert.equal(v2.status,'pending');
  const host2=(await f.db.query("SELECT * FROM approvals WHERE visit_id=$1 AND 'poc'=ANY(roles) LIMIT 1",[v2.id])).rows[0];await store.decide({visitId:v2.id,approverId:host2.id},'approve','','email/link');
  assert.notEqual((await f.db.query('SELECT id FROM visit_passes WHERE visit_id=$1',[v2.id])).rows[0].id,pass.id);
  const desk={id:randomUUID(),role:'staff',name:'Desk',offices:['Pune'],permissions:defaultPermissions('staff')},count=(await f.db.query('SELECT count(*) FROM visitor_otp')).rows[0].count;
  await store.createVisit({...input,requestKey:randomUUID(),profileId:v.profile_id},{staff:true,user:desk,actor:'Desk',otpActive:true});
  assert.equal((await f.db.query('SELECT count(*) FROM visitor_otp')).rows[0].count,count);
 }finally{await f.close();}
});
test('authenticated reception can still register an unverified worker without contact details',async()=>{
 const f=await fixture();try{
  const runtime={...otpRuntime,VISIT_FLOW_READY:'true'},store=makeStore(f.db,runtime);await store.saveSettings({...await store.settings(),visitFlowEnabled:true});
  const app=createApi(store,runtime),csrf='fictional-csrf',cookie='srv_admin='+sign({purpose:'admin',provider:'password',csrf,exp:Date.now()+60000},env.SESSION_SECRET);
  const response=await post(app,'/api/admin/register',{...f.input(),email:'',phone:'',visitorCategory:'service',privacyConsent:true,unverifiedReason:'Worker does not have a mobile phone'},{cookie,'x-csrf-token':csrf});
  assert.equal(response.status,201,JSON.stringify(await response.clone().json()));assert.equal((await f.db.query('SELECT verification_status FROM visits')).rows[0].verification_status,'unverified');
 }finally{await f.close();}
});

test('an earlier unverified profile is revealed only after a real phone OTP and is reused when the new visit is verified',async()=>{
 const f=await fixture();try{
  const runtime={...otpRuntime,VISIT_FLOW_READY:'true'},store=makeStore(f.db,runtime);await store.saveSettings({...await store.settings(),visitFlowEnabled:true});
  const desk={id:randomUUID(),role:'staff',name:'Desk',offices:['Pune'],permissions:defaultPermissions('staff')},input={...f.input(),company:'Earlier Company',designation:'Visitor',privacyConsent:true,unverifiedReason:'Visitor previously did not use WhatsApp'};
  const old=await store.createVisit(input,{staff:true,user:desk,actor:'Desk',otpActive:true}),v=(await f.db.query('SELECT * FROM visits WHERE reference=$1',[old.reference])).rows[0];
  assert.equal((await f.db.query('SELECT phone_verified FROM visitor_profiles WHERE id=$1',[v.profile_id])).rows[0].phone_verified,false);
  let code;const body={phone:input.phone,requestKey:randomUUID(),consent:true};
  const challenge=await store.startPhoneVerification(body,async(url,options)=>{code=JSON.parse(options.body).code;return Response.json({accepted:true,messageId:'wamid.'+randomUUID()});});
  const result=await store.verifyPhone({...body,challengeId:challenge.challengeId,code});assert.equal(result.profile.name,input.name);assert.equal(result.profile.profileId,v.profile_id);
  const app=createApi(store,runtime),response=await post(app,'/api/public/visits',{...input,...result.profile,requestKey:body.requestKey,verificationProof:result.proof});
  assert.equal(response.status,201);assert.equal((await f.db.query('SELECT count(*) FROM visitor_profiles')).rows[0].count,1);
  assert.equal((await f.db.query('SELECT phone_verified FROM visitor_profiles WHERE id=$1',[v.profile_id])).rows[0].phone_verified,true);
 }finally{await f.close();}
});

for(const modern of [false,true])test('public Service/Worker registration requires OTP, stores its category and cannot grant VIP privileges in '+(modern?'verified-entry':'legacy')+' mode',async()=>{
 const f=await fixture();try{
  const runtime={...otpRuntime,VISIT_FLOW_READY:'true'},store=makeStore(f.db,runtime);await store.saveSettings({...await store.settings(),visitFlowEnabled:modern});
  const app=createApi(store,runtime),input={...f.input(),visitorCategory:'service',company:'Maintenance Company',designation:'Technician',privacyConsent:true};
  assert.equal((await post(app,'/api/public/visits',input)).status,403);assert.equal((await f.db.query('SELECT count(*) FROM visits')).rows[0].count,0);
  const ready=await verifiedInput(f,input);assert.equal((await post(app,'/api/public/visits',{...ready,visitorCategory:'vip',staff:true,assisted:true})).status,403);
  const result=await post(app,'/api/public/visits',ready);assert.equal(result.status,201,JSON.stringify(await result.clone().json()));
  const v=(await f.db.query('SELECT * FROM visits')).rows[0];assert.equal(v.visitor_category,'service');assert.equal(v.verification_status,'verified');assert.equal(v.status,'pending');assert.equal(v.is_final,false);
  const approvals=(await f.db.query("SELECT decision FROM approvals WHERE visit_id=$1 AND 'poc'=ANY(roles)",[v.id])).rows;assert(approvals.length>0);assert(approvals.every(a=>a.decision==='pending'));
  if(modern){assert.equal(v.entered_at,null);assert.equal((await f.db.query('SELECT category FROM visitor_profiles WHERE id=$1',[v.profile_id])).rows[0].category,'service');assert.equal((await f.db.query('SELECT count(*) FROM visit_passes')).rows[0].count,0);}
  const retry=await post(app,'/api/public/visits',ready);assert.equal(retry.status,201);assert((await retry.json()).repeated);assert.equal((await f.db.query('SELECT count(*) FROM visits')).rows[0].count,1);
 }finally{await f.close();}
});
