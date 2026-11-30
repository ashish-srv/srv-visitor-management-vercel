import test from 'node:test';
import assert from 'node:assert/strict';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import {jsxModule} from './jsx-loader.js';
import {defaultPermissions} from '../src/permissions.js';
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://reception.example/'});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;globalThis.Node=dom.window.Node;globalThis.location=dom.window.location;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client'),{default:Desk}=await jsxModule('DeskWorkspace.jsx'),{default:Registration}=await jsxModule('RegistrationForm.jsx'),h=React.createElement;
const field=label=>[...document.querySelectorAll('label.field')].find(l=>l.querySelector('span')?.textContent.startsWith(label))?.querySelector('input,select,textarea');
const change=(el,value)=>act(()=>{const proto=el instanceof window.HTMLSelectElement?window.HTMLSelectElement.prototype:el instanceof window.HTMLTextAreaElement?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new window.Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));});
const click=text=>act(async()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);assert(button,'Missing button '+text);button.click();});
const user={id:'desk',email:'desk@example.com',role:'staff',offices:['Kolkata'],permissions:defaultPermissions('staff')};
const config={enabled:true,visitFlowEnabled:true,officeName:'SRV Media',offices:['Pune','Kolkata','Delhi'],otpEnabled:true,whatsappEnabled:true,selfiesRequired:false,selfiesAvailable:false,pocs:[]};
test('desk-assisted worker form permits missing phone/email and records the no-verification reason',async()=>{
 let submitted;const api=async(path,body)=>path==='/public/config'?config:(submitted={path,body},{reference:'VIS-NO-CONTACT',flow_version:2});
 const root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(Registration,{api,assisted:true,staffUser:user})));
  assert.equal(field('Office visiting').value,'Kolkata');
  await change(field('Registration category'),'worker');
  await act(()=>[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Visitor has no mobile number')).querySelector('input').click());
  assert.equal(field('Lead visitor mobile').required,false);assert.equal(field('Email address').required,false);
  await change(field('Full name'),'Repair Worker');await change(field('Someone not listed?'),'Facilities Host');await change(field('Purpose of visit'),'Water filter repair');
  await change(field('Reason for unverified registration'),'Worker has no mobile phone');
  await act(()=>document.querySelector('.consent input').click());
  await act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(submitted.path,'/admin/register');assert.equal(submitted.body.phone,'');assert.equal(submitted.body.email,'');assert.equal(submitted.body.visitorCategory,'service');assert.equal(submitted.body.office,'Kolkata');
  assert(document.body.textContent.includes('REGISTRATION COMPLETE'));assert(!document.body.textContent.includes('CHECK-IN COMPLETE'));
 }finally{await act(async()=>root.unmount());}
});
test('saved VIP profile reuses its original international phone and photo without another mobile OTP',async()=>{
 let submitted;const api=async(path,body)=>path==='/public/config'?{...config,selfiesAvailable:true,selfiesRequired:true}:(submitted=body,{reference:'VIS-RETURNING-VIP',flow_version:2});
 const root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(Registration,{api,assisted:true,staffUser:user,initialProfile:{id:'saved-profile',name:'Returning Guest',email:'',phone:'+493012345678',company:'Example',designation:'Director',category:'vip',hasSavedPhoto:true}})));
  assert(document.body.textContent.includes('+493012345678'));assert(document.body.textContent.includes('saved visitor photo'));
  assert(![...document.querySelectorAll('button')].some(b=>b.textContent==='Send code'));
  await change(field('Someone not listed?'),'Selected Host');await change(field('Purpose of visit'),'Scheduled VIP visit');
  await act(()=>document.querySelector('.consent input').click());
  await act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
  assert.equal(submitted.phone,'+493012345678');assert.equal(submitted.profileId,'saved-profile');assert.deepEqual(submitted.photoIds,[]);
 }finally{await act(async()=>root.unmount());}
});
test('desk entry verification displays waiting for a fresh host approval and exposes no direct regular check-in bypass',async()=>{
 const now=new Date().toISOString(),calls=[];
 let visit={id:'v',reference:'VIS-DESK',visitor_name:'Expected Guest',phone:'+919876543210',office_location:'Kolkata',group_size:1,visitor_category:'regular',flow_version:2,status:'approved',entry_state:'expected',scheduled_at:now,original_scheduled_at:now};
 const member={id:'m',name:'Expected Guest',is_lead:true,checked_out_at:null};
 const api=async(path,body)=>{
  calls.push({path,body});
  if(path.startsWith('/admin/desk?'))return{rows:[visit],offices:['Kolkata'],enabled:true};
  if(path.startsWith('/admin/desk/visit?'))return{visit,members:[member],passes:[],audit:[],approvals:[]};
  if(path==='/admin/desk/entry'){visit={...visit,entry_state:'waiting_host',entry_verified_at:now,entry_verified_by:user.email};return{message:'Entry pass verified. Awaiting host approval.'};}
  throw new Error('Unexpected '+path);
 };
 const root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(Desk,{api,user})));await click('Open visit');
  await change(field('Six-digit entry pass'),'012345');
  await act(async()=>field('Six-digit entry pass').closest('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
  assert(document.body.textContent.includes('Arrived — awaiting host approval'));
  assert(![...document.querySelectorAll('button')].some(b=>b.textContent==='Confirm checkout'));
  const call=calls.find(c=>c.path==='/admin/desk/entry');assert.equal(call.body.code,'012345');assert.equal(call.body.visitId,'v');
 }finally{await act(async()=>root.unmount());}
});
