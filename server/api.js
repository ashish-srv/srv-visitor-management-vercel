import {requireOffice,scopedFilters} from './visit-access.js';
import { randomBytes } from 'node:crypto';
import { defaults, fail, AppError, visitInput, personInput, settingsInput, text, phone, isUuid, sheetText, actionAccess, offices } from './domain.js';
import { sign, verify, same, adminPasswordMatches, requireOrigin, ipKey, waSignature } from './security.js';
import {otpReady} from './phone-verification.js';
import {VISITOR_PHOTO_BODY_LIMIT} from './upload-limits.js';
import {expiredStorageCookie} from './google-storage.js';
import { rejectionPrompt } from './messages.js';
import {parseHostFile,hostWorkbook} from './host-import.js';
import {uploadHeadshot,removeHeadshot} from './host-photos.js';
import {setupStatus} from './setup.js';
import {googleSettings,googleStart,googleCallback,expiredGoogleCookie,passwordEnabled,passwordLoginStatus} from './google-auth.js';
import {hasPermission,recoveryUser} from '../src/permissions.js';

const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store', ...headers } });
const parse = async (request,limit=100000) => {
  const raw = await request.text();
  if (Buffer.byteLength(raw) > limit) fail(413,'Request is too large.');
  try { return raw ? JSON.parse(raw) : {}; } catch { fail(400,'Invalid JSON.'); }
};
export async function dispatch(env) {
  if (!env.N8N_DISPATCH_URL) return;
  try {
    const url = new URL(env.N8N_DISPATCH_URL);
    if (url.protocol !== 'https:') return;
    await fetch(url,{ method:'POST', headers:{ 'content-type':'application/json','x-reception-secret':env.N8N_WEBHOOK_SECRET }, body:'{}', signal:AbortSignal.timeout(3000), redirect:'error' });
  } catch { /* Saved jobs remain queued; n8n's recovery worker can drain them. */ }
}
async function session(request, env, store, mutation = false) {
  const cookie = (request.headers.get('cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith('srv_admin='));
  const claim = verify(cookie?.slice('srv_admin='.length),env.SESSION_SECRET,'admin');
  if (mutation) {
    requireOrigin(request,new URL(env.APP_URL).origin);
    if (!same(request.headers.get('x-csrf-token'),claim.csrf)) fail(403,'Refresh the management page and try again.');
  }
  if(claim.provider==='google'){
    if(!googleSettings(env).domains.includes(claim.hostedDomain))fail(401,'Your Google domain is no longer allowed.');
    if(!isUuid(claim.userId)||!claim.sub)fail(401,'Sign in again.');
    const user=await store.sessionUser(claim.userId,claim.sub);if(!user)fail(401,'Your application access is inactive. Contact a Super Admin.');
    return {...claim,user};
  }
  if(claim.provider&&claim.provider!=='password')fail(401,'Sign in again.');
  if(!passwordEnabled(env))fail(401,'Password access is disabled. Sign in with Google.');
  return {...claim,user:recoveryUser()};
}
function routePermission(path){
  if(path.startsWith('/api/admin/desk'))return 'desk_access';
  if(path.startsWith('/api/admin/member-photo/'))return 'view_photos';
  if(path==='/api/admin/register')return 'register_visitors';
  if(path==='/api/admin/checkout')return 'check_out_visitors';
  if(path.startsWith('/api/admin/storage'))return 'manage_settings';
  if(path.startsWith('/api/admin/users'))return 'manage_users';
  if(path==='/api/admin/setup'||path==='/api/admin/settings')return 'manage_settings';
  if(path.startsWith('/api/admin/people')||path.startsWith('/api/admin/hosts'))return 'manage_people';
  if(path.startsWith('/api/admin/cleanup'))return 'delete_history';
  if(path==='/api/admin/export')return 'export_visits';
  if(path==='/api/admin/retry'||path==='/api/admin/dispatch')return 'retry_notifications';
  return 'view_visits';
}
function staffSession(user,env,extra={}){
  const csrf=randomBytes(24).toString('hex');
  return {csrf,user,token:sign({purpose:'admin',provider:user.provider,userId:user.id,...extra,csrf,exp:Date.now()+4*3600000},env.SESSION_SECRET)};
}
function redirect(location,cookies=[]){const headers=new Headers({'location':location,'cache-control':'no-store'});for(const value of cookies)headers.append('set-cookie',value);return new Response(null,{status:303,headers});}

const cookie = (value, maxAge) => `srv_admin=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
function requireWorker(request,env) {
  if (!env.N8N_WEBHOOK_SECRET || env.N8N_WEBHOOK_SECRET.length < 32 || !same(request.headers.get('x-reception-secret'),env.N8N_WEBHOOK_SECRET)) fail(401,'Invalid workflow authorization.');
}
async function inbound(message,store,env) {
  const payload = message.button?.payload || message.interactive?.button_reply?.id || '';
  if (!payload.startsWith('rms|')) return { ignored:true };
  const [prefix,action,id,signature,extra] = payload.split('|');
  if (prefix !== 'rms' || extra || !['approve','reject'].includes(action) || !isUuid(id) || !same(signature,waSignature(id,env.SESSION_SECRET))) fail(403,'Invalid visitor action.');
  const sender = phone(message.from);
  const { approval,visit } = await store.whatsappContext(id);
  if (!approval.phones.includes(sender)) fail(403,'This number cannot decide this visitor request.');
  const claim = { visitId: visit.id, approverId:id };
  const access=actionAccess(visit,approval);
  if(!access.canRespond){const result=await store.decide(claim,action,'','whatsapp',sender);return{...result,followUp:{to:sender.replace(/^\+/,''),text:result.message}};}
  if (new Date(approval.token_expires_at).getTime() < Date.now()) return { followUp:{ to:sender.replace(/^\+/,''),text:'This visitor approval link has expired. Please contact your host.' } };
  if (action === 'reject') return { followUp:{ to:sender.replace(/^\+/,''),text:rejectionPrompt(approval,visit,env).message } };
  const result=await store.decide(claim,'approve','','whatsapp',sender);await dispatch(env);
  return { ...result, followUp:{to:sender.replace(/^\+/,''),text:`Request ${visit.reference}: ${result.status}${result.isFinal?' (final)':' (awaiting hosts)'}. ${result.message||''}`} };
}

export function createApi(store, env = process.env, dependencies = {}) {
  const storage=dependencies.storage||store.googleStorage;
  async function authorizePhotoUpload(request, body) {
    const number = phone(body.phone);
    if (!isUuid(body.requestKey) || !number&&!body.assisted || body.privacyConsent !== true) {
      fail(400, 'Enter your mobile number and acknowledge the visitor privacy notice before taking photos.');
    }
    if (!(await store.settings()).enabled) fail(503, 'Visitor registration is closed.');
    if (body.assisted) {
      const current = await session(request, env, store, true);
      if (!hasPermission(current.user, 'register_visitors')) fail(403, 'Reception access is required.');
      if(current.user.role==='staff')requireOffice(current.user,body.office);
      if(!number&&!(await store.settings()).visitFlowEnabled)fail(400,'Enter a mobile number before photo upload.');
    }
    if (!(await storage.status()).connected) fail(503, 'Google Drive photo storage has not been connected.');
    return {purpose:'visitor_photos', requestKey:body.requestKey, exp:Date.now() + 1800000};
  }
  const background=()=>{
    if(!storage||!dependencies.background)return;
    dependencies.background(storage.sync().catch(()=>{}));
    if(storage.fileGuestPhotos)dependencies.background(storage.fileGuestPhotos().catch(()=>{}));
  };
  return async function api(request) {
    try {
      const url = new URL(request.url), path = url.pathname.replace(/\/$/,''), method = request.method;
      if (path === '/api/health') return json({ service:'SRV Visitor Centre', configured:!!(env.DATABASE_URL && env.SESSION_SECRET && env.APP_URL) });
      if (!env.APP_URL || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) fail(503,'Finish the Vercel environment configuration.');
      if(path==='/api/auth/status'&&method==='GET')return json({googleEnabled:googleSettings(env).configured,passwordEnabled:passwordEnabled(env),passwordStatus:passwordLoginStatus(env)});
      if(path==='/api/auth/google/start'&&method==='GET'){
        await store.rateLimit('google:'+ipKey(request,env.SESSION_SECRET),20,600);
        const start=await googleStart(env,dependencies.googleClientFactory);return redirect(start.url,[start.cookie]);
      }
      if(path==='/api/auth/google/callback'&&method==='GET'){
        try{
          if(url.searchParams.has('error'))return redirect('/manage?auth_error=cancelled',[expiredGoogleCookie()]);
          const identity=await googleCallback(request,env,store,dependencies.googleClientFactory),login=staffSession(identity.user,env,{sub:identity.sub,hostedDomain:identity.hostedDomain});
          return redirect('/manage',[cookie(login.token,4*3600),expiredGoogleCookie()]);
        }catch(error){return redirect('/manage?auth_error='+({403:'not_allowed',503:'setup_required'}[error.status]||'failed'),[expiredGoogleCookie()]);}
      }
      if(path==='/api/storage/google/callback'&&method==='GET'){
        try{await storage.callback(request);background();return redirect('/manage?storage=connected',[expiredStorageCookie()]);}
        catch{return redirect('/manage?storage=failed',[expiredStorageCookie()]);}
      }
      if (path === '/api/public/config' && method === 'GET') {
        const s=await store.settings(),people=await store.people(),google=await storage.status();
        return json({officeName:s.officeName,enabled:s.enabled,whatsappEnabled:s.whatsappEnabled,visitFlowEnabled:s.visitFlowEnabled&&env.VISIT_FLOW_READY==='true',offices,otpEnabled:otpReady(env),phoneVerificationRequired:true,selfiesRequired:s.selfiesRequired,selfiesAvailable:google.connected,
          pocs:people.filter(p=>p.active&&p.is_poc).map(({id,name,designation,department,photo_url,offices})=>({id,name,designation,department,photo_url,offices}))});
      }
      if(path==='/api/public/phone/send'&&method==='POST'){
        requireOrigin(request,new URL(env.APP_URL).origin);
        await store.rateLimit('otp:'+ipKey(request,env.SESSION_SECRET),15,600);
        if(!(await store.settings()).enabled)fail(503,'Visitor registration is closed.');
        return json(await store.startPhoneVerification(await parse(request),dependencies.otpFetch));
      }
      if(path==='/api/public/phone/verify'&&method==='POST'){
        requireOrigin(request,new URL(env.APP_URL).origin);
        await store.rateLimit('otp-check:'+ipKey(request,env.SESSION_SECRET),40,600);
        return json(await store.verifyPhone(await parse(request)));
      }
      if(path==='/api/public/photos/prepare'&&method==='POST'){
        requireOrigin(request,new URL(env.APP_URL).origin);
        await store.rateLimit('photo-grant:'+ipKey(request,env.SESSION_SECRET),10,600);
        const claim = await authorizePhotoUpload(request, await parse(request));
        return json({token:sign(claim, env.SESSION_SECRET)});
      }
      if (path === '/api/public/photos' && method === 'POST') {
        requireOrigin(request, new URL(env.APP_URL).origin);
        await store.rateLimit('photos:' + ipKey(request, env.SESSION_SECRET), 60, 600);
        const body = await parse(request, VISITOR_PHOTO_BODY_LIMIT);
        // Older open forms still supply a signed grant. New forms validate consent here.
        const claim = body.token
          ? verify(body.token, env.SESSION_SECRET, 'visitor_photos')
          : await authorizePhotoUpload(request, body);
        return json(await storage.upload(body, claim));
      }
      if (path === '/api/public/visits' && method === 'POST') {
        requireOrigin(request,new URL(env.APP_URL).origin);
        await store.rateLimit('submit:' + ipKey(request,env.SESSION_SECRET),20,600);
        const result=await store.createVisit(visitInput(await parse(request)),{enforceConsent:true,phoneRequired:true,otpActive:otpReady(env)});
        background();await dispatch(env);return json(result,201);
      }
      if(path==='/api/checkout/view'&&method==='POST'){
        const body=await parse(request),claim=verify(body.token,env.SESSION_SECRET,'checkout');
        return json(await store.checkoutView(claim));
      }
      if(path==='/api/checkout/confirm'&&method==='POST'){
        requireOrigin(request,new URL(env.APP_URL).origin);
        const body=await parse(request),claim=verify(body.token,env.SESSION_SECRET,'checkout');
        const v=await store.getVisit(claim.visitId);
        const result=v.flow_version===2?await store.hostExit(claim,body):await store.checkout(claim,body);
        const view=v.flow_version===2?await store.checkoutView(claim):null;
        background();await dispatch(env);return json(view?{...view,...result}:result);
      }
      if (path === '/api/login' && method === 'POST') {
        requireOrigin(request,new URL(env.APP_URL).origin);
        await store.rateLimit('login:' + ipKey(request,env.SESSION_SECRET),10,900);
        if(!passwordEnabled(env))fail(403,'Password access is disabled. Sign in with Google.');
        const body = await parse(request), password = text(body.password,200);
        if (!adminPasswordMatches(password,env)) fail(401,'Incorrect management password.');
        const login=staffSession(recoveryUser(),env);await store.recordSignIn?.(login.user);
        return json({csrf:login.csrf,user:login.user},200,{'set-cookie':cookie(login.token,4*3600)});
      }
      if (path === '/api/session' && method === 'GET') {const current=await session(request,env,store);return json({csrf:current.csrf,user:current.user});}
      if (path === '/api/logout' && method === 'POST') { await session(request,env,store,true); return json({ok:true},200,{'set-cookie':cookie('',0)}); }
      if (path === '/api/action/view' && method === 'POST') {
        const body = await parse(request), claim = verify(body.token,env.SESSION_SECRET,'approval');
        return json(await store.actionView(claim));
      }
      if (path === '/api/action/decide' && method === 'POST') {
        requireOrigin(request,new URL(env.APP_URL).origin);
        const body = await parse(request), claim = verify(body.token,env.SESSION_SECRET,'approval');
        const result = await store.decide(claim,body.decision,body.reason || '','email/link');
        background();await dispatch(env); return json(result);
      }
      if (path.startsWith('/api/automation/')) {
        requireWorker(request,env);
        if(path==='/api/automation/otp/cancel'&&method==='POST')return json(await store.cancelPhoneVerification(await parse(request)));
        if (path === '/api/automation/claim' && method === 'POST'){background();return json({jobs:await store.claimJobs()});}
        if (path === '/api/automation/preflight' && method === 'POST') { const b=await parse(request);if(!isUuid(b.id)||!isUuid(b.claimToken))fail(400,'Invalid job identifiers.');return json(await store.preflightJob(b.id,b.claimToken)); }
        if (path === '/api/automation/result' && method === 'POST') {
          const b = await parse(request); if (!isUuid(b.id) || !isUuid(b.claimToken)) fail(400,'Invalid job identifiers.');
          return json(await store.finishJob(b.id,b.claimToken,b.status,b.providerId,b.error));
        }
        if (path === '/api/automation/whatsapp' && method === 'POST'){const result=await inbound(await parse(request),store,env);background();return json(result);}
      }
      if (path.startsWith('/api/admin/')) {
        const current=await session(request,env,store,method !== 'GET'),actor=current.user.email||current.user.name;
        const scope=scopedFilters(Object.fromEntries(url.searchParams),current.user);
        if(!hasPermission(current.user,routePermission(path)))fail(403,'Your role does not have permission for this action.');
        if(path==='/api/admin/desk'&&method==='GET')return json(await store.deskList(Object.fromEntries(url.searchParams),current.user));
        if(path==='/api/admin/desk/profiles'&&method==='GET')return json(await store.lookupProfiles(url.searchParams.get('search'),current.user));
        const profilePhoto=path.match(/^\/api\/admin\/desk\/profile-photo\/([a-f0-9-]+)$/);
        if(profilePhoto&&method==='GET'){if(!hasPermission(current.user,'view_photos'))fail(403,'Private photo access is required.');const file=await store.profilePhoto(profilePhoto[1],current.user);return new Response(await storage.photo(file.drive_file_id),{headers:{'content-type':'image/webp','cache-control':'private, no-store'}});}
        if(path==='/api/admin/desk/visit'&&method==='GET')return json(await store.deskDetail(url.searchParams.get('id'),current.user));
        if(['/api/admin/desk/entry','/api/admin/desk/exit','/api/admin/desk/schedule'].includes(path)&&method==='POST'){
          const body=await parse(request),key=path.endsWith('/schedule')?'reschedule_visits':'manage_attendance';
          if(!hasPermission(current.user,key))fail(403,'Your role cannot perform this desk action.');
          await store.rateLimit('desk-pass:'+ipKey(request,env.SESSION_SECRET),40,600);
          const result=path.endsWith('/entry')?await store.verifyEntry(body.visitId,body,current.user):path.endsWith('/exit')?await store.deskExit(body.visitId,body,current.user):await store.reschedule(body.visitId,body,current.user);
          background();await dispatch(env);return json(result);
        }
        if(path==='/api/admin/users'&&method==='GET')return json(await store.appUsers());
        if(path==='/api/admin/users/people'&&method==='GET')return json(await store.appUserPeople());
        if(path==='/api/admin/users'&&method==='PUT')return json(await store.saveAppUser(await parse(request),current.user));
        if(path.startsWith('/api/admin/storage')){
          if(current.user.role!=='super_admin')fail(403,'Only a Super Admin can connect or synchronize Google storage.');
          if(path==='/api/admin/storage'&&method==='GET'){const status=await storage.status();if(status.connected&&status.pending)background();return json({...status,otpEnabled:otpReady(env)});}
          if(path==='/api/admin/storage/connect'&&method==='POST'){const result=await storage.start({actor,userId:current.user.id,sub:current.sub});return json({url:result.url},200,{'set-cookie':result.cookie});}
          if(path==='/api/admin/storage/sync'&&method==='POST'){await store.queueMirrorBackfill();background();return json({queued:true});}
        }
        if(path==='/api/admin/register'&&method==='POST'){
          const input=visitInput(await parse(request),{staff:true});requireOffice(current.user,input.office);if(!(await store.settings()).visitFlowEnabled&&(!input.phone||!input.email))fail(400,'The original registration flow requires an email and mobile number.');
          const result=await store.createVisit(input,{staff:true,user:current.user,actor,otpActive:otpReady(env),enforceConsent:true});background();await dispatch(env);return json(result,201);
        }
        if(path==='/api/admin/checkout'&&method==='POST'){
          const body=await parse(request);if(!isUuid(body.visitId))fail(400,'Invalid visit.');
          const visit=await store.getVisit(body.visitId);requireOffice(current.user,visit.office_location);
          const result=visit.flow_version===2?await store.deskExit(body.visitId,body,current.user):await store.checkout({visitId:body.visitId},body,actor);background();await dispatch(env);return json(result);
        }
        const photo=path.match(/^\/api\/admin\/member-photo\/([a-f0-9-]+)$/);
        if(photo&&method==='GET'&&isUuid(photo[1])){await store.authorizeMember(photo[1],current.user);const file=await store.visitorPhoto(photo[1]);return new Response(await storage.photo(file.drive_file_id),{headers:{'content-type':'image/webp','cache-control':'private, no-store','x-content-type-options':'nosniff'}});}
        if (path === '/api/admin/stats' && method === 'GET') return json(await store.stats(scope));
        if (path === '/api/admin/setup' && method === 'GET') return json(setupStatus(env));
        if (path === '/api/admin/filter-options' && method === 'GET') return json(await store.filterOptions());
        if (path === '/api/admin/settings' && method === 'GET') return json(await store.settings());
        if(path==='/api/admin/settings'&&method==='PUT'){const settings=settingsInput(await parse(request));if(settings.visitFlowEnabled&&env.VISIT_FLOW_READY!=='true')fail(503,'Complete the visit-flow rollout, then set VISIT_FLOW_READY=true before enabling verified entry.');if(settings.selfiesRequired&&!(await storage.status()).connected)fail(400,'Connect Google storage before requiring visitor selfies.');return json(await store.saveSettings(settings,actor));}
        if (path === '/api/admin/people' && method === 'GET') return json(await store.people());
        if (path === '/api/admin/people' && method === 'PUT') return json(await store.savePerson(personInput(await parse(request)),actor));
        if(path==='/api/admin/hosts/template'&&method==='GET')return new Response(await hostWorkbook(),{headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':'attachment; filename="SRV_Host_Upload_Template.xlsx"','cache-control':'no-store'}});
        if(path==='/api/admin/hosts/export'&&method==='GET')return new Response(await hostWorkbook(await store.people()),{headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':'attachment; filename="SRV_Hosts_For_Update.xlsx"','cache-control':'no-store'}});
        if(path==='/api/admin/hosts/import/preview'&&method==='POST'){
          const preview=await store.previewHostImport(await parseHostFile(await parse(request,3000000)));
          return json({...preview,token:preview.errors.length?'':sign({purpose:'host_import',hash:preview.hash,baseline:preview.baseline,exp:Date.now()+600000},env.SESSION_SECRET)});
        }
        if(path==='/api/admin/hosts/import'&&method==='POST'){
          const body=await parse(request,3000000),preview=verify(body.token,env.SESSION_SECRET,'host_import');
          return json(await store.importHosts(body.rows,preview,actor));
        }
        if(path==='/api/admin/people/photo'&&['POST','DELETE'].includes(method)){
          const body=await parse(request,800000);if(!isUuid(body.personId))fail(400,'Invalid person ID.');
          const previous=(await store.people()).find(p=>p.id===body.personId);if(!previous)fail(404,'Save the person before uploading a photo.');
          let uploaded='',person;
          try{
            if(method==='POST')uploaded=await uploadHeadshot(body.photoData,env);
            person=await store.savePhoto(body.personId,uploaded,actor);
          }catch(error){if(uploaded)await removeHeadshot(uploaded,env);throw error;}
          // A cleanup failure must not remove the newly committed profile photo.
          try{if(previous.photo_url&&previous.photo_url!==uploaded&&!await store.photoInUse(previous.photo_url))await removeHeadshot(previous.photo_url,env);}catch{}
          return json(person);
        }
        if (path === '/api/admin/visits' && method === 'GET') return json(await store.list(scope,url.searchParams.get('page')));
        const detail = path.match(/^\/api\/admin\/visits\/([a-f0-9-]+)$/);
        if (detail && method === 'GET' && isUuid(detail[1])) {requireOffice(current.user,(await store.getVisit(detail[1])).office_location);return json(await store.detail(detail[1]));}
        if (path === '/api/admin/dispatch' && method === 'POST') { await dispatch(env); return json({ queued:true }); }
        if (path === '/api/admin/retry' && method === 'POST') { const body = await parse(request); if (!isUuid(body.id)) fail(400,'Invalid job.'); await store.authorizeJob(body.id,current.user); const result = await store.retryJob(body.id,actor); background();await dispatch(env); return json(result); }
        if(path.startsWith('/api/admin/cleanup'))fail(410,'Visit history is retained permanently. Deletion from the application is disabled.');
        if (path === '/api/admin/export' && method === 'GET') {
          const {rows} = await store.list(scope,1,true);
          const columns = ['Reference','Registered (IST)','Visitor','Email','Phone','Person(s) to meet','Purpose','Status','Decision by','Decision time (IST)','WhatsApp consent','Final decision','Decision source','Office','Company','Designation','Registration type','People','Phone verification','Onsite people','Visitor category','Scheduled arrival (IST)','Entry status','Actual entry (IST)','Entry verified by','Entry verified at (IST)'];
          const date = value => value ? new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',hour12:false}) : '';
          const records = rows.map(v => [v.reference,date(v.created_at),v.visitor_name,v.email,v.phone,v.requested_names.join('; '),v.purpose,v.status,v.finalized_by,date(v.finalized_at),v.whatsapp_consent?'Yes':'No',v.is_final?'Yes':'No',v.decision_source||'none',v.office_location,v.company,v.designation,v.registration_type,v.group_size,v.verification_status,v.onsite_count,v.visitor_category,date(v.scheduled_at),v.entry_state,date(v.entered_at),v.entry_verified_by,date(v.entry_verified_at)]);
          const stamp = new Date().toISOString().slice(0,10);
          if (url.searchParams.get('format') === 'xlsx') {
            const ExcelJS = (await import('exceljs')).default;
            const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Visitors');
            sheet.addRow(columns); records.forEach(row => sheet.addRow(row.map(sheetText)));
            sheet.getRow(1).font = {bold:true,color:{argb:'FFFFFFFF'},name:'Verdana'};
            sheet.getRow(1).fill = {type:'pattern',pattern:'solid',fgColor:{argb:'FF981922'}};
            sheet.columns.forEach((c,i) => { c.width = i===6 ? 50 : 25; });
            sheet.views = [{state:'frozen',ySplit:1}]; sheet.autoFilter = {from:'A1',to:'Z1'};
            const members=book.addWorksheet('Visitors and departures');members.addRow(['Visit reference','Office','Visitor','Lead visitor','Departure (IST)','Recorded (IST)','Checked out by','Channel','Drive file ID','Photo name']);
            for(const m of await store.membersFor(rows.map(v=>v.id)))members.addRow([m.reference,m.office_location,m.name,m.is_lead?'Yes':'No',date(m.checked_out_at),date(m.checkout_recorded_at),m.checked_out_by||'',m.checkout_channel||'',m.drive_file_id,m.photo_name].map(sheetText));
            members.columns.forEach(c=>{c.width=28;});
            const auditSheet = book.addWorksheet('Approvals and audit');
            auditSheet.addRow(['Reference','Time (IST)','Actor','Action','Channel','Reason / detail']);
            for (const a of await store.exportAudit(rows.map(v=>v.id))) auditSheet.addRow([a.reference,date(a.at),a.actor,a.action,a.channel,a.detail.reason || JSON.stringify(a.detail)].map(sheetText));
            auditSheet.columns.forEach(c => {c.width=30;});
            return new Response(await book.xlsx.writeBuffer(),{headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':`attachment; filename="SRV_Visitors_${stamp}.xlsx"`,'cache-control':'no-store'}});
          }
          const csv = [columns,...records].map(row => row.map(v => '"'+sheetText(v).replace(/"/g,'""')+'"').join(',')).join('\r\n');
          return new Response('\uFEFF'+csv,{headers:{'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename="SRV_Visitors_${stamp}.csv"`,'cache-control':'no-store'}});
        }
      }
      fail(404,'Not found.');
    } catch (error) {
      if (error instanceof AppError || error.status) return json({error:error.message},error.status || 400);
      // Never send SQL, environment variables, tokens, or provider response bodies to the browser.
      return json({error:'The request could not be completed. Check database setup and try again.'},500);
    }
  };
}
