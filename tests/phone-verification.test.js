import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,env} from './helpers.js';
import {makeStore} from '../server/store.js';
import {createApi} from '../server/api.js';
import {otpReady} from '../server/phone-verification.js';
const active={...env,OTP_ENABLED:'true',OTP_ROUTER_ISOLATED:'true',OTP_DELIVERY_URL:'https://automation.example/visitor-otp-only',OTP_DELIVERY_SECRET:'fictional-dedicated-otp-secret-32-characters'};
function delivery(){let sent;return{get sent(){return sent;},send:async(url,options)=>{assert.equal(url,active.OTP_DELIVERY_URL);assert.equal(options.headers['x-visitor-otp-secret'],active.OTP_DELIVERY_SECRET);sent=JSON.parse(options.body);return new Response(JSON.stringify({accepted:true,messageId:'wamid.'+randomUUID()}),{status:200});}};}
test('OTP delivery stays disabled until the dedicated sender AND shared-router isolation are enabled',async()=>{
 const f=await fixture();try{for(const e of [env,{...active,OTP_ROUTER_ISOLATED:'false'},{...active,OTP_ENABLED:'false'}]){
  let calls=0;const store=makeStore(f.db,e);assert(!otpReady(e));await assert.rejects(store.startPhoneVerification({phone:'919876543210',requestKey:randomUUID(),consent:true},async()=>{calls++;}),/unavailable/);assert.equal(calls,0);
 }assert.equal((await f.db.query('SELECT count(*) FROM visitor_otp')).rows[0].count,0);assert.equal((await f.db.query('SELECT count(*) FROM jobs')).rows[0].count,0);
 }finally{await f.close();}
});
test('codes are hashed, expire in five minutes, never enter the existing delivery queue, throttle resends and lock after five wrong attempts',async()=>{
 const f=await fixture();try{const store=makeStore(f.db,active),send=delivery(),requestKey=randomUUID(),body={phone:'919876543210',requestKey,consent:true},challenge=await store.startPhoneVerification(body,send.send),row=(await f.db.query('SELECT * FROM visitor_otp')).rows[0];assert.notEqual(row.code_hash,send.sent.code);assert.match(send.sent.code,/^\d{6}$/);assert.equal(send.sent.expiresInSeconds,300);assert.equal(send.sent.deliveryTtlSeconds,300);assert.equal(send.sent.template,'reception_phone_verification');assert.equal((await f.db.query('SELECT count(*) FROM jobs')).rows[0].count,0);assert(new Date(row.expires_at)-new Date(row.created_at)<=300001);
  await assert.rejects(store.startPhoneVerification(body,send.send),/60 seconds/);
  const bad=send.sent.code==='000000'?'111111':'000000';for(let i=0;i<5;i++)await assert.rejects(store.verifyPhone({...body,challengeId:challenge.challengeId,code:bad}),/Incorrect/);
  assert.equal((await f.db.query('SELECT attempts FROM visitor_otp')).rows[0].attempts,5);await assert.rejects(store.verifyPhone({...body,challengeId:challenge.challengeId,code:send.sent.code}),/invalid, expired/);
 }finally{await f.close();}
});
test('a verified proof binds phone and registration, is consumed once, and only then enables returning-profile prefill',async()=>{
 const f=await fixture();try{const store=makeStore(f.db,active),send=delivery(),input={...f.input(),company:'Example',designation:'Manager',privacyConsent:true},body={phone:input.phone,requestKey:input.requestKey,consent:true},challenge=await store.startPhoneVerification(body,send.send),result=await store.verifyPhone({...body,challengeId:challenge.challengeId,code:send.sent.code});assert.equal(result.profile,null);
  await assert.rejects(store.createVisit({...input,phone:'+919999999999',verificationProof:result.proof},{otpActive:true}),/mobile number/);
  const registered=await store.createVisit({...input,verificationProof:result.proof},{otpActive:true,enforceConsent:true});assert.equal((await store.list({},1,true)).rows[0].verification_status,'verified');assert((await f.db.query('SELECT consumed_at FROM visitor_otp')).rows[0].consumed_at);
  assert((await store.createVisit({...input,verificationProof:result.proof},{otpActive:true})).repeated);
  await f.db.query("UPDATE visitor_otp SET created_at=now()-interval '61 seconds'");const next={...body,requestKey:randomUUID()},second=await store.startPhoneVerification(next,send.send),prefill=await store.verifyPhone({...next,challengeId:second.challengeId,code:send.sent.code});assert.deepEqual(Object.keys(prefill.profile).sort(),['company','designation','email','name']);assert.equal(prefill.profile.company,'Example');assert(!JSON.stringify(prefill.profile).includes(registered.reference));
 }finally{await f.close();}
});
test('guests can self-register without OTP, reception records a reason, and cancelled/expired codes cannot verify',async()=>{
 const f=await fixture();try{const store=makeStore(f.db,active),input={...f.input(),privacyConsent:true,company:'Example',designation:'Manager'};
  const app=createApi(store,active);
  const response=await app(new Request(active.APP_URL+'/api/public/visits',{method:'POST',headers:{origin:active.APP_URL},body:JSON.stringify({...input,verificationStatus:'verified'})}));
  assert.equal(response.status,201);const self=(await store.list({},1,true)).rows[0];assert.equal(self.verification_status,'unverified');assert.equal(self.registered_by,'Guest');assert((await store.detail(self.id)).jobs.some(j=>j.kind==='arrival'));
  input.requestKey=randomUUID();
  await assert.rejects(store.createVisit(input,{otpActive:true,staff:true}),/record why/);
  await store.createVisit({...input,unverifiedReason:'Visitor does not use WhatsApp'},{otpActive:true,staff:true,actor:'Reception User',enforceConsent:true});const v=(await store.list({},1,true)).rows.find(row=>row.registered_by==='Reception User');assert.equal(v.verification_status,'unverified');assert.equal(v.registered_by,'Reception User');assert((await store.detail(v.id)).jobs.some(j=>j.kind==='arrival'));
  const send=delivery(),body={phone:input.phone,requestKey:randomUUID(),consent:true},challenge=await store.startPhoneVerification(body,send.send),row=(await f.db.query('SELECT provider_id FROM visitor_otp')).rows[0];
  assert(!(await store.cancelPhoneVerification({phone:'919999999999',messageId:row.provider_id})).cancelled);
  assert((await store.cancelPhoneVerification({phone:body.phone,messageId:row.provider_id})).cancelled);
  await assert.rejects(store.startPhoneVerification(body,send.send),/declined for this registration/);
  await assert.rejects(store.verifyPhone({...body,challengeId:challenge.challengeId,code:send.sent.code}),/invalid, expired/);
  await f.db.query("UPDATE visitor_otp SET cancelled_at=null,expires_at=now()-interval '1 second'");await assert.rejects(store.verifyPhone({...body,challengeId:challenge.challengeId,code:send.sent.code}),/invalid, expired/);
 }finally{await f.close();}
});
test('failed or ambiguous OTP delivery never permits verification and successful verification is separate from visitor consent',async()=>{
 const f=await fixture();try{const store=makeStore(f.db,active),body={phone:'919876543210',requestKey:randomUUID(),consent:true};
  await assert.rejects(store.startPhoneVerification(body,async()=>new Response('{}',{status:200})),/could not be delivered/);const row=(await f.db.query('SELECT * FROM visitor_otp')).rows[0];assert.equal(row.delivery,'failed');
  const input={...f.input(),company:'Example',designation:'Manager',privacyConsent:false};await assert.rejects(store.createVisit(input,{staff:true,enforceConsent:true}),/acknowledge/);assert.equal((await f.store.list({},1,true)).total,0);
 }finally{await f.close();}
});
