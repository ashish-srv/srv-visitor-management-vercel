import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {OAuth2Client} from 'google-auth-library';
import sharp from 'sharp';
import {fail,isUuid,text,sheetText} from './domain.js';
import {sign,verify,same} from './security.js';
import {fileConfirmedGuestPhotos} from './guest-photo-folders.js';
import {VISITOR_PHOTO_DATA_LIMIT} from './upload-limits.js';
const scope='https://www.googleapis.com/auth/drive.file';
const historySheetTitle='Visitors';
const historyColumnCount=36;
export function storageSettings(env){return {clientId:env.GOOGLE_STORAGE_CLIENT_ID||env.GOOGLE_CLIENT_ID,clientSecret:env.GOOGLE_STORAGE_CLIENT_SECRET||env.GOOGLE_CLIENT_SECRET,redirectUri:env.APP_URL.replace(/\/$/,'')+'/api/storage/google/callback'};}
export function seal(value,secret){const iv=randomBytes(12),key=createHash('sha256').update('visitor-google:'+secret).digest(),cipher=createCipheriv('aes-256-gcm',key,iv);const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');}
export function unseal(value,secret){const b=Buffer.from(value,'base64url'),cipher=createDecipheriv('aes-256-gcm',createHash('sha256').update('visitor-google:'+secret).digest(),b.subarray(0,12));cipher.setAuthTag(b.subarray(12,28));return Buffer.concat([cipher.update(b.subarray(28)),cipher.final()]).toString();}
const stateCookie=(value,maxAge)=>`srv_storage_state=${value}; Path=/api/storage/google; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
export const expiredStorageCookie=()=>stateCookie('',0);
export function createGoogleStorage(db,env,dependencies={}){
 const first=r=>r.rows[0],fetcher=dependencies.fetch||fetch;
 const client=()=>{const s=storageSettings(env);if(!s.clientId||!s.clientSecret)fail(503,'Configure a Google OAuth client before connecting My Drive.');return dependencies.storageClientFactory?dependencies.storageClientFactory(s):new OAuth2Client(s.clientId,s.clientSecret,s.redirectUri);};
 const connection=async()=>first(await db.query('SELECT * FROM google_storage WHERE id=true'));
 async function access(row){const c=client();try{c.setCredentials({refresh_token:unseal(row.refresh_token,env.SESSION_SECRET)});const token=await c.getAccessToken();if(!token.token)throw new Error();return token.token;}catch{fail(503,'Reconnect Google storage in Manage. The Google authorization is unavailable.');}}
 async function google(token,path,options={}){
  const requestTimeout=AbortSignal.timeout(8000);
  const signal=options.signal?AbortSignal.any([requestTimeout,options.signal]):requestTimeout;
  const r=await fetcher('https://'+path,{...options,headers:{authorization:'Bearer '+token,...options.headers},signal,redirect:'error'});
  if(!r.ok){
   const error=new Error(`Google storage request failed (HTTP ${r.status}). Check APIs, access and storage quota, then retry.`);
   error.status=502;
   error.providerStatus=r.status;
   throw error;
  }
  return options.binary?Buffer.from(await r.arrayBuffer()):r.status===204?{}:r.json();
 }
 const jsonOptions=body=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 async function createFile(token,body){return google(token,'www.googleapis.com/drive/v3/files?fields=id',jsonOptions(body));}
 async function initialize(token,previous){
  if(previous)return{folderId:previous.folder_id,sheetId:previous.sheet_id};
  const folder=await createFile(token,{name:'SRV Visitor Management',mimeType:'application/vnd.google-apps.folder'});
  const sheet=await createFile(token,{name:'SRV Visitor History',mimeType:'application/vnd.google-apps.spreadsheet',parents:[folder.id]});
  // Sharing is never changed by this app: these files inherit only the owner's folder access.
  const meta=await google(token,`sheets.googleapis.com/v4/spreadsheets/${sheet.id}?fields=sheets.properties`);
  const properties=meta.sheets?.[0]?.properties;
  const gridProperties={columnCount:Math.max(properties?.gridProperties?.columnCount||0,historyColumnCount)};
  const requests=properties
   ? [{updateSheetProperties:{properties:{sheetId:properties.sheetId,title:historySheetTitle,gridProperties},fields:'title,gridProperties.columnCount'}}]
   : [{addSheet:{properties:{title:historySheetTitle,gridProperties:{rowCount:1000,...gridProperties}}}}];
  await google(token,`sheets.googleapis.com/v4/spreadsheets/${sheet.id}:batchUpdate`,jsonOptions({requests}));
  return {folderId:folder.id,sheetId:sheet.id};
 }
 async function ensureRowCapacity(token,spreadsheetId,lastRow){
  const path='sheets.googleapis.com/v4/spreadsheets/'+spreadsheetId;
  const meta=await google(token,path+'?fields=sheets.properties');
  const sheet=meta.sheets?.find(item=>item.properties.title===historySheetTitle)?.properties;
  if(!sheet)fail(502,'The Visitors tab is missing from the history Sheet.');
  const requests=[];
  if((sheet.gridProperties.columnCount||0)<historyColumnCount)requests.push({appendDimension:{sheetId:sheet.sheetId,dimension:'COLUMNS',length:historyColumnCount-(sheet.gridProperties.columnCount||0)}});
  if(sheet.gridProperties.rowCount<lastRow)requests.push({appendDimension:{sheetId:sheet.sheetId,dimension:'ROWS',length:Math.ceil((lastRow-sheet.gridProperties.rowCount)/1000)*1000}});
  if(requests.length)await google(token,path+':batchUpdate',jsonOptions({requests}));
 }
 async function removeAbandoned(token){
  // Keep the row locked until Drive confirms deletion so registration cannot claim it concurrently.
  await db.transaction(async client=>{
   const upload=first(await client.query("SELECT id,file_id FROM visitor_uploads WHERE visit_id IS NULL AND created_at<now()-interval '1 day' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED"));
   if(!upload)return;
   try{await google(token,`www.googleapis.com/drive/v3/files/${upload.file_id}`,{method:'DELETE'});}catch(error){if(!error.message.includes('HTTP 404'))return;}
   await client.query('DELETE FROM visitor_uploads WHERE id=$1',[upload.id]);
  });
 }

 return {
  async status(){const r=await connection(),s=storageSettings(env),out=first(await db.query('SELECT count(*) FILTER(WHERE generation>synced_generation)::int AS pending,max(error) FILTER(WHERE error<>\'\') AS error FROM sheet_outbox'));return{configured:!!(s.clientId&&s.clientSecret),connected:!!r,owner:r?.owner_email||'',folderId:r?.folder_id||'',sheetId:r?.sheet_id||'',pending:out.pending,lastError:out.error||'',callback:s.redirectUri};},
  async start(operator){const c=client(),pkce=await c.generateCodeVerifierAsync(),state=randomBytes(24).toString('hex'),nonce=randomBytes(24).toString('hex');return{url:c.generateAuthUrl({scope:[scope,'openid','email'],access_type:'offline',prompt:'consent',state,nonce,code_challenge:pkce.codeChallenge,code_challenge_method:'S256'}),cookie:stateCookie(sign({purpose:'storage_oauth',state,nonce,verifier:pkce.codeVerifier,operator,exp:Date.now()+600000},env.SESSION_SECRET),600)};},
  async callback(request){
   const url=new URL(request.url),value=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('srv_storage_state='));
   const claim=verify(value?.slice('srv_storage_state='.length),env.SESSION_SECRET,'storage_oauth');
   if(!same(url.searchParams.get('state'),claim.state)||!url.searchParams.get('code'))fail(401,'Google storage connection expired. Start again.');
   if(claim.operator?.userId){
    const operator=first(await db.query("SELECT id FROM app_users WHERE id=$1 AND active=true AND role='super_admin' AND google_sub=$2",[claim.operator.userId,claim.operator.sub]));
    if(!operator)fail(403,'Super Admin access is no longer active.');
   }else if(env.DISABLE_PASSWORD_LOGIN==='true')fail(403,'Password recovery access is disabled.');
   const c=client(),{tokens}=await c.getToken({code:url.searchParams.get('code'),codeVerifier:claim.verifier,redirect_uri:storageSettings(env).redirectUri});
   const ticket=await c.verifyIdToken({idToken:tokens.id_token,audience:storageSettings(env).clientId}),identity=ticket.getPayload();
   if(!identity?.email||identity.email_verified!==true||!same(identity.nonce,claim.nonce)||!tokens.access_token||!String(tokens.scope||'').split(' ').includes(scope))fail(403,'Google storage permissions could not be verified.');
   const previous=await connection();if(previous&&previous.owner_email!==identity.email.toLowerCase())fail(409,'Reconnect the same Drive owner to preserve access to existing photos.');
   const refresh=tokens.refresh_token||(previous?unseal(previous.refresh_token,env.SESSION_SECRET):'');if(!refresh)fail(400,'Google did not grant offline access. Reconnect and grant access.');
   const ids=await initialize(tokens.access_token,previous);
   await db.query(`INSERT INTO google_storage(id,refresh_token,folder_id,sheet_id,owner_email) VALUES(true,$1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET refresh_token=excluded.refresh_token,owner_email=excluded.owner_email,connected_at=now()`,[seal(refresh,env.SESSION_SECRET),ids.folderId,ids.sheetId,identity.email.toLowerCase()]);
   await db.query('INSERT INTO audit(id,actor,action,channel,detail) VALUES($1,$2,\'google_storage_connected\',\'app\',$3::jsonb)',[randomUUID(),claim.operator?.actor||'Super Admin',JSON.stringify({owner:identity.email.toLowerCase()})]);
   return{connected:true};
  },
  async upload(body,claim){
   const name=text(body.name,100);if(!isUuid(body.memberId)||!name||typeof body.photoData!=='string'||body.photoData.length>VISITOR_PHOTO_DATA_LIMIT)fail(400,'Choose a valid visitor photo.');
   const match=body.photoData.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);if(!match)fail(400,'Use a JPG, PNG or WebP photo.');
   let image;try{
    const photo=sharp(Buffer.from(match[2],'base64'),{limitInputPixels:25000000}).rotate().resize(640,640,{fit:'inside',withoutEnlargement:true}).flatten({background:'#fff'});
    for(const quality of [75,60,45,30]){image=await photo.clone().webp({quality}).toBuffer();if(image.length<=200000)break;}
   }catch{fail(400,'That photo could not be read.');}
   if(image.length>200000)fail(400,'Photo is too large after compression. Choose a smaller photo.');
   const r=await connection();if(!r)fail(503,'Connect Google My Drive before capturing visitor selfies.');
   const token=await access(r),id=randomUUID(),fileName=`${name.replace(/[\x00-\x1f/\\]/g,'_')}_VIS-${claim.requestKey.replaceAll('-','').slice(0,12).toUpperCase()}_${body.memberId}.webp`;
   const count=first(await db.query('SELECT count(*)::int AS count FROM visitor_uploads WHERE request_key=$1',[claim.requestKey]));
   if(count.count>=20&&!first(await db.query('SELECT id FROM visitor_uploads WHERE request_key=$1 AND member_id=$2',[claim.requestKey,body.memberId])))fail(400,'A registration supports at most 20 photos.');
   const boundary='srv'+randomBytes(12).toString('hex'),metadata={name:fileName,parents:[r.folder_id],appProperties:{visitorUpload:id}};
   const payload=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: image/webp\r\n\r\n`),image,Buffer.from(`\r\n--${boundary}--`)]);
   const file=await google(token,'www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',headers:{'content-type':`multipart/related; boundary=${boundary}`},body:payload});
   try{
    const saved=await db.transaction(async c=>{
     await c.query('SELECT id FROM settings WHERE id=true FOR UPDATE');
     const count=first(await c.query('SELECT count(*)::int AS count FROM visitor_uploads WHERE request_key=$1',[claim.requestKey]));
     const old=first(await c.query('SELECT * FROM visitor_uploads WHERE request_key=$1 AND member_id=$2 FOR UPDATE',[claim.requestKey,body.memberId]));
     if(!old&&count.count>=20)fail(400,'A registration supports at most 20 photos.');
     if(old?.visit_id)fail(409,'This registration was already submitted.');
     const row=first(await c.query(`INSERT INTO visitor_uploads(id,request_key,member_id,visitor_name,file_id,file_name,filing_pending) VALUES($1,$2,$3,$4,$5,$6,true) ON CONFLICT(request_key,member_id) DO UPDATE SET id=excluded.id,visitor_name=excluded.visitor_name,file_id=excluded.file_id,file_name=excluded.file_name,created_at=now(),filing_pending=true,filing_retry_after=null RETURNING id`,[id,claim.requestKey,body.memberId,name,file.id,fileName]));
     return{row,old};
    });
    if(saved.old)try{await google(token,`www.googleapis.com/drive/v3/files/${saved.old.file_id}`,{method:'DELETE'});}catch{}
    return {id:saved.row.id,name,size:image.length};
   }catch(error){try{await google(token,`www.googleapis.com/drive/v3/files/${file.id}`,{method:'DELETE'});}catch{}throw error;}
  },
  async photo(fileId){if(!/^[\w-]+$/.test(fileId))fail(404,'Photo not found.');const r=await connection();if(!r)fail(503,'Reconnect Google storage.');return google(await access(r),`www.googleapis.com/drive/v3/files/${fileId}?alt=media`,{binary:true});},
  async fileGuestPhotos(){
   return fileConfirmedGuestPhotos(db,async()=>{
    const storage=await connection();
    if(!storage)return null;
    const token=await access(storage);
    return {
     rootId:storage.folder_id,
     request:(path,options)=>google(token,path,options)
    };
   });
  },
  async sync(limit=25){
   const r=await connection();if(!r)return{synced:0,connected:false};
   const lease=randomUUID(),lock=first(await db.query(`INSERT INTO integration_locks(name,token,expires_at) VALUES('sheets',$1,now()+interval '45 seconds') ON CONFLICT(name) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at WHERE integration_locks.expires_at<now() RETURNING token`,[lease]));
   if(!lock)return{synced:0,busy:true};
   let synced=0;
   try{
    const token=await access(r),rows=(await db.query('SELECT visit_id,generation FROM sheet_outbox WHERE generation>synced_generation AND (retry_after IS NULL OR retry_after<now()) ORDER BY updated_at LIMIT $1',[limit])).rows;
    if(!rows.length){await removeAbandoned(token);return{synced:0};}
    const base=`sheets.googleapis.com/v4/spreadsheets/${r.sheet_id}/values/`;
    // Row identity is permanent member UUID. Re-read IDs on retries; writes use RAW, never formulas.
    const known=await google(token,base+encodeURIComponent('Visitors!A:A'));
    const indices=new Map((known.values||[]).slice(1).map((v,i)=>[v[0],i+2]));let next=(known.values||[]).length+1;next=Math.max(next,2);
    const data=[{range:'Visitors!A1:AJ1',values:[['Member ID','Visit reference','Visitor name','Lead visitor','Office','Company','Designation','People','Registered at (ISO)','Email','Phone','Hosts','Purpose','Approval','Decision by','Decision at (ISO)','Phone verification','Privacy acknowledgment','WhatsApp consent','Drive file ID','Photo name','Departure (ISO)','Checkout recorded at (ISO)','Checked out by','Checkout channel','Host responses','Decision reasons','Phone verified at (ISO)','Visitor category','Profile ID','Original schedule (ISO)','Current schedule (ISO)','Entry status','Actual entry (ISO)','Entry verified by','Entry verified at (ISO)']]}];
    const responses=(await db.query('SELECT visit_id,name,decision,reason,decided_at,stage FROM approvals WHERE visit_id=ANY($1::uuid[]) AND \'poc\'=ANY(roles)',[rows.map(r=>r.visit_id)])).rows;
    for(const job of rows){
     const visit=first(await db.query('SELECT * FROM visits WHERE id=$1',[job.visit_id]));
     const members=(await db.query('SELECT * FROM visit_members WHERE visit_id=$1 ORDER BY is_lead DESC,name',[job.visit_id])).rows;
     for(const m of members){let row=indices.get(m.id);if(!row){row=next++;indices.set(m.id,row);}data.push({range:`Visitors!A${row}:AJ${row}`,values:[[m.id,visit.reference,m.name,m.is_lead?'Yes':'No',visit.office_location,visit.company,visit.designation,visit.group_size,new Date(visit.created_at).toISOString(),m.is_lead?visit.email:'',m.is_lead?visit.phone:'',visit.requested_names.join('; '),visit.purpose,visit.status,visit.finalized_by||'',visit.finalized_at?new Date(visit.finalized_at).toISOString():'',m.is_lead?visit.verification_status:'not verified',visit.privacy_consent?'Yes':'No',visit.whatsapp_consent?'Yes':'No',m.drive_file_id,m.photo_name,m.checked_out_at?new Date(m.checked_out_at).toISOString():'',m.checkout_recorded_at?new Date(m.checkout_recorded_at).toISOString():'',m.checked_out_by||'',m.checkout_channel||'',responses.filter(a=>a.visit_id===visit.id).map(a=>`${a.name} (${a.stage}): ${a.decision}`).join('; '),responses.filter(a=>a.visit_id===visit.id&&a.reason).map(a=>`${a.name} (${a.stage}): ${a.reason}`).join('; '),m.is_lead&&visit.phone_verified_at?new Date(visit.phone_verified_at).toISOString():'',visit.visitor_category||'regular',visit.profile_id||'',visit.original_scheduled_at?new Date(visit.original_scheduled_at).toISOString():'',visit.scheduled_at?new Date(visit.scheduled_at).toISOString():'',visit.entry_state||'legacy',m.checked_in_at?new Date(m.checked_in_at).toISOString():'',visit.entry_verified_by||'',visit.entry_verified_at?new Date(visit.entry_verified_at).toISOString():''].map(sheetText)]});}
    }
    try{
     await ensureRowCapacity(token,r.sheet_id,next-1);
     await google(token,`sheets.googleapis.com/v4/spreadsheets/${r.sheet_id}/values:batchUpdate`,jsonOptions({valueInputOption:'RAW',data}));
     for(const job of rows){await db.query('UPDATE sheet_outbox SET synced_generation=$1,error=\'\',retry_after=null WHERE visit_id=$2',[job.generation,job.visit_id]);synced++;}
    }catch{for(const job of rows)await db.query("UPDATE sheet_outbox SET error='Google Sheet copy needs a retry. Check the storage connection and APIs.',retry_after=now()+interval '5 minutes' WHERE visit_id=$1",[job.visit_id]);return{synced:0,retry:true};}
    await removeAbandoned(token);
    return{synced};
   }catch{await db.query("UPDATE sheet_outbox SET error='Google storage could not be reached. Check the connection and APIs, then retry.',retry_after=now()+interval '5 minutes' WHERE generation>synced_generation");return{synced,retry:true};}
   finally{await db.query("UPDATE integration_locks SET expires_at=now() WHERE name='sheets' AND token=$1",[lease]);}
  }
 };
}
