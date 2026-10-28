import { mkdirSync, writeFileSync } from 'node:fs';

// These exports intentionally contain no credential values or credential IDs.
// Select the account's existing credentials in the n8n editor after import.
const root = new URL('../n8n/',import.meta.url);mkdirSync(root,{recursive:true});
const node=(name,type,parameters,position,typeVersion=1,extra={})=>({id:name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),name,type,parameters,position,typeVersion,...extra});
const code=(name,jsCode,x,y)=>node(name,'n8n-nodes-base.code',{mode:'runOnceForEachItem',jsCode},[x,y],2);
const connection=(node,index=0)=>({node,type:'main',index});
const auth={authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth'};
const gmail={authentication:'predefinedCredentialType',nodeCredentialType:'gmailOAuth2'};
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
const clean=s=>String(s||'').replace(/[\\r\\n]/g,' ').trim();
const encoded=s=>'=?UTF-8?B?'+Buffer.from(clean(s)).toString('base64')+'?=';
const mime=[
 'From: '+encoded(p.from.name)+' <'+clean(p.from.email)+'>',
 'To: '+clean(p.to), 'Reply-To: '+clean(p.replyTo),
 'Subject: '+encoded(p.subject), 'MIME-Version: 1.0',
 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
 Buffer.from(p.html).toString('base64').match(/.{1,76}/g).join('\\r\\n')
].join('\\r\\n');
return {json:{...j,emailRaw:Buffer.from(mime).toString('base64').replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')}};`,1400,0),
 request('Read authorized Gmail senders','https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs','GET',1620,0,null,gmail,{onError:'continueRegularOutput'}),
 code('Check sender permission',`const j=$('Prepare email').item.json,r=$json,b=r.body||r;
const wanted=j.payload.from.email.toLowerCase();
const authorized=Number(r.statusCode||200)===200 && Array.isArray(b.sendAs) && b.sendAs.some(a=>a.sendAsEmail.toLowerCase()===wanted && (a.isPrimary || a.verificationStatus==='accepted'));
return {json:{...j,authorized}};`,1840,0),
 iff('Sender is authorized','={{ $json.authorized === true }}',2060,0),
 request('Send Gmail using alias','https://gmail.googleapis.com/gmail/v1/users/me/messages/send','POST',2300,-100,"={{ {raw: $json.emailRaw} }}",gmail,{onError:'continueRegularOutput'}),
 code('Email delivery result',`const j=$('Check sender permission').item.json,r=$json,b=r.body||r,c=Number(r.statusCode||0),ok=c>=200&&c<300&&!!b.id;
return {json:{id:j.id,claimToken:j.claim_token,status:ok?'sent':(c>=400&&c<500?'failed':'unknown'),providerId:ok?b.id:'',error:ok?'':('Gmail did not confirm acceptance (HTTP '+c+'). Check the provider before retrying.')}};`,2530,-100),
 code('Report unauthorized sender',"return {json:{id:$json.id,claimToken:$json.claim_token,status:'failed',providerId:'',error:'Gmail sender alias is not authorized, or the Gmail credential lacks send-as settings access. No fallback sender was used.'}};",2300,100),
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
 'Prepare email':{main:[[connection('Read authorized Gmail senders')]]},'Read authorized Gmail senders':{main:[[connection('Check sender permission')]]},'Check sender permission':{main:[[connection('Sender is authorized')]]},
 'Sender is authorized':{main:[[connection('Send Gmail using alias')],[connection('Report unauthorized sender')]]},
 'Send Gmail using alias':{main:[[connection('Email delivery result')]]},'Email delivery result':{main:[[connection('Record delivery result')]]},'Report unauthorized sender':{main:[[connection('Record delivery result')]]},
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
for(const [file,workflow] of [['01-delivery.json',worker],['02-whatsapp-actions.json',incoming]])writeFileSync(new URL(file,root),JSON.stringify(workflow,null,2)+'\n');
console.log('Generated two inactive n8n workflows without embedded credentials.');
