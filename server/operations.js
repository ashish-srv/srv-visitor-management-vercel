import {dayIST} from '../src/visit-flow.js';
import {randomUUID} from 'node:crypto';
import {fail,isUuid,text} from './domain.js';
import {sign,verify} from './security.js';
export const mirrorVisit=(client,id)=>client.query(`INSERT INTO sheet_outbox(visit_id) VALUES($1) ON CONFLICT(visit_id) DO UPDATE SET generation=sheet_outbox.generation+1,updated_at=now(),retry_after=null`,[id]);
export function checkoutToken(approval,visit,env){
 return sign({purpose:'checkout',visitId:visit.id,approverId:approval.id,exp:new Date(visit.created_at).getTime()+30*86400000},env.SESSION_SECRET);
}
export const checkoutLink=(a,v,env)=>env.APP_URL.replace(/\/$/,'')+'/checkout#'+new URLSearchParams({token:checkoutToken(a,v,env)});
export async function registerMembers(client,visit,input,context,env){
 let verified=false,verifiedAt=null;
 if(context.phoneRequired&&!context.staff){
  if(!context.otpActive)fail(503,'Phone verification is temporarily unavailable. Please ask reception to register your visit.');
  if(!input.verificationProof)fail(403,'Verify your mobile number before submitting your visit.');
 }
 if(input.verificationProof){
  const proof=verify(input.verificationProof,env.SESSION_SECRET,'phone_verified');
  if(proof.phone!==input.phone||proof.requestKey!==input.requestKey)fail(403,'Verify the mobile number used for this registration.');
  const result=await client.query(`UPDATE visitor_otp SET consumed_at=now() WHERE id=$1 AND phone=$2 AND request_key=$3 AND verified_at IS NOT NULL AND cancelled_at IS NULL AND consumed_at IS NULL AND verified_at>now()-interval '30 minutes' RETURNING id,verified_at`,[proof.id,input.phone,input.requestKey]);
  if(!result.rows.length)fail(403,'Phone verification expired or was already used. Verify again.');
  verified=true;verifiedAt=result.rows[0].verified_at;
 }
 if(context.staff&&context.otpActive&&!verified&&!context.trustedProfile&&input.unverifiedReason.length<5)fail(400,'Reception must record why the visitor is unverified.');
 if(context.enforceConsent&&(!input.company||!input.designation))fail(400,'Complete company name and visitor designation.');
 if(context.enforceConsent&&!input.privacyConsent)fail(400,'Please acknowledge how your visitor details and photos will be used.');
 const members=[{id:input.requestKey,name:input.name},...input.members];
 if(input.photoIds.length>20||input.photoIds.some(id=>!isUuid(id)))fail(400,'Invalid photo references.');
 const uploads=(await client.query("SELECT * FROM visitor_uploads WHERE request_key=$1 AND id=ANY($2::uuid[]) AND visit_id IS NULL AND created_at>now()-interval '1 day' FOR UPDATE",[input.requestKey,input.photoIds])).rows;
 if(uploads.length!==new Set(input.photoIds).size)fail(403,'A photo is unavailable. Please capture it again.');
 if(context.selfiesRequired&&members.some((m,i)=>!(i===0&&context.savedLeadPhoto?.fileId)&&!uploads.some(u=>u.member_id===m.id&&u.visitor_name===m.name)))fail(400,'Capture a selfie for every visitor, including the lead.');
 if(uploads.some(u=>!members.some(m=>m.id===u.member_id&&m.name===u.visitor_name)))fail(400,'A visitor name changed. Capture that visitor photo again.');
 for(let i=0;i<members.length;i++){
  const m=members[i],photo=uploads.find(u=>u.member_id===m.id);
  await client.query(`INSERT INTO visit_members(id,visit_id,name,is_lead,drive_file_id,photo_name,checked_in_at) VALUES($1,$2,$3,$4,$5,$6,$7)`,[m.id,visit.id,m.name,i===0,photo?.file_id||(i===0?context.savedLeadPhoto?.fileId:'')||'',photo?.file_name||(i===0?context.savedLeadPhoto?.name:'')||'',visit.flow_version===2?null:visit.created_at]);
 }
 if(uploads.length)await client.query('UPDATE visitor_uploads SET visit_id=$1 WHERE id=ANY($2::uuid[])',[visit.id,uploads.map(u=>u.id)]);
 await client.query(`UPDATE visits SET verification_status=$1,registered_by=$2,phone_verified_at=$4 WHERE id=$3`,[verified?'verified':'unverified',context.actor||'Guest',visit.id,verifiedAt]);
 await mirrorVisit(client,visit.id);
 return verified;
}
export function makeOperationsStore(db,env,audit,queue){
 const q=(sql,p)=>db.query(sql,p),first=r=>r.rows[0];
 async function checkoutView(claim,client=db){
  const visit=first(await client.query('SELECT id,reference,visitor_name,office_location,group_size,created_at,status,flow_version,visitor_category,entry_state,entered_at FROM visits WHERE id=$1',[claim.visitId]));
  if(!visit)fail(410,'Visit not found.');
  let host;
  if(claim.approverId){
   host=first(await client.query("SELECT name,roles FROM approvals WHERE id=$1 AND visit_id=$2",[claim.approverId,visit.id]));
   if(!host?.roles.includes('poc'))fail(403,'Only a selected host can use this checkout link.');
  }
  const members=(await client.query('SELECT id,name,is_lead,checked_in_at,checked_out_at,checkout_recorded_at,checked_out_by,checkout_channel FROM visit_members WHERE visit_id=$1 ORDER BY is_lead DESC,name,id',[visit.id])).rows;
  return {visit,members,host:host?.name||'',complete:members.every(m=>m.checked_out_at),message:members.every(m=>m.checked_out_at)?'This visit has already been checked out.':''};
 }
 return {
  checkoutView,
  async checkout(claim,body,staffActor){
   return db.transaction(async client=>{
    await client.query('SELECT id FROM visits WHERE id=$1 FOR UPDATE',[claim.visitId]);
    const state=await checkoutView(claim,client),actor=staffActor||state.host,channel=staffActor?'reception':'host/link';
    if(!actor)fail(403,'Sign in as reception or use your personal host checkout link.');
    if(state.complete)return{...state,already:true};
    if(!Array.isArray(body.memberIds)||!body.memberIds.length||body.memberIds.some(id=>!isUuid(id)))fail(400,'Select at least one visitor to check out.');
    if(body.memberIds.some(id=>!state.members.some(m=>m.id===id)))fail(400,'Choose members from this visit only.');
    const recorded=new Date(),departure=body.departureAt?new Date(body.departureAt):recorded;
    if(!Number.isFinite(departure.getTime()))fail(400,'Departure date and time is invalid.');
    if(dayIST(state.visit.created_at)!==dayIST(recorded)||body.departureAt&&dayIST(departure)!==dayIST(recorded))fail(400,'Departure can only be recorded for today. This older visit remains Not checked out.');
    if(!Number.isFinite(departure.getTime())||departure>recorded||departure<new Date(state.visit.created_at))fail(400,'Departure must be between check-in and the current time.');
    const changed=(await client.query(`UPDATE visit_members SET checked_out_at=$1,checkout_recorded_at=now(),checked_out_by=$2,checkout_channel=$3 WHERE visit_id=$4 AND id=ANY($5::uuid[]) AND checked_out_at IS NULL RETURNING id,name`,[departure.toISOString(),actor,channel,claim.visitId,body.memberIds])).rows;
    if(changed.length){
     await audit(client,claim.visitId,actor,'visitors_checked_out',channel,{members:changed,departureAt:departure.toISOString(),recordedAt:recorded.toISOString()});
     await mirrorVisit(client,claim.visitId);
     const visit=first(await client.query('SELECT * FROM visits WHERE id=$1',[claim.visitId]));
     const approvals=(await client.query('SELECT * FROM approvals WHERE visit_id=$1',[claim.visitId])).rows;
     // Email delivery uses the current worker contract. WhatsApp checkout templates come in the workflow phase.
     await queue(client,{...visit,checkout:{members:changed,actor,departureAt:departure.toISOString(),eventId:randomUUID()}},approvals,visit.settings_snapshot,'checkout');
    }
    return {...await checkoutView(claim,client),already:!changed.length,message:changed.length?'Checkout recorded. Other links now show who recorded the departure.':'These visitors were already checked out. Their recorded departure has been preserved.'};
   });
  },
  async membersFor(ids){if(!ids.length)return[];return(await q(`SELECT m.*,v.reference,v.office_location FROM visit_members m JOIN visits v ON v.id=m.visit_id WHERE m.visit_id=ANY($1::uuid[]) ORDER BY v.created_at,m.is_lead DESC,m.name`,[ids])).rows;},
  async visitorPhoto(id){const row=first(await q('SELECT drive_file_id,photo_name FROM visit_members WHERE id=$1',[id]));if(!row?.drive_file_id)fail(404,'Photo not found.');return row;},
  async queueMirrorBackfill(){await q('INSERT INTO sheet_outbox(visit_id) SELECT id FROM visits ON CONFLICT(visit_id) DO UPDATE SET generation=sheet_outbox.generation+1,retry_after=null');return{queued:true};}
 };
}
