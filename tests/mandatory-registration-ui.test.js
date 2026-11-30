import test from 'node:test';
import assert from 'node:assert/strict';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import {jsxModule} from './jsx-loader.js';
import {defaultPermissions} from '../src/permissions.js';
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://reception.example/'});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;globalThis.Node=dom.window.Node;globalThis.location=dom.window.location;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client'),{default:Registration}=await jsxModule('RegistrationForm.jsx'),h=React.createElement;
const config={enabled:true,visitFlowEnabled:true,phoneVerificationRequired:true,otpEnabled:true,whatsappEnabled:true,selfiesAvailable:false,selfiesRequired:false,officeName:'SRV Media',offices:['Pune','Kolkata','Delhi'],pocs:[]};
const field=label=>[...document.querySelectorAll('label.field')].find(l=>l.querySelector('span')?.textContent.startsWith(label))?.querySelector('input,select,textarea');
const change=(el,value)=>act(()=>{assert(el,'Missing field');const p=el.tagName==='SELECT'?window.HTMLSelectElement.prototype:el.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(el,value);el.dispatchEvent(new window.Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));});
const click=text=>act(async()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);assert(b,'Missing button '+text);b.click();});
async function verify(){await change(field('Lead visitor mobile'),'9876543210');await act(()=>document.querySelector('.verification-panel .check-label input').click());await click('Send code');await change(field('Six-digit code'),'012345');await click('Verify');}
function mock(profile=null,overrides={}){
 const calls=[];return{calls,api:async(path,body)=>{calls.push({path,body});if(path==='/public/config')return {...config,...overrides};if(path==='/public/phone/send')return{challengeId:'fictional-challenge'};if(path==='/public/phone/verify')return{proof:'fictional-verified-proof',profile};if(path==='/public/visits')return{reference:'VIS-VERIFIED',flow_version:2};if(path.startsWith('/admin/desk/profiles'))return[profile];throw Error('Unexpected '+path);}};
}
test('public form offers New, Returning and Service/Worker, hides VIP and requires phone verification, blocks submission and reveals new-visitor fields only after OTP',async()=>{
 const m=mock(),root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(Registration,{api:m.api})));
  assert.deepEqual([...field('Registration category').options].map(o=>o.value),['new','returning','worker']);assert([...field('Registration category').options].every(o=>!o.disabled));
  assert.equal(field('Full name'),undefined);assert.equal(field('Office visiting'),undefined);assert(document.querySelector('.submit-button').disabled);
  await act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));assert.equal(m.calls.filter(c=>c.path==='/public/visits').length,0);
  await verify();assert(document.body.textContent.includes('New visitor — complete'));assert(field('Full name'));assert(field('Office visiting'));assert.equal(field('Registration category').value,'new');
  for(const [name,value]of [['Full name','New Guest'],['Email address','guest@example.com'],['Company name','Example'],['Designation','Visitor'],['Someone not listed?','Host Name'],['Purpose of visit','Meeting']])await change(field(name),value);
  await act(()=>document.querySelector('.consent input').click());await act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(m.calls.find(c=>c.path==='/public/visits').body.verificationProof,'fictional-verified-proof');
  assert(document.body.textContent.includes('REGISTRATION COMPLETE'));
 }finally{await act(async()=>root.unmount());}
});
test('returning visitor data appears after OTP and is hidden again when the mobile changes',async()=>{
 const m=mock({profileId:'saved-profile',name:'Saved Guest',email:'saved@example.com',company:'Saved Company',designation:'Director',hasPhoto:false}),root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(Registration,{api:m.api})));await change(field('Registration category'),'returning');
  assert.equal(field('Full name'),undefined);await verify();assert.equal(field('Full name').value,'Saved Guest');assert.equal(field('Company name').value,'Saved Company');assert(document.body.textContent.includes('Returning visitor — your saved details'));
  await change(field('Lead visitor mobile'),'9876500000');assert.equal(field('Full name'),undefined);assert(document.querySelector('.submit-button').disabled);
  assert.equal(m.calls.filter(c=>c.path==='/public/visits').length,0);
 }finally{await act(async()=>root.unmount());}
});
test('desk can select a saved VIP through the category flow without a phone OTP, while creating a new VIP stays permission protected',async()=>{
 const profile={id:'saved-vip',name:'VIP Guest',email:'vip@example.com',phone:'+919876543210',company:'Example',designation:'Director',category:'vip',phoneVerified:false,hasSavedPhoto:false},m=mock(profile),user={id:'desk',role:'staff',offices:['Pune'],permissions:defaultPermissions('staff')},root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(Registration,{api:m.api,assisted:true,staffUser:user})));await change(field('Registration category'),'vip');
  assert(document.querySelector('.submit-button').disabled);await change(field('Existing VIP mobile'),'543210');await click('Find VIP profile');await click('Use saved profile');
  assert(document.body.textContent.includes('Saved mobile: +919876543210'));assert.equal(field('Full name').value,'VIP Guest');assert.equal(field('Registration category').value,'vip');
  assert(!document.querySelector('.verification-panel'));assert(!m.calls.some(c=>c.path==='/public/phone/send'));
  assert(!document.querySelector('.submit-button').disabled);
 }finally{await act(async()=>root.unmount());}
});

for(const returning of [false,true])test('public Service/Worker remains selectable and keeps its category after '+(returning?'returning-profile':'new-phone')+' verification',async()=>{
 const profile=returning?{profileId:'saved-worker',name:'Saved Worker',email:'worker@example.com',company:'Service Company',designation:'Technician',hasPhoto:false}:null,m=mock(profile,{visitFlowEnabled:false}),root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(Registration,{api:m.api})));await change(field('Registration category'),'worker');
  assert.equal(field('Full name'),undefined);assert.equal(field('Reason for unverified registration'),undefined);assert(document.querySelector('.submit-button').disabled);
  await verify();assert.equal(field('Registration category').value,'worker');assert(![...field('Registration category').options].some(o=>o.value==='vip'));
  if(returning)assert.equal(field('Full name').value,'Saved Worker');
  for(const [name,value]of [['Full name','Worker Guest'],['Email address','worker@example.com'],['Company name','Service Company'],['Designation','Technician'],['Someone not listed?','Facilities Host'],['Purpose of visit','Water filter repair']])await change(field(name),value);
  await act(()=>document.querySelector('.consent input').click());await act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
  const sent=m.calls.find(c=>c.path==='/public/visits');assert(sent);assert.equal(sent.body.visitorCategory,'service');assert.equal(sent.body.verificationProof,'fictional-verified-proof');
 }finally{await act(async()=>root.unmount());}
});
