import { mkdirSync, writeFileSync } from 'node:fs';
import { verificationLabel, verifyMetaEvent, checkVerificationRequest, routeMetaMessages, routingResult, summarizeRouting } from './lib/shared-whatsapp-router.mjs';

// These exports intentionally contain no credential values or credential IDs.
// Select the account's existing credentials in the n8n editor after import.
const root = new URL('../n8n/',import.meta.url);mkdirSync(root,{recursive:true});
const node=(name,type,parameters,position,typeVersion=1,extra={})=>({id:name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),name,type,parameters,position,typeVersion,...extra});
const code=(name,jsCode,x,y)=>node(name,'n8n-nodes-base.code',{mode:'runOnceForEachItem',jsCode},[x,y],2);
const connection=(node,index=0)=>({node,type:'main',index});
const auth={authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth'};
const responseOptions={timeout:20000,response:{response:{fullResponse:true,neverError:true,responseFormat:'json'}}};
const request=(name,url,method,x,y,body,credential=auth,extra={})=>node(name,'n8n-nodes-base.httpRequest',{url,method,...credential,...(body?{sendBody:true,specifyBody:'json',jsonBody:body}:{}),options:responseOptions},[x,y],4.2,extra);
const iff=(name,expression,x,y)=>node(name,'n8n-nodes-base.if',{conditions:{options:{caseSensitive:true,leftValue:'',typeValidation:'strict',version:2},conditions:[{id:name,leftValue:expression,rightValue:true,operator:{type:'boolean',operation:'true',singleValue:true}}],combinator:'and'},options:{}},[x,y],2.2);
const config=()=>code('Configuration',"return {json:{appUrl:'https://YOUR-PROJECT.vercel.app'}};",240,100);
const app="$('Configuration').first().json.appUrl";
const nodes=[
 node('Dispatch webhook','n8n-nodes-base.webhook',{httpMethod:'POST',path:'srv-visitor-dispatch',authentication:'headerAuth',responseMode:'onReceived',options:{}},[0,0],2.1),
 node('Hourly recovery only','n8n-nodes-base.scheduleTrigger',{rule:{interval:[{field:'cronExpression',expression:'0 * * * *'}]}},[0,200],1.2),
 config(),
 request('Claim saved notifications',`={{ ${app} + '/api/automation/claim' }}`,'POST',490,100,'={{ {} }}'),
 node('Split jobs','n8n-nodes-base.code',{mode:'runOnceForAllItems',jsCode:"const r=$input.first().json; if(r.statusCode && r.statusCode!==200) throw new Error('Job claim failed. Check app URL and Reception app secret.'); const jobs=(r.body||r).jobs; if(!Array.isArray(jobs)) throw new Error('Invalid claim response'); return jobs.map((job,index)=>({json:{...job,__newBatch:true},pairedItem:{item:0}}));"},[720,100],2),
 node('One job at a time','n8n-nodes-base.splitInBatches',{batchSize:1,options:{reset:'={{ $json.__newBatch === true }}'}},[950,100],3),
 code('Remember claimed job','return {json:{...$json,__newBatch:false}};',1120,620),
 request('Check current decision',`={{ ${app} + '/api/automation/preflight' }}`,'POST',1340,620,'={{ {id:$json.id,claimToken:$json.claim_token} }}'),
 code('Attach checked job',"const r=$json;if(r.statusCode!==200)throw new Error('Notification preflight failed');return {json:{...$('Remember claimed job').item.json,send:(r.body||r).send===true,__newBatch:false}};",1560,620),
 iff('Notification is current','={{ $json.send === true }}',1780,620),
 iff('Email or WhatsApp',"={{ $json.channel === 'email' }}",1170,230),
 code('Prepare email',`const j=$json,p=j.payload;
const clean=s=>String(s||'').replace(/[\\u0000-\\u001f\\u007f]/g,' ').trim();
const address=value=>typeof value==='string' && !/[\\u0000-\\u0020\\u007f<>,;"\\\\]/.test(value) && /^[^@]+@[^@]+\\.[^@]+$/.test(value);
const valid=p && p.from && address(p.from.email) && address(p.to) && address(p.replyTo||p.from.email) && typeof p.from.name==='string' && typeof p.subject==='string' && typeof p.html==='string';
if(!valid)return {json:{...j,emailValid:false}};
const name=clean(p.from.name),sender=name?JSON.stringify(name)+' <'+p.from.email+'>':p.from.email;
return {json:{...j,emailValid:true,smtp:{from:sender,to:p.to,replyTo:p.replyTo||p.from.email,subject:clean(p.subject),html:p.html}}};`,1400,0),
 iff('Email fields are valid','={{ $json.emailValid === true }}',1620,0),
 node('Send email via SMTP','n8n-nodes-base.emailSend',{resource:'email',operation:'send',fromEmail:'={{ $json.smtp.from }}',toEmail:'={{ $json.smtp.to }}',subject:'={{ $json.smtp.subject }}',emailFormat:'html',html:'={{ $json.smtp.html }}',options:{appendAttribution:false,replyTo:'={{ $json.smtp.replyTo }}',allowUnauthorizedCerts:false}},[1880,-100],2.1,{onError:'continueRegularOutput',retryOnFail:false,notesInFlow:true,notes:'Select your existing SMTP credential. The SMTP server must permit the configured sender alias. Keep TLS certificate validation enabled; no fallback sender is used by this workflow.'}),
 code('Email delivery result',`const j=$('Prepare email').item.json,r=$json;
const normalize=value=>String(typeof value==='object'?value?.address||'':value||'').trim().toLowerCase();
const recipient=j.smtp.to.toLowerCase(),accepted=Array.isArray(r.accepted)&&r.accepted.some(a=>normalize(a)===recipient),rejected=Array.isArray(r.rejected)&&r.rejected.some(a=>normalize(a)===recipient),pending=Array.isArray(r.pending)&&r.pending.some(a=>normalize(a)===recipient);
const response=typeof r.response==='string'?r.response:'',code=Number(/^([245]\\d\\d)(?:[ -]|$)/.exec(response)?.[1]||r.error?.responseCode||r.responseCode||0);
const ok=!r.error&&accepted&&!rejected&&!pending&&code>=200&&code<300&&typeof r.messageId==='string'&&!!r.messageId;
const definiteFailure=!ok && !accepted && !pending && (rejected||(code>=400&&code<600));
return {json:{id:j.id,claimToken:j.claim_token,status:ok?'sent':(definiteFailure?'failed':'unknown'),providerId:ok?r.messageId.slice(0,200):'',error:ok?'':(definiteFailure?'SMTP explicitly rejected the message. Verify the sender alias, recipient and saved SMTP credential before a guarded retry.':'SMTP did not confirm final acceptance. Check the n8n execution and mail server records before any resend.')}};`,2180,-100),
 code('Report invalid email',"return {json:{id:$json.id,claimToken:$json.claim_token,status:'failed',providerId:'',error:'The email sender, recipient, Reply-to or content is invalid. No SMTP send was attempted and no fallback sender was used.'}};",1880,100),
 code('Prepare WhatsApp','return {json:{...$json}};',1400,420),
 request('Send approved WhatsApp template','={{ $json.payload.url }}','POST',1640,420,'={{ $json.payload.body }}',auth,{onError:'continueRegularOutput'}),
 code('WhatsApp delivery result',`const j=$('Prepare WhatsApp').item.json,r=$json,b=r.body||r,c=Number(r.statusCode||0),id=b.messages?.[0]?.id,ok=c>=200&&c<300&&!!id;
return {json:{id:j.id,claimToken:j.claim_token,status:ok?'sent':(c>=400&&c<500?'failed':'unknown'),providerId:ok?id:'',error:ok?'':('Meta did not confirm acceptance (HTTP '+c+', code '+(b.error?.code||'unknown')+').')}};`,1880,420),
 request('Record delivery result',`={{ ${app} + '/api/automation/result' }}`,'POST',2780,230,'={{ $json }}',auth,{retryOnFail:true,maxTries:3,waitBetweenTries:1000})
];
const connections={
 'Dispatch webhook':{main:[[connection('Configuration')]]},'Hourly recovery only':{main:[[connection('Configuration')]]},
 Configuration:{main:[[connection('Claim saved notifications')]]},'Claim saved notifications':{main:[[connection('Split jobs')]]},'Split jobs':{main:[[connection('One job at a time')]]},
 'One job at a time':{main:[[connection('Claim saved notifications')],[connection('Remember claimed job')]]},
 'Remember claimed job':{main:[[connection('Check current decision')]]},'Check current decision':{main:[[connection('Attach checked job')]]},'Attach checked job':{main:[[connection('Notification is current')]]},'Notification is current':{main:[[connection('Email or WhatsApp')],[connection('One job at a time')]]},
 'Email or WhatsApp':{main:[[connection('Prepare email')],[connection('Prepare WhatsApp')]]},
 'Prepare email':{main:[[connection('Email fields are valid')]]},'Email fields are valid':{main:[[connection('Send email via SMTP')],[connection('Report invalid email')]]},
 'Send email via SMTP':{main:[[connection('Email delivery result')]]},'Email delivery result':{main:[[connection('Record delivery result')]]},'Report invalid email':{main:[[connection('Record delivery result')]]},
 'Prepare WhatsApp':{main:[[connection('Send approved WhatsApp template')]]},'Send approved WhatsApp template':{main:[[connection('WhatsApp delivery result')]]},'WhatsApp delivery result':{main:[[connection('Record delivery result')]]},
 'Record delivery result':{main:[[connection('One job at a time')]]}
};
const worker={name:'SRV Visitor 01 - Email and WhatsApp delivery',active:false,nodes,connections,settings:{executionOrder:'v1',timezone:'Asia/Kolkata',saveExecutionProgress:false,saveDataSuccessExecution:'none',saveDataErrorExecution:'all',executionTimeout:1200},pinData:{},tags:[]};

const incomingNodes=[
 node('Verified visitor action','n8n-nodes-base.webhook',{httpMethod:'POST',path:'srv-visitor-whatsapp-action',authentication:'headerAuth',responseMode:'onReceived',options:{}},[0,100],2.1),
 code('Configuration',"return {json:{appUrl:'https://YOUR-PROJECT.vercel.app',graphVersion:'v23.0',phoneNumberId:'YOUR_PHONE_NUMBER_ID'}};",240,100),
 code('Extract visitor button',`const source=$('Verified visitor action').first().json.body;
const message=source.message||source;
const payload=message.button?.payload||message.interactive?.button_reply?.id||'';
if(!payload.startsWith('rms|'))return {json:{ignore:true}};
return {json:{message,ignore:false}};`,490,100),
 iff('Is visitor action','={{ $json.ignore === false }}',710,100),
 request('Record visitor response',`={{ ${app} + '/api/automation/whatsapp' }}`,'POST',950,0,'={{ $json.message }}'),
 code('Read response',"const r=$json;if(r.statusCode!==200) return {json:{send:false}}; const b=r.body||r;return {json:{...b,send:!!b.followUp}};",1180,0),
 iff('Has confirmation or reason link','={{ $json.send === true }}',1410,0),
 request('Send in-session response',"={{ 'https://graph.facebook.com/' + $('Configuration').first().json.graphVersion + '/' + $('Configuration').first().json.phoneNumberId + '/messages' }}",'POST',1650,0,"={{ {messaging_product:'whatsapp',to:$json.followUp.to,type:'text',text:{body:$json.followUp.text,preview_url:false}} }}",auth)
];
const incoming={name:'SRV Visitor 02 - WhatsApp approval and rejection link',active:false,nodes:incomingNodes,connections:{
 'Verified visitor action':{main:[[connection('Configuration')]]},Configuration:{main:[[connection('Extract visitor button')]]},'Extract visitor button':{main:[[connection('Is visitor action')]]},'Is visitor action':{main:[[connection('Record visitor response')],[]]},'Record visitor response':{main:[[connection('Read response')]]},'Read response':{main:[[connection('Has confirmation or reason link')]]},'Has confirmation or reason link':{main:[[connection('Send in-session response')],[]]}
},settings:{executionOrder:'v1',timezone:'Asia/Kolkata',saveDataSuccessExecution:'none',saveDataErrorExecution:'all'},pinData:{},tags:[]};
const allCode=(name,jsCode,x,y)=>node(name,'n8n-nodes-base.code',{mode:'runOnceForAllItems',jsCode},[x,y],2);
const crypto=(name,binary,x,y)=>node(name,'n8n-nodes-base.crypto',{
 action:'hmac',binaryData:binary,...(binary?{binaryPropertyName:'data'}:{value:verificationLabel}),type:'SHA256',
 dataPropertyName:binary?'calculatedSignature':'metaVerifyToken',encoding:'hex',secret:''
},[x,y],1,{notesInFlow:true,notes:'Compatibility: built-in Crypto v1. Privately enter the SAME existing Meta App Secret in this node\'s Secret field and the other two Crypto nodes. No Crypto credential is used in v1. Configured workflow exports include this secret: remove it before sharing. Do not use the WhatsApp access token or Reception app secret here.'});
const respond=(name,respondWith,responseBody,responseCode,x,y)=>node(name,'n8n-nodes-base.respondToWebhook',{respondWith,responseBody,options:{responseCode,...(respondWith==='text'?{responseHeaders:{entries:[{name:'Content-Type',value:'text/plain; charset=utf-8'}]}}:{})}},[x,y],1.4);
const forwardOptions={timeout:20000,redirect:{redirect:{followRedirects:false}},response:{response:{fullResponse:true,neverError:true,responseFormat:'text'}}};
const forward=(name,credential,x,y)=>node(name,'n8n-nodes-base.httpRequest',{
 method:'POST',url:'={{ $json.targetUrl }}',...credential,sendBody:true,specifyBody:'json',jsonBody:'={{ $json.body }}',options:forwardOptions
},[x,y],4.2,{onError:'continueRegularOutput',retryOnFail:false});
const gatewayNodes=[
 node('Meta incoming messages','n8n-nodes-base.webhook',{httpMethod:'POST',path:'srv-shared-whatsapp-inbound',authentication:'none',responseMode:'responseNode',options:{rawBody:true}},[0,0],2.1),
 crypto('Calculate Meta signature',true,240,0),
 allCode('Restore signed raw body',"const signed = $input.first();\nconst original = $('Meta incoming messages').first();\nif (!original.binary?.data) throw new Error('Enable Raw Body on Meta incoming messages.');\nreturn [{ json: signed.json, binary: { data: original.binary.data }, pairedItem: { item: 0 } }];",440,-200),
 allCode('Read verified Meta event',`return [{json:await (${verifyMetaEvent.toString()})($input.first(),()=>this.helpers.getBinaryDataBuffer(0,'data'))}];`,680,-200),
 iff('Meta signature is valid','={{ $json.verified === true }}',720,0),
 respond('Reject unverified event','json','={{ {ok:false} }}','={{ $json.statusCode || 401 }}',960,220),
 code('Routing configuration',"return {json:{...$json,config:{phoneNumberId:'YOUR_PHONE_NUMBER_ID',visitorWebhookUrl:'https://YOUR-N8N-HOST/webhook/srv-visitor-whatsapp-action',csatWebhookUrl:'https://YOUR-N8N-HOST/webhook/csat-whatsapp-inbound',visitorOtpCancelUrl:''}}};",960,-100),
 allCode('Split verified messages',`return (${routeMetaMessages.toString()})($input.first().json,$input.first().json.config).map(json=>({json,pairedItem:{item:0}}));`,1200,-100),
 node('One incoming message at a time','n8n-nodes-base.splitInBatches',{batchSize:1,options:{}},[1440,-100],3),
 iff('Has a message to forward',"={{ $json.route !== 'ignore' }}",1660,100),
 iff('Is visitor button',"={{ $json.route === 'visitor' }}",1900,0),
 forward('Forward visitor button',auth,2140,-80),
 code('Visitor forwarding result',`return {json:(${routingResult.toString()})('visitor',$json)};`,2380,-80),
 forward('Forward CSAT event',{authentication:'none'},2140,140),
 code('CSAT forwarding result',`return {json:(${routingResult.toString()})('csat',$json)};`,2380,140),
 code('Ignore status receipt',"return {json:{route:'ignore',ok:true}};",1900,340),
 allCode('Summarize forwarding',`return [{json:(${summarizeRouting.toString()})($input.all().map(item=>item.json))}];`,1660,-320),
 respond('Respond to Meta','json','={{ {ok:$json.ok,processed:$json.processed} }}','={{ $json.statusCode }}',1900,-320),
 iff('All destinations accepted','={{ $json.ok === true }}',2140,-320),
 node('Report forwarding failure','n8n-nodes-base.stopAndError',{errorType:'errorMessage',errorMessage:'A WhatsApp routing destination did not accept its callback. Meta received HTTP 503 for retry; inspect the destination execution before manual replay.'},[2380,-300],1),
 node('Meta verification request','n8n-nodes-base.webhook',{httpMethod:'GET',path:'srv-shared-whatsapp-inbound',authentication:'none',responseMode:'responseNode',options:{}},[0,620],2.1),
 crypto('Calculate expected verify token',false,240,620),
 code('Check Meta verification',`return {json:(${checkVerificationRequest.toString()})($json.query,$json.metaVerifyToken)};`,480,620),
 iff('Verification token matches','={{ $json.valid === true }}',720,620),
 respond('Return Meta challenge','text','={{ $json.challenge }}',200,960,520),
 respond('Reject verification token','text','Verification failed',403,960,720),
 node('Prepare callback token','n8n-nodes-base.manualTrigger',{},[0,1000],1),
 crypto('Get Meta verification token',false,240,1000),
 node('Setup notes','n8n-nodes-base.stickyNote',{width:560,height:360,content:'## Shared WhatsApp receiving workflow (keep CSAT unchanged)\n1. Import INACTIVE; configure the two Production destination URLs and shared Phone Number ID.\n2. Forward visitor button: select Reception app secret. Forward CSAT event: no new credential (matches the supplied CSAT export).\n3. Uses built-in Crypto v1 for older n8n installations. Enter the SAME existing Meta App Secret privately in the Secret field of all three Crypto nodes. No Crypto credential or custom-node installation is needed. Configured JSON exports contain the secret; redact before sharing.\n4. Run Prepare callback token manually; copy metaVerifyToken from Get Meta verification token.\n5. Test both destinations and rollback before switching Meta callback. Use the POST Production URL as callback; GET has the same path. Do not alter the original CSAT webhook or activate a duplicate CSAT router.\nRead SHARED-WHATSAPP-SETUP.md.'},[600,1000],1)
];
const gateway={name:'SRV Visitor 03 - Shared WhatsApp incoming router',active:false,nodes:gatewayNodes,connections:{
 'Meta incoming messages':{main:[[connection('Calculate Meta signature')]]},'Calculate Meta signature':{main:[[connection('Restore signed raw body')]]},'Restore signed raw body':{main:[[connection('Read verified Meta event')]]},
 'Read verified Meta event':{main:[[connection('Meta signature is valid')]]},'Meta signature is valid':{main:[[connection('Routing configuration')],[connection('Reject unverified event')]]},
 'Routing configuration':{main:[[connection('Split verified messages')]]},'Split verified messages':{main:[[connection('One incoming message at a time')]]},
 'One incoming message at a time':{main:[[connection('Summarize forwarding')],[connection('Has a message to forward')]]},
 'Has a message to forward':{main:[[connection('Is visitor button')],[connection('Ignore status receipt')]]},
 'Is visitor button':{main:[[connection('Forward visitor button')],[connection('Forward CSAT event')]]},
 'Forward visitor button':{main:[[connection('Visitor forwarding result')]]},'Visitor forwarding result':{main:[[connection('One incoming message at a time')]]},
 'Forward CSAT event':{main:[[connection('CSAT forwarding result')]]},'CSAT forwarding result':{main:[[connection('One incoming message at a time')]]},
 'Ignore status receipt':{main:[[connection('One incoming message at a time')]]},'Summarize forwarding':{main:[[connection('Respond to Meta')]]},
 'Respond to Meta':{main:[[connection('All destinations accepted')]]},'All destinations accepted':{main:[[],[connection('Report forwarding failure')]]},
 'Meta verification request':{main:[[connection('Calculate expected verify token')]]},'Calculate expected verify token':{main:[[connection('Check Meta verification')]]},
 'Check Meta verification':{main:[[connection('Verification token matches')]]},'Verification token matches':{main:[[connection('Return Meta challenge')],[connection('Reject verification token')]]},
 'Prepare callback token':{main:[[connection('Get Meta verification token')]]}
},settings:{executionOrder:'v1',timezone:'Asia/Kolkata',saveExecutionProgress:false,saveDataSuccessExecution:'none',saveDataErrorExecution:'all',executionTimeout:1200},pinData:{},tags:[]};
const prepareOtp = String.raw`
const graphVersion = 'v23.0';
const phoneNumberId = '1143136358892896';
const template = 'reception_phone_verification';
const language = 'en';
const input = $json.body;

const reject = (status, error) => ({ json: { valid: false, status, response: { accepted: false, error } } });
if (!/^v\d+\.\d+$/.test(graphVersion) || !/^\d{5,30}$/.test(phoneNumberId)) {
  return reject(503, 'sender_not_configured');
}
if (!input || typeof input.challengeId !== 'string' ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.challengeId) ||
    typeof input.phone !== 'string' || !/^[1-9]\d{6,14}$/.test(input.phone) ||
    typeof input.code !== 'string' || !/^\d{6}$/.test(input.code) ||
    input.template !== template || input.language !== language ||
    input.expiresInSeconds !== 300 || input.deliveryTtlSeconds !== 300) {
  return reject(400, 'invalid_otp_request');
}

const otp = { type: 'text', text: input.code };
return { json: {
  valid: true,
  metaUrl: 'https://graph.facebook.com/' + graphVersion + '/' + phoneNumberId + '/messages',
  message: {
    messaging_product: 'whatsapp',
    to: input.phone,
    type: 'template',
    template: {
      name: template,
      language: { code: language },
      components: [
        { type: 'body', parameters: [otp] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [otp] }
      ]
    }
  }
} };
`;
const readOtpResult = String.raw`
const { statusCode, body } = $json;
const message = body?.messages?.[0];
const messageId = message?.id;
if (statusCode >= 200 && statusCode < 300 && !body?.error &&
    (!message?.message_status || message.message_status === 'accepted') &&
    typeof messageId === 'string' && /^wamid\.[A-Za-z0-9+/_=-]{1,294}$/.test(messageId)) {
  return { json: { status: 200, response: { accepted: true, messageId } } };
}
const providerCode = body?.error?.code;
return { json: {
  status: 502,
  response: {
    accepted: false,
    error: 'meta_acceptance_not_confirmed',
    ...(Number.isSafeInteger(providerCode) ? { providerCode } : {})
  }
} };
`;
const otpDelivery = {
 name: 'SRV Visitor 04 - OTP delivery',
 active: false,
 nodes: [
  node('Receive OTP request','n8n-nodes-base.webhook',{
   httpMethod:'POST',path:'srv-visitor-otp-delivery',authentication:'headerAuth',responseMode:'responseNode',options:{}
  },[0,0],2.1,{notesInFlow:true,notes:'Select a dedicated Header Auth credential named Visitor OTP delivery. Header name: x-visitor-otp-secret. Use the same private value as OTP_DELIVERY_SECRET in Vercel.'}),
  code('Validate OTP and prepare template',prepareOtp,250,0),
  iff('Request valid','={{ $json.valid === true }}',500,0),
  node('Send OTP using Meta','n8n-nodes-base.httpRequest',{
   method:'POST',url:'={{ $json.metaUrl }}',...auth,sendBody:true,specifyBody:'json',jsonBody:'={{ $json.message }}',
   options:{...responseOptions,timeout:5000,redirect:{redirect:{followRedirects:false}}}
  },[750,-100],4.2,{onError:'continueRegularOutput',retryOnFail:false,notesInFlow:true,notes:'Select the same saved Meta sending credential used in Visitor 01. The authentication template controls its own delivery validity period in WhatsApp Manager.'}),
  code('Confirm Meta acceptance',readOtpResult,990,-100),
  respond('Return OTP delivery result','json','={{ $json.response }}','={{ $json.status }}',1240,60)
 ],
 connections: {
  'Receive OTP request':{main:[[connection('Validate OTP and prepare template')]]},
  'Validate OTP and prepare template':{main:[[connection('Request valid')]]},
  'Request valid':{main:[[connection('Send OTP using Meta')],[connection('Return OTP delivery result')]]},
  'Send OTP using Meta':{main:[[connection('Confirm Meta acceptance')]]},
  'Confirm Meta acceptance':{main:[[connection('Return OTP delivery result')]]}
 },
 settings: {
  executionOrder:'v1',
  timezone:'Asia/Kolkata',
  saveExecutionProgress:false,
  saveManualExecutions:false,
  saveDataSuccessExecution:'none',
  saveDataErrorExecution:'none',
  executionTimeout:15
 },
 pinData:{},
 tags:[]
};

for(const [file,workflow] of [['01-delivery.json',worker],['02-whatsapp-actions.json',incoming],['03-shared-whatsapp-router.json',gateway],['04-otp-delivery.json',otpDelivery]])writeFileSync(new URL(file,root),JSON.stringify(workflow,null,2)+'\n');
// Paste into the existing Split verified messages node to preserve live credentials and webhook paths.
const otpRouterPatch = [
 'const item = $input.first().json;',
 "const config = { ...item.config, visitorOtpCancelUrl: 'https://srv-visitor-management.vercel.app/api/automation/otp/cancel' };",
 `return (${routeMetaMessages.toString()})(item,config).map(json=>({json,pairedItem:{item:0}}));`
].join('\n')+'\n';
writeFileSync(new URL('03-otp-routing-paste.txt',root),otpRouterPatch);
console.log('Generated four inactive n8n workflows without embedded credentials.');
