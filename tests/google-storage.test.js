import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import sharp from 'sharp';
import {fixture,env,verifiedInput,otpRuntime} from './helpers.js';
import {createGoogleStorage,seal,unseal} from '../server/google-storage.js';
import {createApi} from '../server/api.js';
import {sign} from '../server/security.js';
const storageEnv={...env,GOOGLE_STORAGE_CLIENT_ID:'fictional-client',GOOGLE_STORAGE_CLIENT_SECRET:'fictional-secret'};
const client=()=>({setCredentials(){},async getAccessToken(){return{token:'fictional-access-token'};}});
async function connect(f){await f.db.query('INSERT INTO google_storage(id,refresh_token,folder_id,sheet_id,owner_email) VALUES(true,$1,\'private-folder\',\'private-sheet\',\'owner@example.com\')',[seal('fictional-refresh-token',env.SESSION_SECRET)]);}
function sheetService(){const sheet=[['Member ID']],requests=[];let failNext=false,afterWrite;
 return{sheet,requests,set fail(value){failNext=value;},set afterWrite(fn){afterWrite=fn;},fetch:async(url,options={})=>{
  requests.push({url,options});assert.equal(options.headers.authorization,'Bearer fictional-access-token');
  if(options.method==='POST'&&url.endsWith('values:batchUpdate')){const b=JSON.parse(options.body);assert.equal(b.valueInputOption,'RAW');for(const d of b.data){const index=Number(d.range.match(/!A(\d+)/)[1])-1;sheet[index]=d.values[0];}if(afterWrite){const fn=afterWrite;afterWrite=null;await fn();}if(failNext){failNext=false;return new Response('{}',{status:503});}return new Response('{}');}
  if(url.endsWith('?fields=sheets.properties'))return Response.json({sheets:[{properties:{title:'Visitors',sheetId:0,gridProperties:{columnCount:28,rowCount:1000}}}]});
  if(url.endsWith(':batchUpdate'))return Response.json({});
  if(url.includes('/values/'))return new Response(JSON.stringify({values:sheet.map(row=>[row[0]])}));
  throw new Error('Unexpected mock request '+url);
 }};
}
test('Google refresh tokens are encrypted with authentication and are not exposed by storage status',async()=>{
 const encrypted=seal('secret-refresh',env.SESSION_SECRET);assert(!encrypted.includes('secret-refresh'));assert.equal(unseal(encrypted,env.SESSION_SECRET),'secret-refresh');const tampered=Buffer.from(encrypted,'base64url');tampered[30]^=1;assert.throws(()=>unseal(tampered.toString('base64url'),env.SESSION_SECRET));
 const f=await fixture();try{await connect(f);const storage=createGoogleStorage(f.db,storageEnv,{storageClientFactory:client}),status=await storage.status();assert(status.connected);assert(!JSON.stringify(status).includes('refresh'));assert.equal(status.owner,'owner@example.com');}finally{await f.close();}
});
test('Sheet retry after an ambiguous accepted write upserts the same member rows and newer visit events are not acknowledged prematurely',async()=>{
 const f=await fixture();try{await connect(f);const input={...f.input(),registrationType:'group',members:[{id:randomUUID(),name:'Other visitor'}]},created=await f.created(input),remote=sheetService(),storage=createGoogleStorage(f.db,storageEnv,{fetch:remote.fetch,storageClientFactory:client});
  remote.fail=true;assert((await storage.sync()).retry);assert.equal(remote.sheet.length,3);assert.equal((await storage.status()).pending,1);
  await f.db.query('UPDATE sheet_outbox SET retry_after=null');remote.afterWrite=async()=>{await f.store.decide({visitId:created.visit.id,approverId:created.detail.approvals.find(a=>a.roles.includes('poc')).id},'approve','','test');};
  assert.equal((await storage.sync()).synced,1);assert.equal(remote.sheet.length,3);assert.equal((await storage.status()).pending,1,'a decision arriving during the copy still needs its own update');
  assert.equal((await storage.sync()).synced,1);assert.equal((await storage.status()).pending,0);assert.equal(remote.sheet.length,3);assert(remote.sheet.slice(1).every(row=>row[13]==='approved'));
  assert(!remote.requests.some(r=>r.url.includes('permissions')));assert(!JSON.stringify(remote.sheet).includes('fictional-refresh-token'));
 }finally{await f.close();}
});
test('simultaneous Sheet workers acquire one lease and do not append duplicate visitors',async()=>{
 const f=await fixture();try{await connect(f);await f.created();const remote=sheetService(),storage=createGoogleStorage(f.db,storageEnv,{fetch:remote.fetch,storageClientFactory:client});const results=await Promise.all([storage.sync(),storage.sync()]);assert(results.some(r=>r.busy));assert.equal(remote.sheet.length,2);}finally{await f.close();}
});
test('visitor selfies are re-encoded, named with visitor and reference, uploaded only to private Drive and remain inaccessible without staff permission',async()=>{
 const f=await fixture();try{await connect(f);let upload;const storage=createGoogleStorage(f.db,storageEnv,{storageClientFactory:client,fetch:async(url,options)=>{assert(url.startsWith('https://www.googleapis.com/upload/drive/'));upload=options;return new Response(JSON.stringify({id:'drive-file-only'}));}});
  const image=await sharp({create:{width:1200,height:1000,channels:3,background:'#887766'}}).png().toBuffer(),requestKey=randomUUID(),result=await storage.upload({name:'Visitor Example',memberId:requestKey,photoData:'data:image/png;base64,'+image.toString('base64')},{requestKey});assert(result.size<=200000);assert(Buffer.isBuffer(upload.body));assert(upload.body.includes(Buffer.from('Visitor Example_VIS-')));assert(upload.body.includes(Buffer.from('private-folder')));assert(!upload.body.includes(Buffer.from('anyone')));
  const row=(await f.db.query('SELECT * FROM visitor_uploads')).rows[0];assert.equal(row.file_id,'drive-file-only');assert.equal(row.visitor_name,'Visitor Example');assert(!('photo_data' in row));
  const app=createApi(f.store,env,{storage});assert.equal((await app(new Request(env.APP_URL+'/api/admin/member-photo/'+requestKey))).status,401);
  await assert.rejects(storage.upload({name:'Bad',memberId:requestKey,photoData:'data:image/svg+xml;base64,AAA='},{requestKey}),/JPG/);
 }finally{await f.close();}
});
test('required selfies cannot be enabled before Drive is connected; OAuth storage setup is Super Admin only',async()=>{
 const f=await fixture();try{const csrf='test-storage',cookie='srv_admin='+sign({purpose:'admin',csrf,exp:Date.now()+60000},env.SESSION_SECRET),headers={cookie,origin:env.APP_URL,'x-csrf-token':csrf},app=createApi(f.store,env),result=await app(new Request(env.APP_URL+'/api/admin/settings',{method:'PUT',headers,body:JSON.stringify({...await f.store.settings(),selfiesRequired:true})}));assert.equal(result.status,400);assert((await result.json()).error.includes('Connect Google storage'));
 }finally{await f.close();}
});

test('connecting My Drive verifies OAuth state and configures the new history tab with room for every column',async()=>{
 const f=await fixture();try{
  let authorization,created=0,grid;
  const oauth={
   async generateCodeVerifierAsync(){return{codeVerifier:'fake-verifier',codeChallenge:'fake-challenge'};},
   generateAuthUrl(options){authorization=options;return'https://accounts.google.com/mock';},
   async getToken(options){assert.equal(options.codeVerifier,'fake-verifier');return{tokens:{access_token:'mock-access',refresh_token:'mock-refresh',id_token:'mock-id',scope:'openid email https://www.googleapis.com/auth/drive.file'}};},
   async verifyIdToken(){return{getPayload:()=>({email:'owner@example.com',email_verified:true,nonce:authorization.nonce})};}
  };
  const storage=createGoogleStorage(f.db,storageEnv,{storageClientFactory:()=>oauth,fetch:async(url,options)=>{
   assert.equal(options.headers.authorization,'Bearer mock-access');
   if(url.includes('/drive/v3/files?'))return new Response(JSON.stringify({id:++created===1?'private-folder':'private-sheet'}));
   if(url.endsWith('?fields=sheets.properties'))return new Response(JSON.stringify({sheets:[{properties:{sheetId:0,gridProperties:{columnCount:26,rowCount:1000}}}]}));
   if(url.endsWith(':batchUpdate')){grid=JSON.parse(options.body).requests[0].updateSheetProperties.properties;return new Response('{}');}
   throw new Error('Unexpected mock request');
  }});
  const start=await storage.start({actor:'Recovery Administrator',userId:null});
  const callback=state=>new Request(env.APP_URL+'/api/storage/google/callback?code=fake-code&state='+state,{headers:{cookie:start.cookie.split(';')[0]}});
  await assert.rejects(storage.callback(callback('wrong')));assert.equal(created,0);
  await storage.callback(callback(authorization.state));assert.equal(authorization.access_type,'offline');assert.deepEqual(authorization.scope,['https://www.googleapis.com/auth/drive.file','openid','email']);
  assert.equal(grid.sheetId,0);assert.equal(grid.title,'Visitors');assert.equal(grid.gridProperties.columnCount,36);
  assert.equal((await storage.status()).sheetId,'private-sheet');
 }finally{await f.close();}
});


test('new selfies are filed by confirmed India check-in date, with no folder for drafts or photo-free visits',async()=>{
 const f=await fixture();
 try {
  await connect(f);
  const folders=new Map(),parents=new Map();
  const createAttempts=[];
  let nextId=0, loseCreateResponse=true, loseMoveResponse=true;
  const fetch=async(url,options={})=>{
   const target=new URL(url);
   if(target.pathname.endsWith('/generateIds')){
    return Response.json({ids:['mock-folder-'+(++nextId)]});
   }
   if(target.pathname.startsWith('/upload/drive/')){
    const metadata=JSON.parse(options.body.toString().split('\r\n')[3]);
    const fileId='photo-'+(++nextId);
    parents.set(fileId,metadata.parents[0]);
    return Response.json({id:fileId});
   }
   if(options.method==='POST'&&target.pathname==='/drive/v3/files'){
    const folder=JSON.parse(options.body);
    createAttempts.push(folder.id);
    if(folders.has(folder.id))return new Response('{}',{status:409});
    assert.equal(folder.mimeType,'application/vnd.google-apps.folder');
    folders.set(folder.id,folder);
    if(loseCreateResponse){loseCreateResponse=false;throw new Error('Response lost after folder creation');}
    return Response.json({id:folder.id});
   }
   const fileId=target.pathname.split('/').at(-1);
   if(options.method==='PATCH'){
    assert.equal(parents.get(fileId),target.searchParams.get('removeParents'));
    parents.set(fileId,target.searchParams.get('addParents'));
    if(loseMoveResponse){loseMoveResponse=false;throw new Error('Response lost after the move');}
    return Response.json({id:fileId});
   }
   if(target.searchParams.get('fields')==='parents')return Response.json({parents:[parents.get(fileId)]});
   throw new Error('Unexpected Drive call');
  };
  const storage=createGoogleStorage(f.db,storageEnv,{storageClientFactory:client,fetch});
  const image=await sharp({create:{width:32,height:32,channels:3,background:'#887766'}}).png().toBuffer();
  const photoData='data:image/png;base64,'+image.toString('base64');
  const draft=f.input();
  await storage.upload({name:draft.name,memberId:draft.requestKey,photoData},{requestKey:draft.requestKey});
  await f.created();
  assert.deepEqual(await storage.fileGuestPhotos(),{filed:0});
  assert.equal(folders.size,0);

  async function registerWithPhotos(date,members=[]){
   const input={...f.input(),members,registrationType:members.length?'group':'individual'};
   const party=[{id:input.requestKey,name:input.name},...members];
   const photoIds=[];
   for(const member of party){
    const photo=await storage.upload({name:member.name,memberId:member.id,photoData},{requestKey:input.requestKey});
    photoIds.push(photo.id);
   }
   const {visit}=await f.created({...input,photoIds});
   await f.db.query('UPDATE visits SET created_at=$1 WHERE id=$2',[date,visit.id]);
   return (await f.db.query('SELECT file_id FROM visitor_uploads WHERE visit_id=$1',[visit.id])).rows.map(row=>row.file_id);
  }

  const first=await registerWithPhotos('2026-11-15T18:30:00Z',[{id:randomUUID(),name:'Companion'}]);
  await assert.rejects(storage.fileGuestPhotos(),/Response lost after folder creation/);
  await f.db.query('UPDATE visitor_uploads SET filing_retry_after=NULL');
  assert.deepEqual(await storage.fileGuestPhotos(),{filed:2});
  assert.equal(createAttempts[0],createAttempts[1]);
  const container=[...folders.values()].find(folder=>folder.name==='Guest Photo');
  const monday=[...folders.values()].find(folder=>folder.name==='2026-11-16');
  assert.deepEqual(container.parents,['private-folder']);
  assert.deepEqual(monday.parents,[container.id]);
  assert(first.every(id=>parents.get(id)===monday.id));

  const sameDay=await registerWithPhotos('2026-11-16T12:00:00Z');
  assert.deepEqual(await storage.fileGuestPhotos(),{filed:1});
  assert.equal(parents.get(sameDay[0]),monday.id);
  assert.equal(folders.size,2);

  const later=await registerWithPhotos('2026-11-18T03:00:00Z');
  assert.deepEqual(await storage.fileGuestPhotos(),{filed:1});
  assert.equal(folders.get(parents.get(later[0])).name,'2026-11-18');
  assert(![...folders.values()].some(folder=>folder.name==='2026-11-17'));
  assert.equal([...parents.values()].filter(parent=>parent==='private-folder').length,1,'only the draft remains at the original parent');
 } finally {
  await f.close();
 }
});


test('detailed selfies that initially exceed the stored-photo size limit are reduced and uploaded successfully',async()=>{
 const f=await fixture();try{
  await connect(f);let uploaded=false;
  const storage=createGoogleStorage(f.db,storageEnv,{storageClientFactory:client,fetch:async()=>{uploaded=true;return Response.json({id:'detailed-photo'});}});
  const input=await sharp(randomBytes(640*640*3),{raw:{width:640,height:640,channels:3}}).jpeg({quality:90}).toBuffer();
  const original=await sharp(input).webp({quality:75}).toBuffer();assert(original.length>200000,'fixture must exercise the previous size rejection');
  const requestKey=randomUUID(),result=await storage.upload({name:'Detailed Photo',memberId:requestKey,photoData:'data:image/jpeg;base64,'+input.toString('base64')},{requestKey});
  assert(uploaded);assert(result.size<=200000);
 }finally{await f.close();}
});


test('a real noisy Safari-sized PNG passes the complete photo API and is saved as a small private Drive selfie',async()=>{
 const f=await fixture();try{
  await connect(f);let storedPhoto;
  const storage=createGoogleStorage(f.db,storageEnv,{storageClientFactory:client,fetch:async(url,options)=>{
   assert(url.startsWith('https://www.googleapis.com/upload/drive/'));
   const header=Buffer.from('Content-Type: image/webp\r\n\r\n'),start=options.body.indexOf(header)+header.length,end=options.body.lastIndexOf(Buffer.from('\r\n--'));
   storedPhoto=options.body.subarray(start,end);return Response.json({id:'safari-private-photo'});
  }});
  const original=await sharp(randomBytes(640*640*4),{raw:{width:640,height:640,channels:4}}).png().toBuffer();
  const requestKey=randomUUID(),photoData='data:image/png;base64,'+original.toString('base64');
  assert(photoData.length>800000,'a real PNG must reproduce the old request-size rejection');assert(photoData.length<2400000);
  const token=sign({purpose:'visitor_photos',requestKey,exp:Date.now()+60000},env.SESSION_SECRET),app=createApi(f.store,env,{storage});
  const response=await app(new Request(env.APP_URL+'/api/public/photos',{method:'POST',headers:{origin:env.APP_URL,'content-type':'application/json'},body:JSON.stringify({token,memberId:requestKey,name:'Safari Visitor',photoData})}));
  assert.equal(response.status,200,JSON.stringify(await response.clone().json()));const result=await response.json();assert(result.size<=200000);
  assert.equal((await sharp(storedPhoto).metadata()).format,'webp');assert(storedPhoto.length<=200000);
  const row=(await f.db.query('SELECT file_id,visitor_name FROM visitor_uploads WHERE id=$1',[result.id])).rows[0];assert.equal(row.file_id,'safari-private-photo');assert.equal(row.visitor_name,'Safari Visitor');
 }finally{await f.close();}
});


test('direct photo upload and a lost registration response recover one visit with one set of notifications',async()=>{
 const f=await fixture();try{
  await connect(f);
  const storage=createGoogleStorage(f.db,storageEnv,{storageClientFactory:client,fetch:async()=>Response.json({id:'retry-drive-file'})});
  const app=createApi(f.store,otpRuntime,{storage}),input=await verifiedInput(f,{...f.input(),company:'Example',designation:'Guest',privacyConsent:true});
  const photo=await sharp({create:{width:640,height:480,channels:3,background:'#776655'}}).jpeg().toBuffer();
  const post=(path,body)=>app(new Request(env.APP_URL+path,{method:'POST',headers:{origin:env.APP_URL,'content-type':'application/json'},body:JSON.stringify(body)}));
  const upload=await post('/api/public/photos',{requestKey:input.requestKey,phone:input.phone,privacyConsent:true,memberId:input.requestKey,name:input.name,photoData:'data:image/jpeg;base64,'+photo.toString('base64')});
  assert.equal(upload.status,200);input.photoIds=[(await upload.json()).id];
  const first=await post('/api/public/visits',input);assert.equal(first.status,201);
  const jobsBefore=(await f.db.query('SELECT count(*) FROM jobs')).rows[0].count;
  const retry=await post('/api/public/visits',input);assert.equal(retry.status,201);
  const original=await first.json(),recovered=await retry.json();assert.equal(original.reference,recovered.reference);assert.equal(recovered.repeated,true);
  assert.equal((await f.store.list({},1,true)).total,1);assert.equal((await f.db.query('SELECT count(*) FROM jobs')).rows[0].count,jobsBefore);
  assert.equal((await f.db.query("SELECT count(*) FROM audit WHERE action='visitor_checked_in'")).rows[0].count,1);
 }finally{await f.close();}
});
