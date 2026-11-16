import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture,env } from './helpers.js';
import { createApi } from '../server/api.js';
import { personInput } from '../server/domain.js';
import { sign } from '../server/security.js';
import { recoveryUser } from '../src/permissions.js';

const csrf='test-user-people-csrf';
const cookie='srv_admin='+sign({purpose:'admin',csrf,exp:Date.now()+600000},env.SESSION_SECRET);
const headers={cookie,origin:env.APP_URL,'x-csrf-token':csrf,'content-type':'application/json'};
const save=(app,body)=>app(new Request(env.APP_URL+'/api/admin/users',{method:'PUT',headers,body:JSON.stringify(body)}));

test('Super Admin can add existing hosts and fixed recipients using their authoritative identity and selected role',async()=>{
 const f=await fixture();try{
  const app=createApi(f.store,env),before=await f.store.people();
  for(const [person,role] of [[f.people[0],'application_user'],[f.people[2],'admin']]){
   const response=await save(app,{personId:person.id,name:'Forged browser name',email:'other@example.com',role,permissions:role==='application_user'?{manage_attendance:true,manage_users:true}:{manage_settings:false}});
   assert.equal(response.status,200,await response.clone().text());
   const account=await response.json();
   assert.equal(account.name,person.name);assert.equal(account.email,person.email);assert.equal(account.role,role);assert(account.active);assert(!account.google_linked);
   assert(!account.permissions.manage_users);assert(!account.permissions.manage_settings);assert.equal(account.permissions.check_out_visitors,true);
   const audit=(await f.db.query("SELECT detail FROM audit WHERE action='application_user_saved' AND detail->>'userId'=$1",[account.id])).rows[0].detail;
   assert.equal(audit.sourcePersonId,person.id);assert.equal(audit.role,role);
   const identity=await f.store.authorizeGoogle({email:person.email,sub:'source-person-'+person.id});
   assert.equal(identity.id,account.id);assert.equal(identity.role,role);
  }
  assert.deepEqual(await f.store.people(),before,'Granting application access does not alter host/fixed-recipient records');
  const response=await app(new Request(env.APP_URL+'/api/admin/users/people',{headers}));assert.equal(response.status,200);
  const candidates=await response.json();assert.equal(candidates.length,3);
  for(const person of [f.people[0],f.people[2]])assert(candidates.find(p=>p.id===person.id).application_user_id);
  assert.equal(candidates.find(p=>p.id===f.people[1].id).application_user_id,null);
  assert(candidates.every(p=>!('phone'in p)&&!('google_sub'in p)));
 }finally{await f.close();}
});

test('source-person creation prevents missing contacts, stale IDs, duplicates and implicit account reactivation',async()=>{
 const f=await fixture();try{
  const app=createApi(f.store,env),missing=personInput({name:'Host without email',is_poc:true});await f.store.savePerson(missing);
  const get=()=>app(new Request(env.APP_URL+'/api/admin/users/people',{headers}));
  assert((await(await get()).json()).some(p=>p.id===missing.id&&!p.email));
  let response=await save(app,{personId:missing.id,role:'application_user'});assert.equal(response.status,400);assert((await response.json()).error.includes('Add an email'));
  response=await save(app,{personId:randomUUID(),role:'application_user'});assert.equal(response.status,404);
  response=await save(app,{personId:'invalid',role:'application_user'});assert.equal(response.status,400);
  const existing=await f.store.saveAppUser({email:f.people[0].email,role:'admin',active:false},recoveryUser());
  response=await save(app,{personId:f.people[0].id,role:'super_admin',active:true});assert.equal(response.status,409);
  response=await save(app,{id:existing.id,personId:f.people[1].id,role:'super_admin'});assert.equal(response.status,400);
  const accounts=await f.store.appUsers();assert.equal(accounts.length,1);assert.equal(accounts[0].role,'admin');assert.equal(accounts[0].active,false);
  assert.equal((await(await get()).json()).find(p=>p.id===f.people[0].id).application_user_id,existing.id);
  await f.store.savePerson({...f.people[1],email:'updated@example.com'});
  response=await save(app,{personId:f.people[1].id,email:f.people[1].email,role:'application_user'});assert.equal(response.status,200);assert.equal((await response.json()).email,'updated@example.com');
 }finally{await f.close();}
});

test('only Super Admin may list candidates or grant access from a host/fixed recipient',async()=>{
 const f=await fixture();try{
  const app=createApi(f.store,env);
  assert.equal((await app(new Request(env.APP_URL+'/api/admin/users/people'))).status,401);
  for(const role of ['admin','application_user']){
   const account=await f.store.saveAppUser({email:role+'@srvmedia.com',role},recoveryUser()),sub=role+'-subject';
   await f.store.authorizeGoogle({email:account.email,sub});
   const session='srv_admin='+sign({purpose:'admin',provider:'google',userId:account.id,sub,hostedDomain:'srvmedia.com',csrf,exp:Date.now()+600000},env.SESSION_SECRET);
   const scoped=createApi(f.store,{...env,GOOGLE_CLIENT_ID:'test-client',GOOGLE_CLIENT_SECRET:'test-secret',GOOGLE_ALLOWED_DOMAINS:'srvmedia.com'});
   const auth={...headers,cookie:session};
   assert.equal((await scoped(new Request(env.APP_URL+'/api/admin/users/people',{headers:auth}))).status,403);
   assert.equal((await scoped(new Request(env.APP_URL+'/api/admin/users',{method:'PUT',headers:auth,body:JSON.stringify({personId:f.people[0].id,role:'super_admin'})}))).status,403);
  }
 }finally{await f.close();}
});
