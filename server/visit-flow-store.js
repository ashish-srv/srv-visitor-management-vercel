import {createHmac,randomInt,randomUUID} from 'node:crypto';
import {defaults,fail,requestHash,approverGroups,hostLabel,hostAtOffice,isUuid,text,nextStatus} from './domain.js';
import {verify,same} from './security.js';
import {seal} from './google-storage.js';
import {registerMembers,mirrorVisit,checkoutLink} from './operations.js';
import {hasPermission} from '../src/permissions.js';
import {dayIST} from '../src/visit-flow.js';
import {requireOffice,allowedOffices} from './visit-access.js';
import {flowJobs} from './visit-flow-messages.js';
const first=r=>r.rows[0];
const validateMemberSelection=body=>{if(body.memberIds!==undefined&&(!Array.isArray(body.memberIds)||!body.memberIds.length||body.memberIds.length>20||body.memberIds.some(id=>!isUuid(id))))fail(400,'Select valid members of this visit.');};
const present=v=>{const {settings_snapshot,request_hash,request_key,...out}=v;return out;};
const codeHash=(visitId,purpose,code,env)=>createHmac('sha256',env.SESSION_SECRET).update('visit-pass:'+visitId+':'+purpose+':'+code).digest('hex');
export function makeVisitFlowStore(db,env,{audit,settings,arrivalsReady}){
 async function notify(c,v,kind,extra={}){
  const approvals=(await c.query('SELECT * FROM approvals WHERE visit_id=$1 AND stage=$2 ORDER BY id',[v.id,kind==='arrival_request'?'arrival':'booking'])).rows;
  const admins=(await c.query("SELECT email,notifications FROM app_users WHERE active AND role='super_admin'")).rows;
  for(const j of flowJobs(v,approvals,{...defaults,...v.settings_snapshot},kind,env,extra,admins))await c.query('INSERT INTO jobs(id,visit_id,dedupe_key,channel,kind,recipient,payload) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(dedupe_key) DO NOTHING',[j.id,v.id,j.dedupeKey,j.channel,j.kind,j.recipient,JSON.stringify(j.payload)]);
 }
 async function locked(c,id,user){
  if(!isUuid(id))fail(400,'Choose a valid visit.');
  const v=first(await c.query('SELECT * FROM visits WHERE id=$1 FOR UPDATE',[id]));if(!v)fail(404,'Visit not found.');
  if(user)requireOffice(user,v.office_location);if(v.flow_version!==2)fail(409,'Use the original visit controls for this historical registration.');
  return v;
 }
 async function makePass(c,v,purpose,memberIds=[]){
  const existing=first(await c.query('SELECT id FROM visit_passes WHERE visit_id=$1 AND purpose=$2',[v.id,purpose]));if(existing)return null;
  const code=String(randomInt(0,1000000)).padStart(6,'0'),passId=randomUUID();
  const expiresAt=purpose==='entry'?new Date(new Date(v.created_at).getTime()+15*86400000):new Date(Math.min(Date.now()+30*60000,Date.parse(dayIST(new Date())+'T23:59:59.999+05:30')));
  if(expiresAt<=new Date())fail(409,'The entry-pass window has expired. Create a new visit using the saved profile.');
  await c.query('INSERT INTO visit_passes(id,visit_id,purpose,code_hash,code_sealed,expires_at,member_ids) VALUES($1,$2,$3,$4,$5,$6,$7)',[passId,v.id,purpose,codeHash(v.id,purpose,code,env),seal(code,env.SESSION_SECRET),expiresAt.toISOString(),memberIds]);
  await notify(c,v,purpose==='entry'?'entry_pass':'exit_requested',{code,passId,expiresAt:expiresAt.toISOString(),actor:v.exitActor});
  return expiresAt;
 }
 async function updateProfile(c,input,v,context){
  let p=null,verified=false;
  if(input.verificationProof){
   const proof=verify(input.verificationProof,env.SESSION_SECRET,'phone_verified');
   if(proof.phone!==input.phone||proof.requestKey!==input.requestKey)fail(403,'Verify the mobile used for this visit.');
   const challenge=first(await c.query("SELECT id FROM visitor_otp WHERE id=$1 AND phone=$2 AND request_key=$3 AND verified_at IS NOT NULL AND consumed_at IS NULL AND cancelled_at IS NULL AND verified_at>now()-interval '30 minutes'",[proof.id,input.phone,input.requestKey]));
   if(!challenge)fail(403,'Mobile verification expired. Verify again.');verified=true;
   p=first(await c.query('SELECT * FROM visitor_profiles WHERE phone=$1 ORDER BY phone_verified DESC,updated_at DESC LIMIT 1 FOR UPDATE',[input.phone]));
  }
  if(context.staff&&input.profileId){
   p=first(await c.query('SELECT * FROM visitor_profiles WHERE id=$1',[input.profileId]));if(!p)fail(404,'Visitor profile not found.');
   if(p.phone!==input.phone)fail(400,'A saved profile’s phone cannot be changed during registration. Select the correct profile or register a new person.');
  }
  let category=input.visitorCategory||'regular';
  if(context.staff&&p?.category==='vip')category='vip';
  if(category==='vip'&&(!context.staff||(!p||p.category!=='vip')&&!hasPermission(context.user,'manage_vips')))fail(403,'VIP profile management permission is required.');
  if(category==='vip'&&!input.phone)fail(400,'A VIP profile needs a mobile number for desk lookup.');
  return {profile:p,verified,category};
 }
 async function createBooking(input,context={}){
  return db.transaction(async c=>{
   await c.query('SELECT id FROM settings WHERE id=true FOR UPDATE');
   const hash=requestHash(input),previous=first(await c.query('SELECT reference,status,is_final,request_hash,flow_version FROM visits WHERE request_key=$1',[input.requestKey]));
   if(previous){if(previous.request_hash!==hash)fail(409,'This submission key was already used. Start another visit.');return{reference:previous.reference,status:previous.status,isFinal:previous.is_final,repeated:true,flow_version:previous.flow_version};}
   const s={...defaults,...first(await c.query('SELECT value FROM settings WHERE id=true')).value};
   if(!s.enabled||!s.visitFlowEnabled||env.VISIT_FLOW_READY!=='true')fail(503,'The verified-entry flow is not open yet.');
   if(context.staff&&!input.phone&&input.unverifiedReason.length<5)fail(400,'Record why this visitor has no mobile verification.');
   if(context.staff){if(!context.user)fail(403,'Staff identity is required.');requireOffice(context.user,input.office);}
   if(!input.privacyConsent)fail(400,'Acknowledge visitor privacy before registration.');
   const now=new Date(),scheduled=input.scheduledAt?new Date(input.scheduledAt):now;
   if(dayIST(scheduled)<dayIST(now)||scheduled.getTime()>now.getTime()+15*86400000)fail(400,'Choose an arrival between today and 15 days from registration.');
   const people=(await c.query('SELECT * FROM people WHERE active=true')).rows;
   await arrivalsReady(s,people);
   const selected=input.pocIds.map(id=>people.find(p=>p.id===id&&p.is_poc));
   if(selected.some(p=>!p||!hostAtOffice(p,input.office)))fail(400,'Choose hosts at the office being visited.');
   const directory=await updateProfile(c,input,null,context);
   const fixed=people.filter(p=>p.is_fixed&&hostAtOffice(p,input.office));
   const groups=approverGroups(selected,fixed),id=randomUUID(),reference='VIS-'+input.requestKey.replaceAll('-','').slice(0,12).toUpperCase();
   let v=first(await c.query("INSERT INTO visits(id,reference,request_key,request_hash,visitor_name,email,phone,purpose,requested_names,whatsapp_consent,settings_snapshot,office_location,company,designation,registration_type,group_size,privacy_consent,flow_version,visitor_category,scheduled_at,original_scheduled_at,entry_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17,2,$18,$19,$19,'expected') RETURNING *",[id,reference,input.requestKey,hash,input.name,input.email,input.phone,input.purpose,[...selected.map(hostLabel),...(input.other?[input.other]:[])],input.whatsappConsent,JSON.stringify(s),input.office,input.company,input.designation,input.registrationType,1+input.members.length,input.privacyConsent,directory.category,scheduled.toISOString()]));
   const saved=directory.profile&&input.useSavedPhoto!==false?{fileId:directory.profile.drive_file_id,name:directory.profile.photo_name}:null;
   const verified=await registerMembers(c,v,input,{...context,otpActive:context.otpActive&&directory.category!=='vip',trustedProfile:!!directory.profile?.phone_verified,enforceConsent:false,selfiesRequired:s.selfiesRequired,savedLeadPhoto:saved},env);
   // Profiles are merged only after proven phone ownership or explicit staff selection.
   const profileId=directory.profile?.id||randomUUID(),profileCategory=directory.profile?.category==='vip'?'vip':directory.category;
   const photo=first(await c.query('SELECT drive_file_id,photo_name FROM visit_members WHERE visit_id=$1 AND is_lead=true',[v.id]));
   await c.query("INSERT INTO visitor_profiles(id,name,email,phone,company,designation,category,phone_verified,drive_file_id,photo_name,offices) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO UPDATE SET name=excluded.name,email=excluded.email,company=excluded.company,designation=excluded.designation,category=excluded.category,phone_verified=visitor_profiles.phone_verified OR excluded.phone_verified,drive_file_id=excluded.drive_file_id,photo_name=excluded.photo_name,offices=ARRAY(SELECT DISTINCT unnest(visitor_profiles.offices||excluded.offices)),updated_at=now()",[profileId,input.name,input.email,input.phone,input.company,input.designation,profileCategory,verified,photo?.drive_file_id||'',photo?.photo_name||'',[input.office]]);
   v=first(await c.query("UPDATE visits SET profile_id=$1,verification_status=$2,status=$3,is_final=$4,decision_source=$5,finalized_by=$6,finalized_at=CASE WHEN $4 THEN now() ELSE NULL END WHERE id=$7 RETURNING *",[profileId,verified?'verified':directory.profile?.phone_verified?'previously_verified':'unverified',directory.category==='vip'?'approved':'pending',directory.category==='vip',directory.category==='vip'?'host':'none',directory.category==='vip'?'Pre-approved VIP':null,v.id]));
   const expires=new Date(new Date(v.created_at).getTime()+15*86400000).toISOString();
   for(const a of groups)await c.query("INSERT INTO approvals(id,visit_id,name,emails,phones,roles,token_expires_at,stage) VALUES($1,$2,$3,$4,$5,$6,$7,'booking')",[a.id,v.id,a.name,a.emails,a.phones,a.roles,expires]);
   await audit(c,v.id,context.actor||input.name,'visit_registered',context.staff?'desk':'form',{profileId,category:v.visitor_category,scheduledAt:v.scheduled_at,phoneVerification:v.verification_status,registeredBy:context.actor||'Guest',unverifiedReason:input.unverifiedReason});
   await notify(c,v,'booking');await mirrorVisit(c,v.id);
   return{reference:v.reference,status:v.status,isFinal:v.is_final,flow_version:2,scheduledAt:v.scheduled_at};
  });
 }
 async function viewApproval(claim){
  const v=first(await db.query('SELECT * FROM visits WHERE id=$1',[claim.visitId])),a=first(await db.query('SELECT * FROM approvals WHERE id=$1 AND visit_id=$2',[claim.approverId,claim.visitId]));
  if(!v||!a)fail(410,'Visit not found.');
  const arrival=a.stage==='arrival',status=arrival?(v.entered_at?'approved':v.entry_state==='rejected'?'rejected':'pending'):v.status;
  let blocked='';
  if(!a.roles.includes('poc'))blocked='Only selected hosts can approve or reject.';
  else if(status!=='pending')blocked='This '+(arrival?'arrival':'booking')+' was already '+status+' by '+(arrival?v.entry_decided_by:v.finalized_by)+'.';
  else if(a.decision!=='pending')blocked='Your '+a.decision+' response has already been recorded.';
  else if(arrival&&(!v.entry_verified_at||dayIST(v.entry_verified_at)!==dayIST(new Date())))blocked='The visitor’s arrival verification is from another day. Ask desk staff to register a new visit.';
  else if(new Date(a.token_expires_at)<new Date())blocked='This request has expired.';
  return{visit:{...present(v),status,is_final:status!=='pending',finalized_by:arrival?v.entry_decided_by:v.finalized_by,finalized_at:arrival?v.entry_decided_at:v.finalized_at},approval:a,stage:arrival?'arrival':'booking',canRespond:!blocked,blockedReason:blocked,reasons:(await db.query("SELECT name,reason FROM approvals WHERE visit_id=$1 AND stage=$2 AND decision='reject'",[v.id,a.stage])).rows,checkoutUrl:v.entered_at?checkoutLink(a,v,env):''};
 }
 async function decideFlow(claim,decision,reason,channel,senderPhone){
  if(!['approve','reject'].includes(decision))fail(400,'Choose Approve or Reject.');
  return db.transaction(async c=>{
   let v=await locked(c,claim.visitId);
   const a=first(await c.query('SELECT * FROM approvals WHERE id=$1 AND visit_id=$2 FOR UPDATE',[claim.approverId,v.id]));
   if(!a?.roles.includes('poc'))fail(403,'Only a selected host can decide this visit.');
   if(senderPhone&&!a.phones.includes(senderPhone))fail(403,'This phone is not a selected host.');
   const arrival=a.stage==='arrival',done=arrival?v.entry_state!=='waiting_host':v.is_final;
   if(done||a.decision!=='pending')return{already:true,status:arrival?v.entry_state:v.status,isFinal:done,finalizedBy:arrival?v.entry_decided_by:v.finalized_by,message:'This response is already recorded. Please review the current status.'};
   if(new Date(a.token_expires_at)<new Date())fail(410,'This approval request has expired.');
   if(arrival&&dayIST(v.entry_verified_at)!==dayIST(new Date()))fail(409,'Arrival was verified on another day. A new visit is required.');
   if(decision==='reject'&&(typeof reason!=='string'||reason.trim().length<5||reason.trim().length>1000))fail(400,'Give a reason of 5–1000 characters.');
   await c.query('UPDATE approvals SET decision=$1,reason=$2,decided_at=now(),channel=$3 WHERE id=$4',[decision,decision==='reject'?reason.trim():'',channel,a.id]);
   const responses=(await c.query("SELECT * FROM approvals WHERE visit_id=$1 AND stage=$2 AND 'poc'=ANY(roles)",[v.id,a.stage])).rows,status=nextStatus(responses),final=status!=='pending';
   await audit(c,v.id,a.name,(arrival?'arrival_':'booking_')+decision,channel,{reason:decision==='reject'?reason.trim():'',approverId:a.id});
   if(!final)return{status:'pending',isFinal:false,message:'Your response is recorded. Another selected host may approve; rejection requires every selected host.'};
   if(arrival){
    v=first(await c.query("UPDATE visits SET entry_state=$1,entry_decided_at=now(),entry_decided_by=$2,entered_at=CASE WHEN $1='checked_in' THEN now() ELSE NULL END WHERE id=$3 RETURNING *",[status==='approved'?'checked_in':'rejected',a.name,v.id]));
    if(status==='approved'){
     await c.query('UPDATE visit_members SET checked_in_at=$1 WHERE visit_id=$2 AND checked_in_at IS NULL',[v.entered_at,v.id]);
     await c.query("UPDATE visit_passes SET used_at=now() WHERE visit_id=$1 AND purpose='entry'",[v.id]);
    }
    await notify(c,v,status==='approved'?'checked_in':'entry_decision',{reasons:responses.filter(r=>r.reason).map(r=>r.name+': '+r.reason).join('; ')});
   }else{
    v=first(await c.query("UPDATE visits SET status=$1,is_final=true,host_responded=true,decision_source='host',finalized_by=$2,finalized_at=now(),decision_version=decision_version+1 WHERE id=$3 RETURNING *",[status,a.name,v.id]));
    await notify(c,v,'booking_decision');
    if(status==='approved'&&v.phone)await makePass(c,v,'entry');
   }
   await audit(c,v.id,a.name,arrival?(status==='approved'?'visitor_entered':'entry_declined'):'booking_'+status,channel,{});
   await mirrorVisit(c,v.id);
   return{status,isFinal:true,source:'host',finalizedBy:a.name,message:arrival?(status==='approved'?'Entry approved. The visitor is checked in. Desk and host will receive email confirmation.':'Entry declined. Desk staff have been notified.'):(status==='approved'?'Booking approved. The guest and desk will receive the entry pass. A fresh host decision is required on arrival.':'Booking rejected. No entry pass will be issued.')};
  });
 }
 async function verifyEntry(id,body,user){
  return db.transaction(async c=>{
   let v=await locked(c,id,user);
   if(v.entry_state!=='expected')return{already:true,visit:present(v),message:'Arrival has already been processed. Current status: '+v.entry_state};
   if(v.status!=='approved')fail(409,'The host must approve the booking before arrival can be verified.');
   if(v.visitor_category!=='vip'&&v.phone){
    const p=first(await c.query("SELECT * FROM visit_passes WHERE visit_id=$1 AND purpose='entry' FOR UPDATE",[v.id]));
    if(!p||p.used_at||new Date(p.expires_at)<=new Date())fail(409,'The entry pass is unavailable or expired. Create a new visit from the saved profile.');
    if(p.attempts>=5)fail(429,'Entry pass is locked after five incorrect attempts. Create a new visit only after Super Admin review.');
    if(!/^\d{6}$/.test(String(body.code||''))||!same(p.code_hash,codeHash(v.id,'entry',String(body.code),env))){
     // Commit the attempt counter without throwing inside this transaction.
     await c.query('UPDATE visit_passes SET attempts=attempts+1 WHERE id=$1',[p.id]);return{error:'Incorrect entry pass.'};
    }
    await c.query('UPDATE visit_passes SET verified_at=now(),verified_by=$1 WHERE id=$2',[user.email||user.name,p.id]);
   }else if(v.visitor_category!=='vip'&&text(body.reason||'',300).length<5)fail(400,'Record a reason for manual arrival verification.');
   if(dayIST(v.scheduled_at)!==dayIST(new Date()))fail(409,'Update the scheduled arrival to today before verifying entry.');
   const actor=user.email||user.name,vip=v.visitor_category==='vip';
   v=first(await c.query("UPDATE visits SET entry_verified_at=now(),entry_verified_by=$1,entry_state=$2,entered_at=CASE WHEN $2='checked_in' THEN now() ELSE NULL END,entry_decided_at=CASE WHEN $2='checked_in' THEN now() ELSE NULL END,entry_decided_by=CASE WHEN $2='checked_in' THEN 'Pre-approved VIP' ELSE NULL END WHERE id=$3 RETURNING *",[actor,vip?'checked_in':'waiting_host',v.id]));
   if(vip)await c.query('UPDATE visit_members SET checked_in_at=$1 WHERE visit_id=$2',[v.entered_at,v.id]);
   else{
    const bookingHosts=(await c.query("SELECT * FROM approvals WHERE visit_id=$1 AND stage='booking'",[v.id])).rows;
    for(const a of bookingHosts)await c.query("INSERT INTO approvals(id,visit_id,name,emails,phones,roles,token_expires_at,stage) VALUES($1,$2,$3,$4,$5,$6,$7,'arrival')",[randomUUID(),v.id,a.name,a.emails,a.phones,a.roles,new Date(new Date(v.created_at).getTime()+15*86400000).toISOString()]);
   }
   await audit(c,v.id,actor,vip?'visitor_entered':'entry_pass_verified','desk',{manualReason:body.reason||'',vip,entryState:v.entry_state});
   await notify(c,v,vip?'checked_in':'arrival_request');await mirrorVisit(c,v.id);
   return{visit:present(v),message:vip?'VIP checked in. Host and desk email confirmations are queued.':'Entry pass verified. Awaiting fresh host approval; the guest is not checked in yet.'};
  }).then(result=>{if(result.error)fail(400,result.error);return result;});
 }
 async function reschedule(id,body,user){
  const date=new Date(String(body.scheduledAt||'').match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)?body.scheduledAt+':00+05:30':body.scheduledAt),reason=text(body.reason||'',300);
  if(!Number.isFinite(date.getTime())||dayIST(date)<dayIST(new Date())||reason.length<5)fail(400,'Enter a valid revised schedule and a reason of at least five characters.');
  return db.transaction(async c=>{
   let v=await locked(c,id,user);if(v.entry_state!=='expected')fail(409,'Only an expected visit can be rescheduled.');
   if(date.getTime()>new Date(v.created_at).getTime()+15*86400000)fail(400,'The revised schedule must be inside the original 15-day window.');
   if(new Date(v.scheduled_at).toISOString()===date.toISOString())return{already:true,visit:present(v),message:'This schedule is already saved.'};
   const previous=v.scheduled_at,actor=user.email||user.name;
   v=first(await c.query('UPDATE visits SET scheduled_at=$1,schedule_version=schedule_version+1 WHERE id=$2 RETURNING *',[date.toISOString(),v.id]));
   await audit(c,v.id,actor,'visit_rescheduled','desk',{previous,scheduledAt:v.scheduled_at,reason});
   await notify(c,v,'schedule',{previous,reason,actor});await mirrorVisit(c,v.id);
   return{visit:present(v),message:'Schedule updated. Existing approval and pass expiry are retained. Host and desk have been notified.'};
  });
 }

 async function finishExit(c,v,ids,actor,channel){
  const current=new Date();
  if(!v.entered_at||dayIST(v.entered_at)!==dayIST(current))fail(409,'Normal checkout is available only for today’s entries. This older visit remains Not checked out.');
  const members=(await c.query('SELECT * FROM visit_members WHERE visit_id=$1 ORDER BY is_lead DESC,name',[v.id])).rows;
  const selected=Array.isArray(ids)&&ids.length?[...new Set(ids)]:members.filter(m=>!m.checked_out_at).map(m=>m.id);
  if(selected.some(id=>!members.some(m=>m.id===id)))fail(400,'Choose members of this visit only.');
  const changed=(await c.query('UPDATE visit_members SET checked_out_at=$1,checkout_recorded_at=$1,checked_out_by=$2,checkout_channel=$3 WHERE visit_id=$4 AND id=ANY($5::uuid[]) AND checked_in_at IS NOT NULL AND checked_out_at IS NULL RETURNING id,name',[current.toISOString(),actor,channel,v.id,selected])).rows;
  if(!changed.length)return{already:true,message:'These visitors were already checked out. Their original departure is retained.'};
  const remains=Number(first(await c.query('SELECT count(*) FROM visit_members WHERE visit_id=$1 AND checked_out_at IS NULL',[v.id])).count);
  if(!remains)await c.query("UPDATE visits SET entry_state='checked_out' WHERE id=$1",[v.id]);
  const eventId=randomUUID();
  await audit(c,v.id,actor,'visitors_checked_out',channel,{memberIds:changed.map(m=>m.id),names:changed.map(m=>m.name),departureAt:current.toISOString()});
  await notify(c,v,'checked_out',{actor,names:changed.map(m=>m.name),departureAt:current.toISOString(),eventId});await mirrorVisit(c,v.id);
  return{complete:!remains,message:'Checkout recorded. Host and desk email confirmations are queued.'};
 }
 async function hostExit(claim,body){
  validateMemberSelection(body);
  if(body.departureAt)fail(400,'Departure uses the current time. Do not supply another date.');
  return db.transaction(async c=>{
   const v=await locked(c,claim.visitId),a=first(await c.query("SELECT * FROM approvals WHERE id=$1 AND visit_id=$2 AND 'poc'=ANY(roles)",[claim.approverId,v.id]));
   if(!a)fail(403,'Only a selected host can request exit.');
   if(v.entry_state==='checked_out')return{already:true,message:'This visit has already been checked out.'};
   if(v.entry_state!=='checked_in'||dayIST(v.entered_at)!==dayIST(new Date()))fail(409,'Exit is available only for visitors who entered today. Older visits remain Not checked out.');
   if(v.visitor_category==='vip')return finishExit(c,v,body.memberIds,a.name,'host/link');
   return requestExit(c,v,body,a.name);
  });
 }
 async function requestExit(c,v,body,actor){
  const members=(await c.query('SELECT id,name FROM visit_members WHERE visit_id=$1 AND checked_out_at IS NULL',[v.id])).rows;
  const ids=Array.isArray(body.memberIds)&&body.memberIds.length?[...new Set(body.memberIds)]:members.map(m=>m.id);
  if(ids.some(id=>!members.some(m=>m.id===id)))fail(400,'Choose only visitors who are still checked in.');
  const existing=first(await c.query("SELECT * FROM visit_passes WHERE visit_id=$1 AND purpose='exit' FOR UPDATE",[v.id]));
  if(existing&&!existing.used_at&&new Date(existing.expires_at)>new Date())return{already:true,exitPending:true,message:'Exit has already been requested. The guest and hosts have the email verification code.'};
  const code=String(randomInt(0,1000000)).padStart(6,'0'),passId=randomUUID(),expires=new Date(Math.min(Date.now()+30*60000,Date.parse(dayIST(new Date())+'T23:59:59.999+05:30')));
  await c.query("INSERT INTO visit_passes(id,visit_id,purpose,code_hash,code_sealed,expires_at,member_ids) VALUES($1,$2,'exit',$3,$4,$5,$6) ON CONFLICT(visit_id,purpose) DO UPDATE SET id=excluded.id,code_hash=excluded.code_hash,code_sealed=excluded.code_sealed,expires_at=excluded.expires_at,member_ids=excluded.member_ids,attempts=0,used_at=null,verified_at=null,verified_by=null,created_at=now()",[passId,v.id,codeHash(v.id,'exit',code,env),seal(code,env.SESSION_SECRET),expires.toISOString(),ids]);
  await audit(c,v.id,actor,'exit_requested','app',{passId,memberIds:ids});
  await notify(c,v,'exit_requested',{code,passId,expiresAt:expires.toISOString(),actor,eventId:passId,names:members.filter(m=>ids.includes(m.id)).map(m=>m.name)});
  return{exitPending:true,message:'Exit verification code emailed to the guest and hosts. Desk must confirm checkout.'};
 }
 async function deskExit(id,body,user){
  validateMemberSelection(body);
  if(body.departureAt)fail(400,'Departure uses the current time. Do not supply another date.');
  return db.transaction(async c=>{
   const v=await locked(c,id,user),actor=user.email||user.name;
   if(v.entry_state==='checked_out')return{already:true,message:'This visit has already been checked out.'};
   if(v.entry_state!=='checked_in')fail(409,'The visitor must be checked in before checkout.');
   if(Array.isArray(body.memberIds)&&body.memberIds.length){
    const selected=[...new Set(body.memberIds)],found=(await c.query('SELECT id,checked_out_at FROM visit_members WHERE visit_id=$1 AND id=ANY($2::uuid[])',[v.id,selected])).rows;
    if(found.length!==selected.length)fail(400,'Choose members of this visit only.');
    if(found.every(m=>m.checked_out_at))return{already:true,message:'These visitors were already checked out. Their original departure is retained.'};
   }
   if(dayIST(v.entered_at)!==dayIST(new Date()))fail(409,'Checkout is available only for today’s entries. This visit remains Not checked out.');
   if(v.visitor_category==='vip'||!v.phone){
    if(v.visitor_category!=='vip'&&text(body.reason||'',300).length<5)fail(400,'Record a reason for manual checkout.');
    return finishExit(c,v,body.memberIds,actor,'desk');
   }
   if(body.requestCode)return requestExit(c,v,body,actor);
   const p=first(await c.query("SELECT * FROM visit_passes WHERE visit_id=$1 AND purpose='exit' FOR UPDATE",[v.id]));
   if(!p||p.used_at||new Date(p.expires_at)<new Date())fail(409,'Ask the host or desk to request a current exit code.');
   if(p.attempts>=5)fail(429,'Exit code is locked after five incorrect attempts.');
   if(!/^\d{6}$/.test(String(body.code||''))||!same(p.code_hash,codeHash(v.id,'exit',String(body.code),env))){
    await c.query('UPDATE visit_passes SET attempts=attempts+1 WHERE id=$1',[p.id]);return{error:'Incorrect exit code.'};
   }
   const selected=body.memberIds?.length?body.memberIds:p.member_ids;
   if(selected.some(id=>!p.member_ids.includes(id)))fail(403,'This exit code does not cover those visitors.');
   const result=await finishExit(c,v,selected,actor,'desk');
   await c.query('UPDATE visit_passes SET used_at=now(),verified_at=now(),verified_by=$1 WHERE id=$2',[actor,p.id]);return result;
  }).then(result=>{if(result.error)fail(400,result.error);return result;});
 }
 async function lookupProfiles(search,user){
  allowedOffices(user);
  const term=text(search||'',100);if(term.length<3)return[];
  const suffix=/^\d{6}$/.test(term),digits=term.replace(/^\+/,'');
  const rows=(await db.query("SELECT * FROM visitor_profiles WHERE ($1 AND category='vip' AND right(phone,6)=$2) OR (NOT $1 AND (phone=$3 OR name ILIKE $4)) ORDER BY updated_at DESC LIMIT 20",[suffix,term,'+'+digits,'%'+term.replace(/[\\%_]/g,'\\$&')+'%'])).rows;
  return rows.map(p=>({id:p.id,name:p.name,email:p.email,phone:p.phone,company:p.company,designation:p.designation,category:p.category,phoneVerified:p.phone_verified,hasSavedPhoto:!!p.drive_file_id,hasPhoto:hasPermission(user,'view_photos')&&!!p.drive_file_id}));
 }
 async function profilePhoto(id,user){
  if(!isUuid(id))fail(400,'Invalid profile.');
  allowedOffices(user);const p=first(await db.query('SELECT drive_file_id,photo_name FROM visitor_profiles WHERE id=$1',[id]));
  if(!p?.drive_file_id)fail(404,'Profile photo not found.');return p;
 }
 async function deskDetail(id,user){
  requireOffice(user,(await getVisit(id)).office_location);
  const v=await getVisit(id);
  const members=(await db.query('SELECT id,name,is_lead,checked_in_at,checked_out_at,checked_out_by,checkout_recorded_at,checkout_channel,drive_file_id<>\'\' AS has_photo FROM visit_members WHERE visit_id=$1 ORDER BY is_lead DESC,name',[id])).rows;
  const passes=(await db.query('SELECT purpose,expires_at,attempts,verified_at,verified_by,used_at,member_ids FROM visit_passes WHERE visit_id=$1',[id])).rows;
  return{visit:present(v),members,passes,audit:(await db.query('SELECT at,actor,action,channel,detail FROM audit WHERE visit_id=$1 ORDER BY at',[id])).rows,approvals:(await db.query('SELECT name,roles,stage,decision,reason,decided_at FROM approvals WHERE visit_id=$1 ORDER BY stage,name',[id])).rows};
 }
 async function getVisit(id){
  if(!isUuid(id))fail(400,'Invalid visit.');
  const v=first(await db.query('SELECT * FROM visits WHERE id=$1',[id]));if(!v)fail(404,'Visit not found.');return v;
 }
 async function deskList(raw,user){
  const offices=allowedOffices(user),office=raw.office||'';
  if(office)requireOffice(user,office);
  let requested=raw.offices,states=raw.states;
  try{if(typeof requested==='string')requested=JSON.parse(requested);if(typeof states==='string')states=JSON.parse(states);}catch{fail(400,'Invalid desk filter.');}
  if(requested!==undefined&&!Array.isArray(requested))fail(400,'Invalid office selection.');
  if(requested?.some(value=>!offices.includes(value)))fail(403,'This office is outside your assigned access.');
  if(states!==undefined&&(!Array.isArray(states)||states.some(value=>!['expected','waiting_host','checked_in','checked_out','rejected'].includes(value))))fail(400,'Invalid attendance selection.');
  const search=text(raw.search||'',100),state=raw.state||'today';
  if(!['today','expected','waiting_host','checked_in','checked_out','missing','all'].includes(state))fail(400,'Choose a valid desk filter.');
  const clauses=["v.flow_version=2","v.office_location=ANY($1::text[])","concat_ws(' ',v.visitor_name,v.reference,v.phone) ILIKE $2"];
  if(state==='today')clauses.push("(v.scheduled_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date");
  else if(state==='missing')clauses.push("v.entry_state='checked_in' AND (v.entered_at AT TIME ZONE 'Asia/Kolkata')::date<(now() AT TIME ZONE 'Asia/Kolkata')::date");
  else if(state!=='all')clauses.push("v.entry_state=$3");
  const params=[office?[office]:requested?.length?requested:offices,'%'+search.replace(/[\\%_]/g,'\\$&')+'%'];
  if(!['today','missing','all'].includes(state))params.push(state);
  if(states?.length){params.push(states);clauses.push('v.entry_state=ANY($'+params.length+'::text[])');}
  const result=await db.query('SELECT v.*, (SELECT count(*)::int FROM visit_members m WHERE m.visit_id=v.id AND m.checked_in_at IS NOT NULL AND m.checked_out_at IS NULL) AS onsite_count FROM visits v WHERE '+clauses.join(' AND ')+' ORDER BY v.scheduled_at DESC LIMIT 100',params);
  const s=await settings();
  return{rows:result.rows.map(present),offices,enabled:s.visitFlowEnabled&&env.VISIT_FLOW_READY==='true',limit:100};
 }
 async function authorizeMember(id,user){
  const row=first(await db.query('SELECT v.office_location FROM visit_members m JOIN visits v ON v.id=m.visit_id WHERE m.id=$1',[id]));
  if(!row)fail(404,'Visitor not found.');requireOffice(user,row.office_location);
 }
 async function authorizeJob(id,user){
  const row=first(await db.query('SELECT v.office_location FROM jobs j JOIN visits v ON v.id=j.visit_id WHERE j.id=$1',[id]));
  if(!row)fail(404,'Notification not found.');requireOffice(user,row.office_location);
 }
 return{authorizeMember,authorizeJob,createBooking,viewFlowApproval:viewApproval,decideFlow,verifyEntry,reschedule,hostExit,deskExit,lookupProfiles,profilePhoto,deskDetail,deskList,getVisit};
}
