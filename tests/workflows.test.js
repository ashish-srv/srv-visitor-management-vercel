import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi } from '../server/api.js';
import { sign } from '../server/security.js';
import ExcelJS from 'exceljs';
const workflow=JSON.parse(readFileSync(new URL('../n8n/01-delivery.json',import.meta.url),'utf8'));
function run(name,json,lookup={}){
 const source=workflow.nodes.find(n=>n.name===name).parameters.jsCode;
 return new Function('$json','$','$input',source)(json,name=>({item:{json:lookup[name]},first:()=>({json:lookup[name]})}),{first:()=>({json}),all:()=>[{json}]});
}
test('generated workflows are inactive, contain no embedded credentials and have valid connections and JavaScript nodes',()=>{
 for(const file of ['01-delivery.json','02-whatsapp-actions.json']){
  const w=JSON.parse(readFileSync(new URL('../n8n/'+file,import.meta.url),'utf8')),names=new Set(w.nodes.map(n=>n.name));
  assert.equal(w.active,false);assert.equal(names.size,w.nodes.length);
  for(const n of w.nodes){assert.equal(n.credentials,undefined);if(n.type==='n8n-nodes-base.code')new Function('$json','$','$input',n.parameters.jsCode);}
  for(const [from,c]of Object.entries(w.connections)){assert(names.has(from));for(const branch of c.main)for(const edge of branch)assert(names.has(edge.node));}
 }
});
test('Gmail MIME preserves authorized From and Reply-to, supports UTF-8 and prevents header injection',()=>{
 const j={id:'job',claim_token:'claim',payload:{from:{email:'communications@example.com',name:'SRV Media'},to:'visitor@example.com',replyTo:'desk@example.com',subject:'Welcome नमस्ते\r\nBcc: injected@example.com',html:'<p>Hello, नमस्ते</p>'}};
 const r=run('Prepare email',j).json,mime=Buffer.from(r.emailRaw,'base64url').toString();
 assert(mime.includes('<communications@example.com>'));assert(mime.includes('Reply-To: desk@example.com'));assert(!mime.includes('\r\nBcc:'));assert(!r.emailRaw.includes('='));assert(mime.includes(Buffer.from(j.payload.html).toString('base64')));
});
test('a missing sender alias is blocked and a valid accepted alias is allowed',()=>{
 const job={payload:{from:{email:'communications@example.com'}}},lookup={'Prepare email':job};
 assert.equal(run('Check sender permission',{statusCode:200,body:{sendAs:[{sendAsEmail:'personal@example.com',isPrimary:true}]}},lookup).json.authorized,false);
 assert.equal(run('Check sender permission',{statusCode:200,body:{sendAs:[{sendAsEmail:'communications@example.com',verificationStatus:'accepted'}]}},lookup).json.authorized,true);
});
test('provider errors distinguish confirmed failure from ambiguous acceptance and never store token bodies',()=>{
 const j={id:'job',claim_token:'claim'},lookup={'Prepare WhatsApp':j};
 const ok=run('WhatsApp delivery result',{statusCode:200,body:{messages:[{id:'wamid.test'}]}},lookup).json;assert.equal(ok.status,'sent');
 const failed=run('WhatsApp delivery result',{statusCode:400,body:{error:{code:132001,message:'secret-token-value'}}},lookup).json;assert.equal(failed.status,'failed');assert(!failed.error.includes('secret-token-value'));
 assert.equal(run('WhatsApp delivery result',{statusCode:500,body:{}},lookup).json.status,'unknown');
 assert.equal(run('WhatsApp delivery result',{error:'timeout'},lookup).json.status,'unknown');
});
test('CSV and Excel exports include matching data safely and the Excel audit sheet',async()=>{
 const env={APP_URL:'https://example.com',SESSION_SECRET:'fake-session-secret-at-least-32-chars',ADMIN_PASSWORD:'fictional-recovery-password'},csrf='fake-csrf';
 const cookie='srv_admin='+sign({purpose:'admin',exp:Date.now()+10000,csrf},env.SESSION_SECRET);
 const v={id:'visit',reference:'VIS-EXAMPLE',created_at:'2026-10-28T05:00:00Z',visitor_name:'=HYPERLINK("bad")',email:'visitor@example.com',phone:'+919876543210',requested_names:['Person One','Person Two'],purpose:'Meeting',status:'approved',finalized_by:'Fixed Approver',finalized_at:'2026-10-28T05:05:00Z',whatsapp_consent:true};
 const store={list:async()=>({rows:[v]}),exportAudit:async()=>[{reference:v.reference,at:v.finalized_at,actor:v.finalized_by,action:'visit_approved',channel:'email/link',detail:{}}]};
 const app=createApi(store,env);
 const csv=await app(new Request(env.APP_URL+'/api/admin/export?format=csv',{headers:{cookie}}));assert.equal(csv.status,200);assert((await csv.text()).includes("'=HYPERLINK"));
 const response=await app(new Request(env.APP_URL+'/api/admin/export?format=xlsx',{headers:{cookie}}));assert.equal(response.status,200);
 const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await response.arrayBuffer()));assert.equal(book.worksheets.length,2);assert.equal(book.worksheets[0].getCell('C2').value,"'=HYPERLINK(\"bad\")");assert.equal(book.worksheets[1].getCell('C2').value,'Fixed Approver');
});
