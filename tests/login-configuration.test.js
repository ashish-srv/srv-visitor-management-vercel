import test from 'node:test';
import assert from 'node:assert/strict';
import {createApi} from '../server/api.js';
import {passwordHash} from '../server/security.js';
import {passwordEnabled,passwordLoginStatus} from '../server/google-auth.js';
import {env} from './helpers.js';
const store={rateLimit:async()=>{},recordSignIn:async()=>{}};
const status=app=>app(new Request(env.APP_URL+'/api/auth/status')).then(r=>r.json());
const login=(app,password)=>app(new Request(env.APP_URL+'/api/login',{method:'POST',headers:{origin:env.APP_URL,'content-type':'application/json'},body:JSON.stringify({password})}));
test('login availability explains missing, short and intentionally disabled configuration without exposing credentials',async()=>{
 for(const [config,expected]of [[{ADMIN_PASSWORD:undefined},'not_configured'],[{ADMIN_PASSWORD:'q7Nz9'},'too_short'],[{DISABLE_PASSWORD_LOGIN:'true'},'disabled'],[{},'available']]){
  const runtime={...env,...config},app=createApi(store,runtime),body=await status(app);
  assert.equal(body.passwordStatus,expected);assert.equal(body.passwordEnabled,expected==='available');
  assert.equal(passwordLoginStatus(runtime),expected);assert.equal(passwordEnabled(runtime),expected==='available');
  if(runtime.ADMIN_PASSWORD)assert(!JSON.stringify(body).includes(runtime.ADMIN_PASSWORD));
  if(expected!=='available')assert.equal((await login(app,runtime.ADMIN_PASSWORD||'Fictional-password')).status,403);
 }
});
test('a changed valid management password works and the previous plaintext password is rejected',async()=>{
 const updated='Fictional-new-password-2026',app=createApi(store,{...env,ADMIN_PASSWORD:updated});
 assert.equal((await status(app)).passwordStatus,'available');
 assert.equal((await login(app,env.ADMIN_PASSWORD)).status,401);
 const result=await login(app,updated);assert.equal(result.status,200);
 const data=await result.json();assert.equal(data.user.role,'super_admin');assert(data.csrf);assert(result.headers.get('set-cookie').includes('HttpOnly'));
 assert(!JSON.stringify(data).includes(updated));
});
test('the configured password hash still takes precedence over plaintext and explicit disabling still blocks both',async()=>{
 const hashed='Fictional-hashed-password-only',hash=passwordHash(hashed),runtime={...env,ADMIN_PASSWORD_HASH:hash},app=createApi(store,runtime);
 const body=await status(app);assert.equal(body.passwordStatus,'available');assert(!JSON.stringify(body).includes(hash));
 assert.equal((await login(app,env.ADMIN_PASSWORD)).status,401);assert.equal((await login(app,hashed)).status,200);
 const disabled=createApi(store,{...runtime,DISABLE_PASSWORD_LOGIN:'true'});assert.equal((await status(disabled)).passwordStatus,'disabled');assert.equal((await login(disabled,hashed)).status,403);
});
