import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchWithConnectionError,readApiResponse} from '../src/api-response.js';

function browser({responseStatus=200,fail=false}={}) {
  const sent=[];
  class Xhr {
    headers={};status=responseStatus;responseText=JSON.stringify(responseStatus===200?{token:'temporary-photo-grant'}:{error:'Privacy notice is required.'});
    open(method,url,async){this.method=method;this.url=url;assert(async);}
    setRequestHeader(name,value){this.headers[name]=value;}
    getResponseHeader(){return 'application/json';}
    send(body){sent.push({method:this.method,url:this.url,body,headers:this.headers,credentials:this.withCredentials,timeout:this.timeout});queueMicrotask(()=>fail?this.onerror():this.onload());}
    abort(){this.onabort?.();}
  }
  return{Xhr,sent};
}

const options={method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-csrf-token':'fictional-csrf'},body:JSON.stringify({requestKey:'fictional-key',phone:'+12025550123',privacyConsent:true,assisted:false})};
async function withBrowser(mock,fn){
 const previous={fetch:globalThis.fetch,xhr:globalThis.XMLHttpRequest,location:globalThis.location};
 globalThis.location={href:'https://reception.example/'};globalThis.XMLHttpRequest=mock.Xhr;
 try{await fn();}finally{globalThis.fetch=previous.fetch;globalThis.XMLHttpRequest=previous.xhr;globalThis.location=previous.location;}
}

test('Safari photo-grant fetch failure recovers via one same-origin XHR with identical body and security headers',async()=>{
 const mock=browser();await withBrowser(mock,async()=>{
  let fetchCalls=0;globalThis.fetch=async(url,opts)=>{fetchCalls++;assert.equal(opts.cache,'no-store');throw new TypeError('Load failed');};
  const response=await fetchWithConnectionError('/api/public/photos/prepare',options),data=await readApiResponse(response);
  assert.equal(data.token,'temporary-photo-grant');assert.equal(fetchCalls,1);assert.equal(mock.sent.length,1);
  assert.equal(mock.sent[0].body,options.body);assert.equal(mock.sent[0].headers['x-csrf-token'],options.headers['x-csrf-token']);assert.equal(mock.sent[0].credentials,true);assert.equal(mock.sent[0].timeout,20000);
 });
});

test('a received HTTP error is shown directly and does not cause another permission request',async()=>{
 const mock=browser();await withBrowser(mock,async()=>{
  globalThis.fetch=async()=>Response.json({error:'Origin is invalid.'},{status:403});
  const response=await fetchWithConnectionError('/api/public/photos/prepare',options);await assert.rejects(readApiResponse(response),/Origin is invalid/);assert.equal(mock.sent.length,0);
 });
});

test('HTTP errors from the fallback retain their status and are never treated as successful permission',async()=>{
 const mock=browser({responseStatus:403});await withBrowser(mock,async()=>{
  globalThis.fetch=async()=>{throw new TypeError('Load failed');};
  const response=await fetchWithConnectionError('/api/public/photos/prepare',options);assert.equal(response.status,403);await assert.rejects(readApiResponse(response),/Privacy notice is required/);assert.equal(mock.sent.length,1);
 });
});

test('uploads, registrations, OTP sends and foreign origins are not automatically repeated after a connection failure',async()=>{
 const mock=browser();await withBrowser(mock,async()=>{
  let calls=0;globalThis.fetch=async()=>{calls++;throw new TypeError('Load failed');};
  for(const path of ['/api/public/photos','/api/public/visits','/api/admin/register','/api/public/phone/send','https://elsewhere.example/api/public/photos/prepare'])await assert.rejects(fetchWithConnectionError(path,options),/connection to the app was interrupted/);
  assert.equal(calls,5);assert.equal(mock.sent.length,0);
 });
});

test('a failed fallback is bounded and keeps the form-facing network error',async()=>{
 const mock=browser({fail:true});await withBrowser(mock,async()=>{
  let calls=0;globalThis.fetch=async()=>{calls++;throw new TypeError('Load failed');};
  await assert.rejects(fetchWithConnectionError('/api/public/photos/prepare',options),/connection to the app was interrupted/);assert.equal(calls,1);assert.equal(mock.sent.length,1);
 });
});

test('an explicitly aborted request is not retried',async()=>{
 const mock=browser();await withBrowser(mock,async()=>{
  const controller=new AbortController();controller.abort();globalThis.fetch=async()=>{throw new DOMException('Aborted','AbortError');};
  await assert.rejects(fetchWithConnectionError('/api/public/photos/prepare',{...options,signal:controller.signal}),/connection to the app was interrupted/);assert.equal(mock.sent.length,0);
 });
});


test('a registration request that never responds times out and permits an explicit retry',async t=>{
 const previous=globalThis.fetch;
 t.mock.timers.enable({apis:['setTimeout']});
 let aborted=false;
 globalThis.fetch=async(url,options)=>new Promise((resolve,reject)=>{
  options.signal.addEventListener('abort',()=>{aborted=true;reject(new DOMException('Aborted','AbortError'));},{once:true});
 });
 try{
  const request=fetchWithConnectionError('/api/public/visits',options);
  const rejected=assert.rejects(request,error=>error.code==='request_timeout'&&/details are still in this form/.test(error.message));
  t.mock.timers.tick(45000);await rejected;assert(aborted);
 }finally{globalThis.fetch=previous;t.mock.timers.reset();}
});

test('a connection lost while reading the registration response retains an uncertain result for retry',async()=>{
 const previous=globalThis.fetch;
 globalThis.fetch=async()=>({status:201,text:async()=>{throw new TypeError('Load failed');}});
 try{await assert.rejects(fetchWithConnectionError('/api/public/visits',options),error=>error.code==='connection_interrupted'&&!error.status);}
 finally{globalThis.fetch=previous;}
});
