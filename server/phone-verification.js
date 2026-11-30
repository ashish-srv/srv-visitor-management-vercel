import {createHmac,randomInt,randomUUID} from 'node:crypto';
import {fail,isUuid,phone,text} from './domain.js';
import {same,sign} from './security.js';
export function otpReady(env){
 try{return env.OTP_ENABLED==='true'&&env.OTP_ROUTER_ISOLATED==='true'&&env.OTP_DELIVERY_SECRET?.length>=32&&new URL(env.OTP_DELIVERY_URL).protocol==='https:';}catch{return false;}
}
const hash=(id,code,env)=>createHmac('sha256',env.SESSION_SECRET).update(`visitor-otp:${id}:${code}`).digest('hex');
export function makePhoneStore(db,env){
 const first=r=>r.rows[0];
 return {
  async startPhoneVerification(body,send=fetch){
   if(!otpReady(env))fail(503,'WhatsApp verification is unavailable. Please ask reception to register your visit.');
   const number=phone(body.phone),requestKey=body.requestKey;
   if(!number||!isUuid(requestKey)||body.consent!==true)fail(400,'Enter a mobile number and agree to receive its verification code.');
   const id=randomUUID(),code=String(randomInt(0,1000000)).padStart(6,'0');
   await db.transaction(async client=>{
    await client.query('SELECT id FROM settings WHERE id=true FOR UPDATE');
    const declined=first(await client.query("SELECT id FROM visitor_otp WHERE phone=$1 AND request_key=$2 AND delivery='declined' LIMIT 1",[number,requestKey]));
    if(declined)fail(409,'Verification was declined for this registration. Please ask reception for assistance.');
    const recent=first(await client.query("SELECT count(*)::int AS count,max(created_at) AS latest FROM visitor_otp WHERE phone=$1 AND created_at>now()-interval '24 hours'",[number]));
    if(recent.latest&&Date.now()-new Date(recent.latest).getTime()<60000)fail(429,'Wait 60 seconds before requesting another code.');
    if(recent.count>=10)fail(429,'Too many verification requests. Try again later or ask reception to register your visit.');
    await client.query('UPDATE visitor_otp SET cancelled_at=now() WHERE phone=$1 AND consumed_at IS NULL AND cancelled_at IS NULL',[number]);
    await client.query("INSERT INTO visitor_otp(id,phone,request_key,code_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '5 minutes')",[id,number,requestKey,hash(id,code,env)]);
   });
   let accepted=false,providerId='';
   try{
    const r=await send(env.OTP_DELIVERY_URL,{method:'POST',headers:{'content-type':'application/json','x-visitor-otp-secret':env.OTP_DELIVERY_SECRET},body:JSON.stringify({challengeId:id,phone:number.replace(/^\+/,''),code,template:'reception_phone_verification',language:'en',expiresInSeconds:300,deliveryTtlSeconds:300}),redirect:'error',signal:AbortSignal.timeout(8000)});
    if(r.ok){const response=await r.json();providerId=String(response.messageId||'').slice(0,300);accepted=response.accepted===true&&!!providerId;}
   }catch{}
   // No code is persisted or added to the existing notification queue.
   await db.query('UPDATE visitor_otp SET delivery=$1,provider_id=$2 WHERE id=$3',[accepted?'sent':'failed',providerId,id]);
   if(!accepted)fail(502,'The verification code could not be delivered. Try again after a minute or ask reception for assistance.');
   const saved=(await db.query('SELECT expires_at FROM visitor_otp WHERE id=$1',[id])).rows[0];
   return {challengeId:id,expiresAt:new Date(saved.expires_at).toISOString(),resendAfter:60};
  },
  async verifyPhone(body){
   if(!otpReady(env))fail(503,'WhatsApp verification is not enabled.');
   if(!isUuid(body.challengeId)||!isUuid(body.requestKey)||!/^\d{6}$/.test(String(body.code||'')))fail(400,'Enter the six-digit code.');
   const number=phone(body.phone);
   const result=await db.transaction(async client=>{
    const row=first(await client.query('SELECT * FROM visitor_otp WHERE id=$1 FOR UPDATE',[body.challengeId]));
    if(!row||row.phone!==number||row.request_key!==body.requestKey||row.delivery!=='sent'||row.cancelled_at||row.consumed_at||row.verified_at||new Date(row.expires_at)<new Date()||row.attempts>=5)return {error:'Code is invalid, expired or already used. Request a new code.'};
    await client.query('UPDATE visitor_otp SET attempts=attempts+1 WHERE id=$1',[row.id]);
    if(!same(row.code_hash,hash(row.id,String(body.code),env)))return{error:'Incorrect code. Please try again.'};
    await client.query('UPDATE visitor_otp SET verified_at=now() WHERE id=$1',[row.id]);
    return{id:row.id};
   });
   if(result.error)fail(400,result.error);
   const saved=first(await db.query('SELECT id AS "profileId",name,email,company,designation,drive_file_id<>\'\' AS "hasPhoto" FROM visitor_profiles WHERE phone=$1 ORDER BY phone_verified DESC,updated_at DESC LIMIT 1',[number]));
   const profile=saved||first(await db.query("SELECT visitor_name AS name,email,company,designation FROM visits WHERE phone=$1 ORDER BY created_at DESC LIMIT 1",[number]))||null;
   return {proof:sign({purpose:'phone_verified',id:result.id,phone:number,requestKey:body.requestKey,exp:Date.now()+1800000},env.SESSION_SECRET),profile};
  },
  async cancelPhoneVerification(body){
   const number=phone(body.phone),messageId=text(body.messageId||'',300);
   if(!number||!messageId)fail(400,'A sender number and original OTP message ID are required.');
   const result=await db.query("UPDATE visitor_otp SET cancelled_at=coalesce(cancelled_at,now()),delivery='declined' WHERE phone=$1 AND provider_id=$2 AND consumed_at IS NULL RETURNING id",[number,messageId]);
   return {cancelled:!!result.rows.length};
  }
 };
}
