import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,env} from './helpers.js';
import {createApi} from '../server/api.js';
import {sign} from '../server/security.js';
import {defaultPermissions,permissionsFor,recoveryUser} from '../src/permissions.js';

const googleEnv={...env,GOOGLE_CLIENT_ID:'fictional.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'fictional-google-secret',GOOGLE_ALLOWED_DOMAINS:'srvmedia.com'};
function mockGoogle(payload={}){
 let options;
 return {factory:()=>({generateCodeVerifierAsync:async()=>({codeVerifier:'fictional-verifier',codeChallenge:'fictional-challenge'}),generateAuthUrl:o=>{options=o;return'https://accounts.google.com/o/oauth2/v2/auth?state='+o.state;},getToken:async o=>{assert.equal(o.codeVerifier,'fictional-verifier');return{tokens:{id_token:'fictional-id-token'}};},verifyIdToken:async o=>{assert.equal(o.audience,googleEnv.GOOGLE_CLIENT_ID);return{getPayload:()=>({sub:'subject-1',email:'reader@srvmedia.com',email_verified:true,hd:'srvmedia.com',nonce:options.nonce,...payload})};}}),get options(){return options;}};
}
async function startLogin(app,mock){const start=await app(new Request(env.APP_URL+'/api/auth/google/start'));assert.equal(start.status,303);return {cookie:start.headers.getSetCookie()[0].split(';')[0],state:mock.options.state};}
async function finishLogin(app,start){return app(new Request(env.APP_URL+'/api/auth/google/callback?'+new URLSearchParams({code:'fictional-code',state:start.state}),{headers:{cookie:start.cookie}}));}

test('Google sign-in binds state, nonce, PKCE, verified Workspace identity and allowlisted active users, returning separate cookies',async()=>{
 const f=await fixture();try{
  await f.store.saveAppUser({name:'Reader',email:'reader@srvmedia.com',role:'application_user'},recoveryUser());
  const mock=mockGoogle(),app=createApi(f.store,googleEnv,{googleClientFactory:mock.factory}),start=await startLogin(app,mock);
  assert.equal(mock.options.code_challenge_method,'S256');assert.deepEqual(mock.options.scope,['openid','email','profile']);
  const bad=await finishLogin(app,{...start,state:'tampered'});assert(bad.headers.get('location').includes('auth_error=failed'));
  const result=await finishLogin(app,start);assert.equal(result.headers.get('location'),'/manage');assert.equal(result.headers.getSetCookie().length,2);
  const cookie=result.headers.getSetCookie().find(c=>c.startsWith('srv_admin=')).split(';')[0];assert(result.headers.getSetCookie()[0].includes('HttpOnly'));assert(result.headers.getSetCookie()[0].includes('Secure'));
  const session=await(await app(new Request(env.APP_URL+'/api/session',{headers:{cookie}}))).json();assert.equal(session.user.role,'application_user');assert(!session.user.permissions.manage_settings);
  const headers={cookie,origin:env.APP_URL,'x-csrf-token':session.csrf};
  await f.created();await f.created({...f.input(),pocIds:[f.people[1].id]});
  const visits=await(await app(new Request(env.APP_URL+'/api/admin/visits',{headers}))).json();assert.equal(visits.total,2);
  for(const path of ['/api/admin/settings','/api/admin/people','/api/admin/users','/api/admin/export'])assert.equal((await app(new Request(env.APP_URL+path,{headers}))).status,403,path);
  for(const path of ['/api/admin/people','/api/admin/cleanup','/api/admin/retry'])assert.equal((await app(new Request(env.APP_URL+path,{method:path.endsWith('people')?'PUT':'POST',headers,body:'{}'}))).status,403,path);
  assert.equal((await f.db.query("SELECT count(*) FROM audit WHERE action='staff_signed_in' AND actor='reader@srvmedia.com'")).rows[0].count,1);
 }finally{await f.close();}
});
test('Google callbacks reject unapproved users, unverified email, wrong nonce and wrong hosted domain',async()=>{
 const f=await fixture();try{
  const cases=[{}, {email_verified:false},{nonce:'wrong'}, {hd:'other.example'}];
  for(const payload of cases){const mock=mockGoogle(payload),app=createApi(f.store,googleEnv,{googleClientFactory:mock.factory}),response=await finishLogin(app,await startLogin(app,mock));assert(response.headers.get('location').includes('auth_error='));assert(!response.headers.getSetCookie().some(c=>c.startsWith('srv_admin=')));}
 }finally{await f.close();}
});
test('Admin permissions are read fresh for every API request, cannot grant themselves master rights, and deactivation revokes sessions',async()=>{
 const f=await fixture();try{
  const saved=await f.store.saveAppUser({email:'admin@srvmedia.com',name:'Admin',role:'admin'},recoveryUser());await f.store.authorizeGoogle({email:saved.email,sub:'admin-sub'});
  const csrf='fictional-csrf',cookie='srv_admin='+sign({purpose:'admin',provider:'google',userId:saved.id,sub:'admin-sub',hostedDomain:'srvmedia.com',role:'super_admin',csrf,exp:Date.now()+600000},env.SESSION_SECRET),app=createApi(f.store,googleEnv),headers={cookie,origin:env.APP_URL,'x-csrf-token':csrf};
  assert.equal((await app(new Request(env.APP_URL+'/api/admin/settings',{headers}))).status,200);
  assert.equal((await app(new Request(env.APP_URL+'/api/admin/users',{method:'PUT',headers,body:JSON.stringify({email:'forged@srvmedia.com',role:'super_admin'})}))).status,403);
  await f.store.saveAppUser({...saved,permissions:{...saved.permissions,manage_settings:false,manage_people:false}},recoveryUser());
  assert.equal((await app(new Request(env.APP_URL+'/api/admin/settings',{headers}))).status,403);assert.equal((await app(new Request(env.APP_URL+'/api/admin/people',{headers}))).status,403);
  await f.store.saveAppUser({...saved,active:false},recoveryUser());assert.equal((await app(new Request(env.APP_URL+'/api/session',{headers}))).status,401);
 }finally{await f.close();}
});
test('the last Google Super Admin is protected and password recovery can be disabled',async()=>{
 const f=await fixture();try{
  const master=await f.store.saveAppUser({email:'master@srvmedia.com',role:'super_admin'},recoveryUser());
  await assert.rejects(f.store.saveAppUser({...master,active:false},recoveryUser()),/at least one active/);
  const app=createApi(f.store,{...googleEnv,DISABLE_PASSWORD_LOGIN:'true'});
  const response=await app(new Request(env.APP_URL+'/api/login',{method:'POST',headers:{origin:env.APP_URL},body:JSON.stringify({password:env.ADMIN_PASSWORD})}));assert.equal(response.status,403);
  const legacy='srv_admin='+sign({purpose:'admin',csrf:'test',exp:Date.now()+60000},env.SESSION_SECRET);assert.equal((await app(new Request(env.APP_URL+'/api/session',{headers:{cookie:legacy}}))).status,401);
 }finally{await f.close();}
});


test('Super Admin grants and revokes both attendance actions for an Application User with one setting',async()=>{
 const f=await fixture();
 try{
  const saved=await f.store.saveAppUser({email:'reception@srvmedia.com',role:'application_user'},recoveryUser());
  assert.deepEqual(saved.permissions,defaultPermissions('application_user'));
  const sub='reception-sub',csrf='reception-csrf';
  await f.store.authorizeGoogle({email:saved.email,sub});
  const stamp=Date.now()+600000;
  const userToken=sign({purpose:'admin',provider:'google',userId:saved.id,sub,hostedDomain:'srvmedia.com',csrf,exp:stamp},env.SESSION_SECRET);
  const masterToken=sign({purpose:'admin',csrf,exp:stamp},env.SESSION_SECRET);
  const app=createApi(f.store,googleEnv);
  const request=(path,{token=userToken,method='GET',body}={})=>app(new Request(env.APP_URL+path,{
   method,headers:{cookie:'srv_admin='+token,origin:env.APP_URL,'x-csrf-token':csrf,'content-type':'application/json'},
   ...(body?{body:JSON.stringify(body)}:{})
  }));
  const configure=async permissions=>{
   const response=await request('/api/admin/users',{token:masterToken,method:'PUT',body:{...saved,permissions}});
   assert.equal(response.status,200,await response.clone().text());
   return response.json();
  };
  const registration={...f.input(),company:'Example',designation:'Guest',privacyConsent:true};
  const {visit,detail}=await f.created();
  const checkout=()=>request('/api/admin/checkout',{method:'POST',body:{visitId:visit.id,memberIds:[detail.members[0].id]}});
  assert.equal((await request('/api/admin/register',{method:'POST',body:registration})).status,403);
  assert.equal((await checkout()).status,403);

  const missingHistory=await configure({view_visits:false,manage_attendance:true});
  assert.equal(missingHistory.permissions.manage_attendance,false);
  assert.equal(missingHistory.permissions.register_visitors,false);
  assert.equal(missingHistory.permissions.check_out_visitors,false);

  const checkInOnly=await configure({view_visits:false,register_visitors:true,check_out_visitors:false,manage_users:true});
  assert.equal(checkInOnly.role,'application_user');
  assert.equal(checkInOnly.permissions.register_visitors,true);
  assert.equal(checkInOnly.permissions.check_out_visitors,false);
  assert.equal(checkInOnly.permissions.manage_attendance,null);
  assert.equal(checkInOnly.permissions.manage_users,false);
  assert.equal((await request('/api/admin/visits')).status,403);
  assert.equal((await checkout()).status,403);
  assert.equal((await request('/api/admin/register',{method:'POST',body:registration})).status,201);
  const assisted=(await f.store.list({})).rows.find(row=>row.registered_by===saved.email);
  assert(assisted);

  const savedLegacy=await configure({...checkInOnly.permissions,manage_settings:true});
  assert.equal(savedLegacy.permissions.register_visitors,true);
  assert.equal(savedLegacy.permissions.check_out_visitors,false);

  const both=await configure({view_visits:true,manage_attendance:true,manage_users:true});
  assert.equal(both.permissions.manage_attendance,true);
  assert.equal(both.permissions.register_visitors,true);
  assert.equal(both.permissions.check_out_visitors,true);
  assert.equal((await request('/api/admin/register',{method:'POST',body:{...registration,requestKey:f.input().requestKey}})).status,201);
  assert.equal((await request('/api/admin/settings')).status,403);
  assert.equal((await request('/api/admin/users',{method:'PUT',body:{...saved,role:'super_admin'}})).status,403);
  const confirmed=await checkout();
  assert.equal(confirmed.status,200,await confirmed.clone().text());
  assert.equal((await confirmed.json()).members[0].checked_out_by,saved.email);

  await configure({view_visits:true,manage_attendance:false,register_visitors:true,check_out_visitors:true});
  assert.equal((await request('/api/admin/register',{method:'POST',body:registration})).status,403);
  assert.equal((await checkout()).status,403,'an existing session loses revoked checkout access immediately');
 }finally{await f.close();}
});

test('Super Admin can assign every operational permission to either role and retains exclusive user administration',()=>{
 const requested=defaultPermissions('super_admin');
 for(const role of ['application_user','admin']){
  const assigned=permissionsFor(role,requested);
  assert.equal(assigned.manage_users,false);
  for(const key of Object.keys(requested).filter(key=>key!=='manage_users')) assert.equal(assigned[key],true,key);
 }
});
