import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {makePhoneStore} from '../server/phone-verification.js';
import {fixture,env} from './helpers.js';

const workflow=JSON.parse(readFileSync(new URL('../n8n/04-otp-delivery.json',import.meta.url),'utf8'));
const node=name=>workflow.nodes.find(item=>item.name===name);
function run(name,input){
 return new Function('$json',node(name).parameters.jsCode)(input).json;
}
const validBody=()=>({
 challengeId:randomUUID(),phone:'919876543210',code:'012345',
 template:'reception_phone_verification',language:'en',expiresInSeconds:300,deliveryTtlSeconds:300
});

test('the OTP export requires its own webhook header credential, disables execution storage and returns invalid requests before Meta',()=>{
 const hook=node('Receive OTP request');
 const meta=node('Send OTP using Meta');
 assert.equal(workflow.active,false);
 assert.equal(hook.parameters.path,'srv-visitor-otp-delivery');
 assert.equal(hook.parameters.authentication,'headerAuth');
 assert.equal(hook.parameters.responseMode,'responseNode');
 assert.equal(meta.parameters.genericAuthType,'httpHeaderAuth');
 assert.equal(meta.parameters.options.timeout,5000);
 assert.equal(meta.retryOnFail,false);
 assert(workflow.nodes.every(item=>item.credentials===undefined));
 assert.deepEqual(workflow.pinData,{});
 for(const key of ['saveManualExecutions','saveExecutionProgress'])assert.equal(workflow.settings[key],false);
 for(const key of ['saveDataSuccessExecution','saveDataErrorExecution'])assert.equal(workflow.settings[key],'none');
 assert.equal(workflow.connections['Request valid'].main[1][0].node,'Return OTP delivery result');
 for(const body of [undefined,{}, {...validBody(),phone:'+919876543210'}, {...validBody(),code:12345},
  {...validBody(),challengeId:'bad'}, {...validBody(),template:'reception_visitor_arrival'},
  {...validBody(),language:'en_US'}, {...validBody(),deliveryTtlSeconds:600}]){
  const result=run('Validate OTP and prepare template',{body});
  assert.equal(result.valid,false);
  assert.equal(result.status,400);
  assert.equal(result.response.accepted,false);
  assert(!('message' in result));
 }
});

test('the OTP template gets the same six digits in its body and Copy code button and only confirmed Meta acceptance succeeds',()=>{
 const body=validBody(),prepared=run('Validate OTP and prepare template',{body});
 assert(prepared.valid);
 assert.equal(prepared.metaUrl,'https://graph.facebook.com/v23.0/1143136358892896/messages');
 assert.deepEqual(prepared.message,{
  messaging_product:'whatsapp',to:body.phone,type:'template',
  template:{name:body.template,language:{code:'en'},components:[
   {type:'body',parameters:[{type:'text',text:'012345'}]},
   {type:'button',sub_type:'url',index:'0',parameters:[{type:'text',text:'012345'}]}
  ]}
 });
 for(const message of [{id:'wamid.confirmed=='},{id:'wamid.confirmed==',message_status:'accepted'}]){
  assert.deepEqual(run('Confirm Meta acceptance',{statusCode:200,body:{messages:[message]}}),
   {status:200,response:{accepted:true,messageId:'wamid.confirmed=='}});
 }
 for(const response of [
  {statusCode:200,body:{}},
  {statusCode:200,body:{messages:[{id:'wamid.held',message_status:'held_for_quality_assessment'}]}},
  {statusCode:200,body:{messages:[{id:'invalid'}]}},
  {statusCode:400,body:{error:{code:132001,message:'PRIVATE response'}}},
  {statusCode:500,body:{messages:[{id:'wamid.unconfirmed'}]}},
  {error:'timeout'}
 ]){
  const result=run('Confirm Meta acceptance',response);
  assert.equal(result.status,502);
  assert.equal(result.response.accepted,false);
  assert(!JSON.stringify(result).includes('PRIVATE'));
  assert(!('messageId' in result.response));
 }
});

test('the app and export agree on the OTP webhook request and Meta ID response',async()=>{
 const f=await fixture();
 try{
  const testEnv={...env,OTP_ENABLED:'true',OTP_ROUTER_ISOLATED:'true',
   OTP_DELIVERY_URL:'https://automation.example/webhook/srv-visitor-otp-delivery',
   OTP_DELIVERY_SECRET:'fictional-dedicated-otp-secret-at-least-32-characters'};
  const phone=makePhoneStore(f.db,testEnv);
  const challenge=await phone.startPhoneVerification({phone:'+919876543210',requestKey:randomUUID(),consent:true},
   async(url,options)=>{
    assert.equal(url,testEnv.OTP_DELIVERY_URL);
    assert.equal(options.headers['x-visitor-otp-secret'],testEnv.OTP_DELIVERY_SECRET);
    const body=JSON.parse(options.body);
    const prepared=run('Validate OTP and prepare template',{body});
    assert(prepared.valid);
    assert.equal(prepared.message.template.components[1].parameters[0].text,body.code);
    const {status,response}=run('Confirm Meta acceptance',{statusCode:200,body:{messages:[{id:'wamid.fake-provider-id'}]}});
    return Response.json(response,{status});
   });
  assert(challenge.challengeId);
  const stored=(await f.db.query('SELECT provider_id,delivery FROM visitor_otp WHERE id=$1',[challenge.challengeId])).rows[0];
  assert.deepEqual(stored,{provider_id:'wamid.fake-provider-id',delivery:'sent'});
 }finally{
  await f.close();
 }
});
