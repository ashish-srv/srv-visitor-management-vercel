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
 for(const file of ['01-delivery.json','02-whatsapp-actions.json','03-shared-whatsapp-router.json']){
  const w=JSON.parse(readFileSync(new URL('../n8n/'+file,import.meta.url),'utf8')),names=new Set(w.nodes.map(n=>n.name));
  assert.equal(w.active,false);assert.equal(names.size,w.nodes.length);
  for(const n of w.nodes){assert.equal(n.credentials,undefined);if(n.type==='n8n-nodes-base.code')new (Object.getPrototypeOf(async function(){}).constructor)('$json','$','$input',n.parameters.jsCode);}
  for(const [from,c]of Object.entries(w.connections)){assert(names.has(from));for(const branch of c.main)for(const edge of branch)assert(names.has(edge.node));}
 }
});
test('SMTP preserves the configured From and Reply-to, supports UTF-8 and prevents header injection',()=>{
 const j={id:'job',claim_token:'claim',payload:{from:{email:'communications@example.com',name:'SRV Media'},to:'visitor@example.com',replyTo:'desk@example.com',subject:'Welcome नमस्ते\r\nBcc: injected@example.com',html:'<p>Hello, नमस्ते</p>'}};
 const r=run('Prepare email',j).json;
 assert.equal(r.emailValid,true);assert.equal(r.smtp.from,'"SRV Media" <communications@example.com>');assert.equal(r.smtp.to,j.payload.to);assert.equal(r.smtp.replyTo,j.payload.replyTo);assert.equal(r.smtp.html,j.payload.html);assert(r.smtp.subject.includes('\u0928\u092e\u0938\u094d\u0924\u0947'));assert(!/[\r\n]/.test(r.smtp.subject));
 const n=workflow.nodes.find(n=>n.name==='Send email via SMTP');
 assert.equal(n.type,'n8n-nodes-base.emailSend');assert.equal(n.typeVersion,2.1);assert.equal(n.retryOnFail,false);assert.equal(n.parameters.fromEmail,'={{ $json.smtp.from }}');assert.equal(n.parameters.toEmail,'={{ $json.smtp.to }}');assert.equal(n.parameters.options.replyTo,'={{ $json.smtp.replyTo }}');assert.equal(n.parameters.options.appendAttribution,false);assert.equal(n.parameters.options.allowUnauthorizedCerts,false);
 assert(!JSON.stringify(workflow).includes('gmailOAuth2'));assert(!JSON.stringify(workflow).includes('gmail.googleapis.com'));
});
test('invalid email fields are blocked before SMTP with no fallback sender',()=>{
 const payload={from:{email:'communications@example.com',name:'SRV Media'},to:'visitor@example.com',subject:'Welcome',html:'<p>Hello</p>'};
 assert.equal(run('Prepare email',{payload}).json.smtp.replyTo,payload.from.email);
 for(const patch of [{from:{...payload.from,email:''}},{from:{...payload.from,email:'sender@example.com\r\nBcc:other@example.com'}},{to:'one@example.com,two@example.com'},{replyTo:'desk@example.com\nBcc:other@example.com'},{html:{path:'/private-file'}}])assert.equal(run('Prepare email',{payload:{...payload,...patch}}).json.emailValid,false);
 const invalid=run('Prepare email',{id:'job',claim_token:'claim',payload:{...payload,to:'bad-address'}}).json;
 assert.equal(invalid.smtp,undefined);
 const result=run('Report invalid email',invalid).json;assert.equal(result.id,'job');assert.equal(result.claimToken,'claim');assert.equal(result.status,'failed');assert.equal(result.providerId,'');
 const branches=workflow.connections['Email fields are valid'].main;
 assert.equal(branches[0][0].node,'Send email via SMTP');assert.equal(branches[1][0].node,'Report invalid email');
});

test('SMTP records confirmed acceptance, definite rejection and ambiguous sends without exposing provider errors',()=>{
 const lookup={'Prepare email':{id:'job',claim_token:'claim',smtp:{to:'visitor@example.com'}}};
 const accepted={accepted:['Visitor@example.com'],rejected:[],pending:[],response:'250 2.0.0 queued',messageId:'<smtp-message-id>'};
 const result=run('Email delivery result',accepted,lookup).json;assert.equal(result.status,'sent');assert.equal(result.providerId,accepted.messageId);assert.equal(result.error,'');assert.equal(result.claimToken,'claim');
 assert.equal(run('Email delivery result',{...accepted,accepted:[{address:'visitor@example.com'}]},lookup).json.status,'sent');
 for(const response of [{accepted:[],rejected:['visitor@example.com'],response:'550 5.1.1 denied'},{error:{responseCode:535,message:'secret-password-value'}}]){
  const failed=run('Email delivery result',response,lookup).json;assert.equal(failed.status,'failed');assert(!failed.error.includes('secret-password-value'));
 }
 for(const response of [{error:'Timeout: secret-password-value'},{...accepted,error:'Connection lost'},{...accepted,pending:['visitor@example.com']},{messageId:'<id>'},{...accepted,accepted:['someone-else@example.com']},{...accepted,response:''}]){
  const unknown=run('Email delivery result',response,lookup).json;assert.equal(unknown.status,'unknown');assert.equal(unknown.providerId,'');assert(!unknown.error.includes('secret-password-value'));
 }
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
 const store={list:async()=>({rows:[v]}),membersFor:async()=>[],exportAudit:async()=>[{reference:v.reference,at:v.finalized_at,actor:v.finalized_by,action:'visit_approved',channel:'email/link',detail:{}}]};
 const app=createApi(store,env);
 const csv=await app(new Request(env.APP_URL+'/api/admin/export?format=csv',{headers:{cookie}}));assert.equal(csv.status,200);assert((await csv.text()).includes("'=HYPERLINK"));
 const response=await app(new Request(env.APP_URL+'/api/admin/export?format=xlsx',{headers:{cookie}}));assert.equal(response.status,200);
 const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await response.arrayBuffer()));assert.equal(book.worksheets.length,3);assert.equal(book.worksheets[0].getCell('C2').value,"'=HYPERLINK(\"bad\")");assert.equal(book.getWorksheet('Approvals and audit').getCell('C2').value,'Fixed Approver');
});
