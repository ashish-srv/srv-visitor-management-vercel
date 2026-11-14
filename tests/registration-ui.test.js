import test from 'node:test';
import assert from 'node:assert/strict';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import {jsxModule} from './jsx-loader.js';
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://reception.example/'});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;globalThis.Node=dom.window.Node;globalThis.location=dom.window.location;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client'),{default:RegistrationPanel}=await jsxModule('RegistrationForm.jsx'),{CheckoutMembers}=await jsxModule('Checkout.jsx'),h=React.createElement;
const change=(node,value)=>act(()=>{Object.getOwnPropertyDescriptor(node instanceof window.HTMLSelectElement?window.HTMLSelectElement.prototype:window.HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new window.Event(node instanceof window.HTMLSelectElement?'change':'input',{bubbles:true}));});
const field=label=>[...document.querySelectorAll('label.field')].find(l=>l.querySelector('span')?.textContent.startsWith(label))?.querySelector('input,select');
const click=text=>act(async()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text).click();});
const config={enabled:true,officeName:'SRV Media',offices:['Pune','Kolkata','Delhi'],whatsappEnabled:true,otpEnabled:false,selfiesAvailable:false,selfiesRequired:false,pocs:[{id:'pune-id',name:'Pune Host',designation:'Director',offices:['Pune']},{id:'kolkata-id',name:'Kolkata Host',offices:['Kolkata']},{id:'legacy-id',name:'All Office Host',offices:[]}]};
test('registration defaults to India, filters hosts by office and adds named group members without submitting',async()=>{
 let submits=0;const api=async path=>{if(path==='/public/config')return config;submits++;return{};},root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(RegistrationPanel,{api})));
 assert.equal(field('Country code').value,'91');assert(document.querySelector('svg[aria-label="India flag"]'));assert.equal(field('Office visiting').value,'Pune');
 await act(()=>document.querySelector('.multi-trigger').click());assert(document.body.textContent.includes('Pune Host (Director)'));assert(!document.body.textContent.includes('Kolkata Host'));await click('Cancel');
 await change(field('Office visiting'),'Kolkata');await act(()=>document.querySelector('.multi-trigger').click());assert(!document.body.textContent.includes('Pune Host'));assert(document.body.textContent.includes('Kolkata Host'));assert(document.body.textContent.includes('All Office Host'));await click('Cancel');
 await change(field('Registration type'),'group');assert(field('Visitor 2 full name'));await click('Add visitor');assert(field('Visitor 3 full name'));assert(document.body.textContent.includes('3 visitors in total'));assert.equal(submits,0);await act(async()=>root.unmount());
});
test('visitors may register without OTP, while reception has a required reason field',async()=>{
 const api=async()=>({...config,otpEnabled:true}),root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(RegistrationPanel,{api})));assert(![...document.querySelectorAll('button')].find(b=>b.textContent.includes('Register my visit without verification')).disabled);assert(!field('Reason for unverified'));assert(document.body.textContent.includes('WhatsApp verification is optional'));
 await act(async()=>root.render(h(RegistrationPanel,{api,assisted:true})));assert(field('Reason for unverified registration').required);await act(async()=>root.unmount());
});
test('checkout identifies prior actors and submits only the remaining members on explicit confirmation',async()=>{
 let calls=[];const members=[{id:'a',name:'Already Out',checked_out_at:'2026-11-14T09:00:00Z',checked_out_by:'First Host',checkout_recorded_at:'2026-11-14T09:02:00Z',checkout_channel:'host/link'},{id:'b',name:'Still Here',checked_out_at:null}],api=async(path,body)=>{calls.push({path,body});return{members,message:'Recorded'};},root=createRoot(document.getElementById('root'));
 await act(async()=>root.render(h(CheckoutMembers,{api,visit:{id:'visit-id'},members,token:'personal-test-link',onSaved(){}})));assert.equal(calls.length,0);assert(document.body.textContent.includes('Already checked out by First Host'));assert(document.querySelectorAll('.checkout-member input')[0].disabled);assert(!document.querySelectorAll('.checkout-member input')[1].disabled);
 await click('Clear selection');assert([...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Confirm checkout')).disabled);await click('Select remaining');await act(async()=>document.querySelector('form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));assert.equal(calls.length,1);assert.deepEqual(calls[0].body.memberIds,['b']);assert.equal(calls[0].path,'/checkout/confirm');await act(async()=>root.unmount());
});
