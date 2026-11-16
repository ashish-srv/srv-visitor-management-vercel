import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createApi} from '../server/api.js';
import {waSignature} from '../server/security.js';
import {verificationLabel} from '../scripts/lib/shared-whatsapp-router.mjs';

const workflow=JSON.parse(readFileSync(new URL('../n8n/03-shared-whatsapp-router.json',import.meta.url),'utf8'));
const get=name=>workflow.nodes.find(node=>node.name===name);
const source=name=>get(name).parameters.jsCode;
function run(name,items,helpers={},lookup={}){
 // n8n Code does not guarantee globals such as URL, require, process or Buffer.
 const context=vm.createContext({$json:items[0]?.json,$input:{first:()=>items[0],all:()=>items},$:name=>({first:()=>lookup[name]}),helpers});
 return vm.runInContext(`(async function(){${source(name)}\n}).call({helpers})`,context);
}
const config={phoneNumberId:'123456789',visitorWebhookUrl:'https://automation.example/webhook/srv-visitor-whatsapp-action',csatWebhookUrl:'https://automation.example/webhook/csat-whatsapp-inbound'};
const metaSecret='fictional-meta-app-secret-for-tests';
const env={APP_URL:'https://reception.example',SESSION_SECRET:'fictional-session-secret-for-testing-32-chars',N8N_WEBHOOK_SECRET:'fictional-reception-secret-testing-32-chars'};
const hostId='06ba0755-5c44-4e77-9111-2817d1af0b60';
const visitorPayload=action=>`rms|${action}|${hostId}|${waSignature(hostId,env.SESSION_SECRET)}`;
const textMessage=(text='5',id='wamid.csat')=>({type:'text',from:'919876543210',id,timestamp:'1793200000',text:{body:text},context:{id:'wamid.original'}});
const buttonMessage=(payload=visitorPayload('approve'),id='wamid.visitor')=>({type:'button',from:'919876543210',id,timestamp:'1793200001',button:{text:'Approve',payload}});
function envelope(messages){return{object:'whatsapp_business_account',entry:[{id:'waba-fictional',changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{display_phone_number:'919000000000',phone_number_id:config.phoneNumberId},contacts:[{wa_id:'919876543210',profile:{name:'Fictional host'}}],messages}}]}]};}
const hmac=raw=>createHmac('sha256',metaSecret).update(raw).digest('hex');
async function verified(body){
 const raw=Buffer.from(JSON.stringify(body));
 return (await run('Read verified Meta event',[{json:{headers:{'x-hub-signature-256':'sha256='+hmac(raw)},calculatedSignature:hmac(raw)}}],{getBinaryDataBuffer:async()=>raw}))[0].json;
}
async function routes(body){return (await run('Split verified messages',[{json:{...await verified(body),config}}])).map(item=>item.json);}

test('visitor quick-reply payloads are isolated from CSAT, while literal text and CSAT/birthday buttons remain CSAT',async()=>{
 for(const message of [buttonMessage(),{...buttonMessage(),type:'interactive',button:undefined,interactive:{type:'button_reply',button_reply:{id:visitorPayload('reject'),title:'Reject'}}},buttonMessage('rms|malformed')]){
  const jobs=await routes(envelope([message]));assert.equal(jobs.length,1);assert.equal(jobs[0].route,'visitor');assert.equal(jobs[0].targetUrl,config.visitorWebhookUrl);assert.equal(jobs[0].body.message.id,message.id);
 }
 for(const message of [textMessage('Approve'),textMessage(visitorPayload('approve')),textMessage('Thank you for the birthday wishes'),buttonMessage('csat|start'),buttonMessage('birthday|thank-you')]){
  const jobs=await routes(envelope([message]));assert.equal(jobs[0].route,'csat');assert.equal(jobs[0].targetUrl,config.csatWebhookUrl);assert.equal(jobs[0].body.entry[0].changes[0].value.messages[0].id,message.id);
 }
});

test('mixed batches split each message and preserve the original CSAT fields without forwarding visitor data',async()=>{
 const visitor={...buttonMessage(),from:'919111111111'},csat=textMessage(),body=envelope([visitor,csat]);
 body.entry[0].changes[0].value.contacts.push({wa_id:visitor.from,profile:{name:'Visitor-only contact'}});
 const before=JSON.stringify(body),jobs=await routes(body);assert.equal(jobs.length,2);assert.equal(jobs[0].route,'visitor');assert.equal(jobs[1].route,'csat');
 const forwarded=jobs[1].body, value=forwarded.entry[0].changes[0].value;
 assert.equal(forwarded.object,body.object);assert.equal(forwarded.entry[0].id,body.entry[0].id);assert.equal(value.messages.length,1);assert.equal(JSON.stringify(value.messages[0]),JSON.stringify(csat));assert.equal(value.metadata.phone_number_id,config.phoneNumberId);assert.equal(value.contacts.length,1);assert(!JSON.stringify(forwarded).includes(visitor.id));assert(!JSON.stringify(forwarded).includes('Visitor-only contact'));assert.equal(JSON.stringify(body),before);
 const multiple=envelope([textMessage('4','one')]);multiple.entry[0].changes.push({...multiple.entry[0].changes[0],value:{...multiple.entry[0].changes[0].value,messages:[buttonMessage(visitorPayload('reject'),'two')]}});multiple.entry.push({id:'other-entry',changes:[{...multiple.entry[0].changes[0],value:{...multiple.entry[0].changes[0].value,messages:[textMessage('done','three')]}}]});
 assert.equal((await routes(multiple)).length,3);
});

test('repeated message IDs inside a batch, status receipts and other phone-number events cannot become actions',async()=>{
 assert.equal((await routes(envelope([buttonMessage(),buttonMessage()]))).length,1);
 for(const body of [envelope([]),envelope([textMessage()])]){
  const value=body.entry[0].changes[0].value;
  if(value.messages.length)value.metadata.phone_number_id='different-phone';else{delete value.messages;value.statuses=[{id:'wamid.status',status:'delivered'}];}
  const jobs=await routes(body);assert.equal(jobs.length,1);assert.equal(jobs[0].route,'ignore');assert.equal(jobs[0].targetUrl,undefined);
 }
});

test('only signed raw bytes are routed; missing, wrong and tampered Meta signatures are rejected',async()=>{
 const original=envelope([textMessage()]),raw=Buffer.from(JSON.stringify(original));
 let reads=0;
 for(const supplied of [undefined,'sha256=bad','sha256='+'0'.repeat(64)]){
  const result=await run('Read verified Meta event',[{json:{headers:{'x-hub-signature-256':supplied},calculatedSignature:hmac(raw)}}],{getBinaryDataBuffer:async()=>{reads++;return raw;}});
  assert.equal(result[0].json.verified,false);assert.equal(result[0].json.statusCode,401);
 }
 assert.equal(reads,0);
 const tampered=Buffer.from(JSON.stringify(envelope([buttonMessage()])));
 const result=await run('Read verified Meta event',[{json:{headers:{'x-hub-signature-256':'sha256='+hmac(raw)},calculatedSignature:hmac(tampered)}}],{getBinaryDataBuffer:async()=>tampered});assert.equal(result[0].json.verified,false);
 const verifiedRaw=await run('Read verified Meta event',[{json:{headers:{'x-hub-signature-256':'sha256='+hmac(raw)},calculatedSignature:hmac(raw),body:envelope([buttonMessage()])}}],{getBinaryDataBuffer:async()=>raw});assert.equal(verifiedRaw[0].json.envelope.entry[0].changes[0].value.messages[0].type,'text');
 for(const invalidRaw of [Buffer.from('{'),Buffer.from('{}'),Buffer.alloc(1048577)]){
  const r=await run('Read verified Meta event',[{json:{headers:{'x-hub-signature-256':'sha256='+hmac(invalidRaw)},calculatedSignature:hmac(invalidRaw)}}],{getBinaryDataBuffer:async()=>invalidRaw});assert.equal(r[0].json.verified,false);assert.equal(r[0].json.statusCode,400);
 }
});

test('Crypto v1 consumes binary output; restoring the original webhook binary fixes the status-receipt 503 without bypassing signatures',async()=>{
 const body=envelope([]);delete body.entry[0].changes[0].value.messages;body.entry[0].changes[0].value.statuses=[{id:'wamid.probe',status:'delivered'}];
 const raw=Buffer.from(JSON.stringify(body)),binary={data:{data:raw.toString('base64'),mimeType:'application/json'}};
 const original={json:{headers:{'x-hub-signature-256':'sha256='+hmac(raw)},body},binary};
 // Native Crypto v1 returns JSON + HMAC but deliberately omits consumed binary.
 const cryptoOutput={json:{...original.json,calculatedSignature:hmac(raw)}};
 assert.equal(cryptoOutput.binary,undefined);
 const broken=(await run('Read verified Meta event',[cryptoOutput],{getBinaryDataBuffer:async()=>{throw new Error('No binary data exists.');}}))[0].json;
 assert.equal(broken.verified,false);assert.equal(broken.statusCode,503);
 const restored=await run('Restore signed raw body',[cryptoOutput],{}, {'Meta incoming messages':original});
 assert.equal(restored[0].binary.data.data,binary.data.data);assert.equal(restored[0].json.calculatedSignature,hmac(raw));
 const read=()=>Buffer.from(restored[0].binary.data.data,'base64');
 const verifiedEvent=(await run('Read verified Meta event',restored,{getBinaryDataBuffer:read}))[0].json;assert.equal(verifiedEvent.verified,true);
 const jobs=await run('Split verified messages',[{json:{...verifiedEvent,config}}]);assert.equal(jobs.length,1);assert.equal(jobs[0].json.route,'ignore');
 const ignored=await run('Ignore status receipt',jobs),result=(await run('Summarize forwarding',[ignored]))[0].json;
 assert.equal(result.statusCode,200);assert.equal(result.processed,0);assert.equal(result.ok,true);
 const tampered=await run('Restore signed raw body',[{json:{...cryptoOutput.json,headers:{'x-hub-signature-256':'sha256='+'0'.repeat(64)}}}],{}, {'Meta incoming messages':original});
 assert.equal((await run('Read verified Meta event',tampered,{getBinaryDataBuffer:read}))[0].json.verified,false);
 const connections=workflow.connections;
 assert.equal(connections['Calculate Meta signature'].main[0][0].node,'Restore signed raw body');assert.equal(connections['Restore signed raw body'].main[0][0].node,'Read verified Meta event');
 await assert.rejects(run('Restore signed raw body',[cryptoOutput],{}, {'Meta incoming messages':{json:original.json}}),/Raw Body/);
});

test('verification challenge is returned only for the derived token and correct request shape',async()=>{
 const token=createHmac('sha256',metaSecret).update(verificationLabel).digest('hex'),query={'hub.mode':'subscribe','hub.verify_token':token,'hub.challenge':'987654321'};
 const valid=(await run('Check Meta verification',[{json:{query,metaVerifyToken:token}}])).json;assert.equal(valid.valid,true);assert.equal(valid.challenge,query['hub.challenge']);
 for(const patch of [{'hub.verify_token':'0'.repeat(64)},{'hub.mode':'other'},{'hub.challenge':['123']},{'hub.challenge':'<script>'},{'hub.verify_token':undefined}]){
  const r=(await run('Check Meta verification',[{json:{query:{...query,...patch},metaVerifyToken:token}}])).json;assert.equal(r.valid,false);assert.equal(r.challenge,'');
 }
 for(const name of ['Get Meta verification token','Calculate expected verify token'])assert.equal(get(name).parameters.value,verificationLabel);
});

test('unverified events, test URLs, router loops and shared credentials in URLs are blocked',async()=>{
 await assert.rejects(run('Split verified messages',[{json:{verified:false,envelope:envelope([]),config}}]),/verified/);
 for(const patch of [{visitorWebhookUrl:'http://automation.example/webhook/visitor'},{visitorWebhookUrl:'https://automation.example/webhook-test/visitor'},{csatWebhookUrl:config.visitorWebhookUrl},{csatWebhookUrl:'https://user:password@automation.example/webhook/csat'},{csatWebhookUrl:'https://automation.example/webhook/csat?secret=private'},{csatWebhookUrl:'https://automation.example/webhook/srv-shared-whatsapp-inbound/'},{phoneNumberId:''}]){
  await assert.rejects(run('Split verified messages',[{json:{...await verified(envelope([textMessage()])),config:{...config,...patch}}}]));
 }
});

test('a destination failure is recorded without dropping other messages, and causes HTTP 503 for Meta retry',async()=>{
 const visitor=(await run('Visitor forwarding result',[{json:{statusCode:401,body:'private-response'}}])).json;
 const csat=(await run('CSAT forwarding result',[{json:{statusCode:200,body:'private-feedback'}}])).json;
 const result=(await run('Summarize forwarding',[{json:visitor},{json:csat}]))[0].json;assert.equal(result.ok,false);assert.equal(result.statusCode,503);assert.equal(result.processed,2);assert(!JSON.stringify(result).includes('private'));
 for(const response of [{error:'Timeout: private-value'},{statusCode:302},{statusCode:500}])assert.equal((await run('CSAT forwarding result',[{json:response}])).json.ok,false);
 const success=(await run('Summarize forwarding',[{json:csat},{json:{route:'ignore',ok:true}}]))[0].json;assert.equal(success.statusCode,200);assert.equal(success.processed,1);
 const c=workflow.connections;
 assert.equal(c['Visitor forwarding result'].main[0][0].node,'One incoming message at a time');assert.equal(c['CSAT forwarding result'].main[0][0].node,'One incoming message at a time');assert.equal(c['One incoming message at a time'].main[0][0].node,'Summarize forwarding');
 assert.equal(c['All destinations accepted'].main[1][0].node,'Report forwarding failure');
});

test('router uses compatible built-in Crypto v1 with empty required Secret fields and Reception auth only on visitor forwarding',()=>{
 assert.equal(workflow.active,false);assert.equal(get('Meta incoming messages').parameters.options.rawBody,true);
 for(const name of ['Calculate Meta signature','Calculate expected verify token','Get Meta verification token']){
  const node=get(name);assert.equal(node.type,'n8n-nodes-base.crypto');assert.equal(node.typeVersion,1);assert.equal(node.parameters.secret,'');assert.equal(node.parameters.action,'hmac');assert.equal(node.parameters.type,'SHA256');assert.equal(node.credentials,undefined);
 }
 assert.equal(get('Forward visitor button').parameters.genericAuthType,'httpHeaderAuth');assert.equal(get('Forward CSAT event').parameters.authentication,'none');
 for(const name of ['Forward visitor button','Forward CSAT event']){assert.equal(get(name).parameters.options.redirect.redirect.followRedirects,false);assert.equal(get(name).retryOnFail,false);assert.equal(get(name).onError,'continueRegularOutput');}
 assert.equal(get('Meta incoming messages').parameters.path,get('Meta verification request').parameters.path);assert.notEqual(get('Meta incoming messages').parameters.path,'csat-whatsapp-inbound');
 assert.equal(get('Return Meta challenge').parameters.respondWith,'text');assert.equal(get('Return Meta challenge').parameters.options.responseHeaders.entries[0].value,'text/plain; charset=utf-8');
});

test('legacy Crypto parameters produce the signed Meta callback and the same token on both verification branches',async()=>{
 // Simulate the built-in v1 HMAC operation with its exported parameter names,
 // using a real signed callback fixture rather than requiring a live n8n instance.
 const raw=Buffer.from(JSON.stringify(envelope([buttonMessage()])));
 const executeCrypto=(name,input)=>{
  const p=get(name).parameters,secret=metaSecret;
  assert.equal(p.encoding,'hex');assert.equal(p.type,'SHA256');
  const value=p.binaryData?raw:p.value;
  if(p.binaryData)assert.equal(p.binaryPropertyName,'data');
  return{...input,[p.dataPropertyName]:createHmac(p.type.toLowerCase(),secret).update(value).digest(p.encoding)};
 };
 const calculated=executeCrypto('Calculate Meta signature',{headers:{'x-hub-signature-256':'sha256='+hmac(raw)}});
 const event=(await run('Read verified Meta event',[{json:calculated}],{getBinaryDataBuffer:async()=>raw}))[0].json;assert.equal(event.verified,true);
 const token=executeCrypto('Get Meta verification token',{}).metaVerifyToken;
 const expected=executeCrypto('Calculate expected verify token',{query:{'hub.mode':'subscribe','hub.verify_token':token,'hub.challenge':'123456'}});
 const challenge=(await run('Check Meta verification',[{json:expected}])).json;assert.equal(challenge.valid,true);assert.equal(challenge.challenge,'123456');assert(!JSON.stringify(calculated).includes(metaSecret));assert(!JSON.stringify(expected).includes(metaSecret));
});

test('visitor app verifies the action signature and intended host phone after routing, while CSAT receives no visitor actions',async()=>{
 const host={id:hostId,name:'Fictional Host',roles:['poc'],phones:['+919876543210'],token_expires_at:new Date(Date.now()+3600000).toISOString()};
 const visit={id:'visit-fictional',reference:'VIS-TEST',status:'pending',is_final:false};let decisions=0;
 const store={whatsappContext:async()=>({approval:host,visit}),decide:async()=>{decisions++;return{status:'approved',isFinal:true,message:'Approved'};}};
 const app=createApi(store,env),send=message=>app(new Request(env.APP_URL+'/api/automation/whatsapp',{method:'POST',headers:{'content-type':'application/json','x-reception-secret':env.N8N_WEBHOOK_SECRET},body:JSON.stringify(message)}));
 const jobs=await routes(envelope([buttonMessage()]));assert.equal(jobs.length,1);assert.equal(jobs[0].route,'visitor');assert.equal((await send(jobs[0].body.message)).status,200);assert.equal(decisions,1);
 assert.equal((await send({...buttonMessage(),from:'919999999999'})).status,403);
 assert.equal((await send(buttonMessage('rms|approve|'+hostId+'|invalid-signature'))).status,403);assert.equal(decisions,1);
});


test('the in-place OTP patch routes a verified decline by original message ID without sending it to CSAT',async()=>{
 const paste=readFileSync(new URL('../n8n/03-otp-routing-paste.txt',import.meta.url),'utf8');
 const otpDecline={...buttonMessage('DID_NOT_REQUEST_CODE','wamid.decline'),context:{id:'wamid.original-otp'}};
 const missingContext={...otpDecline,id:'wamid.no-context',context:undefined};
 const malformedContext={...otpDecline,id:'wamid.bad-context',context:{id:'bad'}};
 const csat=textMessage('5');
 const approval=buttonMessage(visitorPayload('approve'));
 const trusted=await verified(envelope([missingContext,otpDecline,csat,approval,malformedContext]));
 const context=vm.createContext({$input:{first:()=>({json:{...trusted,config}})}});
 const jobs=JSON.parse(JSON.stringify(vm.runInContext(`(function(){${paste}})()`,context))).map(item=>item.json);
 assert.deepEqual(jobs.map(job=>job.route),['visitor','csat','visitor']);
 assert.deepEqual(jobs[0],{
  route:'visitor',targetUrl:'https://srv-visitor-management.vercel.app/api/automation/otp/cancel',
  body:{phone:otpDecline.from,messageId:otpDecline.context.id}
 });
 assert.deepEqual(jobs[1].body.entry[0].changes[0].value.messages,[csat]);
 assert.equal(jobs[1].targetUrl,config.csatWebhookUrl);
 assert.equal(jobs[2].targetUrl,config.visitorWebhookUrl);
 assert.deepEqual(jobs[2].body.message,approval);
 const forward=get('Forward visitor button').parameters;
 assert.equal(forward.genericAuthType,'httpHeaderAuth');
 assert.equal(forward.url,'={{ $json.targetUrl }}');
 assert.equal(forward.jsonBody,'={{ $json.body }}');
 const reset=vm.createContext({$input:{first:()=>({json:{...trusted,verified:false,config}})}});
 assert.throws(()=>vm.runInContext(`(function(){${paste}})()`,reset),/verified/);
});

test('visitor OTP cancellation accepts only the existing authenticated worker call and passes only sender and original ID to the store',async()=>{
 const calls=[];
 const api=createApi({async cancelPhoneVerification(body){calls.push(body);return{cancelled:false};}},env);
 const body={phone:'919876543210',messageId:'wamid.original-otp'};
 const send=secret=>api(new Request(env.APP_URL+'/api/automation/otp/cancel',{
  method:'POST',headers:{'content-type':'application/json',...(secret?{'x-reception-secret':secret}:{})},
  body:JSON.stringify(body)
 }));
 assert.equal((await send()).status,401);
 assert.equal(calls.length,0);
 const response=await send(env.N8N_WEBHOOK_SECRET);
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{cancelled:false});
 assert.deepEqual(calls,[body]);
});
