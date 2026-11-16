import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createApi} from '../server/api.js';
import {sign,verify} from '../server/security.js';
import {env} from './helpers.js';

function setup() {
  const uploads = [];
  let enabled = true;
  const store = {rateLimit:async()=>{}, settings:async()=>({enabled})};
  const storage = {
    status:async()=>({connected:true}),
    upload:async(body, claim)=>{uploads.push({body,claim});return {id:randomUUID(),name:body.name,size:100};}
  };
  const api = createApi(store, env, {storage});
  const body = {requestKey:randomUUID(), phone:'+12025550123', privacyConsent:true, assisted:false, memberId:randomUUID(), name:'Test Visitor', photoData:'data:image/jpeg;base64,AAAA'};
  const request = (data=body, path='/api/public/photos', headers={}) => api(new Request(env.APP_URL+path, {
    method:'POST', headers:{origin:env.APP_URL,'content-type':'application/json',...headers}, body:JSON.stringify(data)
  }));
  return {request,body,uploads,storage,close:()=>{enabled=false;}};
}

test('one photo request validates consent and registration ownership before handing the image to Drive',async()=>{
  const f=setup(),response=await f.request();
  assert.equal(response.status,200);assert.equal(f.uploads.length,1);assert.equal(f.uploads[0].claim.requestKey,f.body.requestKey);
  assert.equal(f.uploads[0].claim.purpose,'visitor_photos');
});

test('the combined upload enforces origin, consent, mobile, enabled registration and staff authorization',async()=>{
  const f=setup();
  for(const change of [{privacyConsent:false},{phone:'bad'},{requestKey:'bad'},{assisted:true}]) {
    const response=await f.request({...f.body,...change});assert(response.status>=400);assert.equal(f.uploads.length,0);
  }
  assert.equal((await f.request(f.body,undefined,{origin:'https://other.example'})).status,403);
  f.close();assert.equal((await f.request()).status,503);assert.equal(f.uploads.length,0);
});

test('assisted uploads require the staff session and its CSRF token',async()=>{
  const f=setup(),csrf='photo-test-csrf',cookie='srv_admin='+sign({purpose:'admin',csrf,exp:Date.now()+60000},env.SESSION_SECRET);
  assert.equal((await f.request({...f.body,assisted:true},undefined,{cookie})).status,403);
  assert.equal((await f.request({...f.body,assisted:true},undefined,{cookie,'x-csrf-token':csrf})).status,200);
  assert.equal(f.uploads.length,1);
});

test('older forms can still prepare and use a signed grant but invalid tokens cannot fall back to direct authorization',async()=>{
  const f=setup(),grant=await f.request(f.body,'/api/public/photos/prepare'),{token}=await grant.json();
  assert.equal(grant.status,200);assert.equal(verify(token,env.SESSION_SECRET,'visitor_photos').requestKey,f.body.requestKey);
  assert.equal((await f.request({memberId:f.body.memberId,name:f.body.name,photoData:f.body.photoData,token})).status,200);
  assert.equal((await f.request({...f.body,token:'invalid-token'})).status,401);assert.equal(f.uploads.length,1);
});
