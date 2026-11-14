import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,env} from './helpers.js';
import {createApi} from '../server/api.js';
import {sign} from '../server/security.js';
test('the old cleanup API cannot delete pending, approved or rejected history, even for Super Admin',async()=>{
 const f=await fixture();try{
  const a=await f.created(),b=await f.created(),c=await f.created();
  await f.store.decide({visitId:b.visit.id,approverId:b.detail.approvals.find(a=>a.roles.includes('poc')).id},'approve','','test');
  for(const host of c.detail.approvals.filter(a=>a.roles.includes('poc')))await f.store.decide({visitId:c.visit.id,approverId:host.id},'reject','Unavailable for meeting','test');
  const csrf='retention-test',cookie='srv_admin='+sign({purpose:'admin',csrf,exp:Date.now()+60000},env.SESSION_SECRET),app=createApi(f.store,env),headers={cookie,origin:env.APP_URL,'x-csrf-token':csrf};
  for(const path of ['/api/admin/cleanup/preview','/api/admin/cleanup']){
   const response=await app(new Request(env.APP_URL+path,{method:'POST',headers,body:JSON.stringify({from:'2000-01-01',to:'2099-12-31',confirmation:'DELETE',password:env.ADMIN_PASSWORD,selectedIds:[a.visit.id,b.visit.id,c.visit.id]})}));assert.equal(response.status,410);
  }
  assert.equal((await f.store.list({},1,true)).total,3);assert.equal((await f.store.detail(a.visit.id)).visit.status,'pending');assert.equal((await f.store.detail(b.visit.id)).visit.status,'approved');assert.equal((await f.store.detail(c.visit.id)).visit.status,'rejected');assert.equal(typeof f.store.cleanup,'undefined');
 }finally{await f.close();}
});
