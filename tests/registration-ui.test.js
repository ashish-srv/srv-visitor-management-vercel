import test from 'node:test';
import assert from 'node:assert/strict';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import {jsxModule} from './jsx-loader.js';
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://reception.example/'});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;globalThis.Node=dom.window.Node;globalThis.location=dom.window.location;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client'),{default:RegistrationPanel}=await jsxModule('RegistrationForm.jsx'),{CheckoutMembers}=await jsxModule('Checkout.jsx'),h=React.createElement;
const change=(node,value)=>act(()=>{Object.getOwnPropertyDescriptor(node instanceof window.HTMLSelectElement?window.HTMLSelectElement.prototype:node instanceof window.HTMLTextAreaElement?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new window.Event(node instanceof window.HTMLSelectElement?'change':'input',{bubbles:true}));});
const field=label=>[...document.querySelectorAll('label.field')].find(l=>l.querySelector('span')?.textContent.startsWith(label))?.querySelector('input,select,textarea');
const click=text=>act(async()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text).click();});
const config={enabled:true,phoneVerificationRequired:true,officeName:'SRV Media',offices:['Pune','Kolkata','Delhi'],whatsappEnabled:true,otpEnabled:true,selfiesAvailable:false,selfiesRequired:false,pocs:[{id:'pune-id',name:'Pune Host',designation:'Director',offices:['Pune']},{id:'kolkata-id',name:'Kolkata Host',offices:['Kolkata']},{id:'legacy-id',name:'All Office Host',offices:[]}]};
async function verifyPublic(phone='9876543210'){await change(field('Lead visitor mobile'),phone);await act(()=>document.querySelector('.verification-panel .check-label input').click());await click('Send code');await change(field('Six-digit code'),'123456');await click('Verify');}
function otpResponse(path){if(path==='/public/phone/send')return{challengeId:'fictional-challenge'};if(path==='/public/phone/verify')return{proof:'fictional-phone-proof',profile:null};}
test('registration defaults to India, filters hosts by office and adds named group members without submitting',async()=>{
 let submits=0;const api=async path=>{if(path==='/public/config')return config;const otp=otpResponse(path);if(otp)return otp;submits++;return{};},root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(RegistrationPanel,{api})));
 assert.equal(field('Country code').value,'91');assert(document.querySelector('svg[aria-label="India flag"]'));await verifyPublic();assert.equal(field('Office visiting').value,'Pune');
 await act(()=>document.querySelector('.multi-trigger').click());assert(document.body.textContent.includes('Pune Host (Director)'));assert(!document.body.textContent.includes('Kolkata Host'));await click('Cancel');
 await change(field('Office visiting'),'Kolkata');await act(()=>document.querySelector('.multi-trigger').click());assert(!document.body.textContent.includes('Pune Host'));assert(document.body.textContent.includes('Kolkata Host'));assert(document.body.textContent.includes('All Office Host'));await click('Cancel');
 await change(field('Registration type'),'group');assert(field('Visitor 2 full name'));await click('Add visitor');assert(field('Visitor 3 full name'));assert(document.body.textContent.includes('3 visitors in total'));assert.equal(submits,0);await act(async()=>root.unmount());
});
test('public visitors must verify first, while reception has an explicit unverified reason field',async()=>{
 const api=async()=>({...config,otpEnabled:true}),root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(RegistrationPanel,{api})));assert(document.querySelector('.submit-button').disabled);assert(!field('Reason for unverified'));assert(document.body.textContent.includes('Phone verification is required'));
 await act(async()=>root.render(h(RegistrationPanel,{api,assisted:true})));assert(field('Reason for unverified registration').required);await act(async()=>root.unmount());
});
test('checkout identifies prior actors and submits only the remaining members on explicit confirmation',async()=>{
 let calls=[];const members=[{id:'a',name:'Already Out',checked_out_at:'2026-11-14T09:00:00Z',checked_out_by:'First Host',checkout_recorded_at:'2026-11-14T09:02:00Z',checkout_channel:'host/link'},{id:'b',name:'Still Here',checked_out_at:null}],api=async(path,body)=>{calls.push({path,body});return{members,message:'Recorded'};},root=createRoot(document.getElementById('root'));
 await act(async()=>root.render(h(CheckoutMembers,{api,visit:{id:'visit-id'},members,token:'personal-test-link',onSaved(){}})));assert.equal(calls.length,0);assert(document.body.textContent.includes('Already checked out by First Host'));assert(document.querySelectorAll('.checkout-member input')[0].disabled);assert(!document.querySelectorAll('.checkout-member input')[1].disabled);
 await click('Clear selection');assert([...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Confirm checkout')).disabled);await click('Select remaining');await act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));assert.equal(calls.length,1);assert.deepEqual(calls[0].body.memberIds,['b']);assert.equal(calls[0].path,'/checkout/confirm');await act(async()=>root.unmount());
});


test('selfie registration identifies failed stages, reuses a saved photo on retry and sends only photo IDs with visitor details',async()=>{
 const calls=[];let photoCalls=0,visitCalls=0;
 const api=async(path,body)=>{
  calls.push({path,body});
  if(path==='/public/config')return {...config,selfiesAvailable:true};
  const otp=otpResponse(path);if(otp)return otp;
  if(path==='/public/photos/prepare')throw new Error('This old permission endpoint is unavailable.');
  if(path==='/public/photos'){if(++photoCalls===1)throw new Error('The upload is too large. Please take the photo again.');return{id:'saved-photo',name:body.name,size:1000};}
  if(path==='/public/visits'){if(++visitCalls===1)throw new Error('The request timed out. Please retry.');return{reference:'VIS-PHOTO-RETRY'};}
  throw new Error('Unexpected request '+path);
 };
 const previous={bitmap:globalThis.createImageBitmap,context:window.HTMLCanvasElement.prototype.getContext,data:window.HTMLCanvasElement.prototype.toDataURL};
 globalThis.createImageBitmap=async()=>({width:4032,height:3024,close(){}});
 window.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},drawImage(){}});
 window.HTMLCanvasElement.prototype.toDataURL=()=>'data:image/jpeg;base64,'+'A'.repeat(1000);
 const root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(RegistrationPanel,{api})));
  await verifyPublic('9999999999');await change(field('Full name'),'Phone Visitor');await change(field('Email address'),'visitor@example.com');await change(field('Company name'),'Example');await change(field('Designation'),'Guest');await change(field('Someone not listed?'),'Test Host');await change(field('Purpose of visit'),'Meeting');
  await act(()=>document.querySelector('.consent input').click());
  const file=document.querySelector('input[type=file]');Object.defineProperty(file,'files',{value:[new window.File(['test-photo'],'photo.jpg',{type:'image/jpeg'})]});
  await act(async()=>file.dispatchEvent(new window.Event('change',{bubbles:true})));
  assert(document.querySelector('.selfie-preview img').src.startsWith('data:image/jpeg;'));
  const submit=()=>act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
  await submit();assert.match(document.querySelector('[role=alert]').textContent,/Saving photo 1 of 1: The upload is too large/);assert.equal(field('Full name').value,'Phone Visitor');assert(document.querySelector('.selfie-preview img'));assert.equal(visitCalls,0);
  await change(field('Company name'),'');await click('Retry submission');assert.equal(photoCalls,1,'retry validates required fields before attempting another upload');assert(document.querySelector('.selfie-preview img'));
  await change(field('Company name'),'Example');await click('Retry submission');assert.match(document.querySelector('[role=alert]').textContent,/Registering your visit: The request timed out/);assert(document.querySelector('fieldset').disabled);
  await click('Retry registration');assert(document.body.textContent.includes('VIS-PHOTO-RETRY'));assert(!calls.some(call=>call.path==='/public/photos/prepare'));
  assert.equal(photoCalls,2,'the successfully saved photo is reused after the registration timeout');
  const requests=calls.filter(c=>c.path==='/public/visits');assert.equal(requests.length,2);assert.equal(requests[0].body.requestKey,requests[1].body.requestKey);
  assert.deepEqual(requests[0].body,requests[1].body);
  for(const {body} of requests){assert.deepEqual(body.photoIds,['saved-photo']);assert(!JSON.stringify(body).includes('data:image'));}
 }finally{
  await act(async()=>root.unmount());globalThis.createImageBitmap=previous.bitmap;window.HTMLCanvasElement.prototype.getContext=previous.context;window.HTMLCanvasElement.prototype.toDataURL=previous.data;
 }
});
