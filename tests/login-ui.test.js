import test from 'node:test';
import assert from 'node:assert/strict';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import {jsxModule} from './jsx-loader.js';
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://reception.example/manage'});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;globalThis.Node=dom.window.Node;globalThis.location=dom.window.location;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client'),{default:Login}=await jsxModule('Login.jsx'),h=React.createElement;
const Brand=()=>h('a',{href:'/'},'SRV Media');
const enter=value=>act(()=>{const input=document.querySelector('input[name=password]');Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new window.Event('input',{bubbles:true}));});
const click=label=>act(async()=>{const button=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label||b.textContent.trim()===label);assert(button,'Missing '+label);button.click();});

test('management password form is visible alongside Google and eye button preserves the password without submitting',async()=>{
 const calls=[],data={csrf:'fictional-csrf',user:{role:'super_admin',name:'Test Owner'}},logins=[];
 const api=async(path,body)=>{calls.push({path,body});return path==='/auth/status'?{googleEnabled:true,passwordEnabled:true,passwordStatus:'available'}:data;};
 const root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(Login,{api,Brand,onLogin:result=>logins.push(result)})));
  assert(document.querySelector('a.google-login'));assert(document.body.textContent.includes('Management password login'));assert.equal(document.querySelector('details'),null);
  const input=document.querySelector('input[name=password]');assert.equal(input.type,'password');assert.equal(input.autocomplete,'current-password');
  await enter('Fictional-password-only-42');
  await click('Show password');assert.equal(input.type,'text');assert.equal(input.value,'Fictional-password-only-42');assert.equal(document.querySelector('.password-toggle').getAttribute('aria-pressed'),'true');
  assert.equal(calls.filter(c=>c.path==='/login').length,0);
  await click('Hide password');assert.equal(input.type,'password');assert.equal(input.value,'Fictional-password-only-42');
  await click('Sign in with management password');
  assert.deepEqual(calls.find(c=>c.path==='/login').body,{password:'Fictional-password-only-42'});assert.deepEqual(logins,[data]);
  assert.equal(input.value,'');
 }finally{await act(async()=>root.unmount());}
});
test('unavailable password login stays visible with a reason and exposes no active password form',async()=>{
 for(const [passwordStatus,expected]of [['too_short','shorter than 12 characters'],['disabled','disabled in this deployment'],['not_configured','has not been configured']]){
  const api=async()=>({googleEnabled:true,passwordEnabled:false,passwordStatus}),root=createRoot(document.getElementById('root'));
  try{
   await act(async()=>root.render(h(Login,{api,Brand,onLogin(){throw Error('Disabled login must not sign in');}})));
   assert(document.querySelector('a.google-login'));assert(document.body.textContent.includes('Management password login'));assert(document.body.textContent.includes(expected));
   assert.equal(document.querySelector('input[name=password]'),null);assert.equal(document.querySelector('form'),null);
  }finally{await act(async()=>root.unmount());}
 }
});
test('failed password login retains the entered value, masks it and allows a retry',async()=>{
 let attempts=0;
 const api=async path=>{if(path==='/auth/status')return{googleEnabled:false,passwordEnabled:true,passwordStatus:'available'};attempts++;throw Error('Incorrect management password.');};
 const root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(Login,{api,Brand,onLogin(){throw Error('Unexpected login');}})));
  await enter('Fictional-incorrect-password');await click('Show password');await click('Sign in with management password');
  const input=document.querySelector('input[name=password]');assert.equal(input.value,'Fictional-incorrect-password');assert.equal(input.type,'password');
  assert(document.querySelector('[role=alert]').textContent.includes('Incorrect management password'));assert.equal(attempts,1);
  await click('Sign in with management password');assert.equal(attempts,2);
 }finally{await act(async()=>root.unmount());}
});
