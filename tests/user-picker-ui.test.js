import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React,{act,useState} from 'react';
import ExistingPersonPicker from '../src/ExistingPersonPicker.js';
import {defaultPermissions,permissionLabels} from '../src/permissions.js';
import {jsxModule} from './jsx-loader.js';
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://reception.example'});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;globalThis.Node=dom.window.Node;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client'),h=React.createElement;

test('existing-person picker searches hosts and fixed recipients, selects one identity and blocks missing/duplicate accounts',async()=>{
 const people=[
  {id:'host',name:'Priya Shah',designation:'Director',department:'Operations',email:'priya@example.com',is_poc:true,active:true},
  {id:'fixed',name:'Amit Mehta',email:'amit@example.com',is_fixed:true,active:true},
  {id:'missing',name:'No email',email:'',is_poc:true,active:true},
  {id:'existing',name:'Already added',email:'existing@example.com',is_poc:true,is_fixed:true,active:true,application_user_id:'account'}
 ];
 let chosen=null;
 function Harness(){const [value,setValue]=useState('');return h(ExistingPersonPicker,{people,value,onChange:p=>{chosen=p;setValue(p?.id||'');}});}
 const root=createRoot(document.getElementById('root'));await act(()=>root.render(h(Harness)));
 const select=document.querySelector('select'),option=id=>select.querySelector(`option[value="${id}"]`);
 assert(select.required);assert(option('missing').disabled);assert(option('existing').disabled);
 assert(option('existing').textContent.includes('Host + Fixed recipient'));assert(option('existing').textContent.includes('Already an application user'));
 const search=document.querySelector('input[type=search]');
 const enter=async text=>act(()=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(search,text);search.dispatchEvent(new window.Event('input',{bubbles:true}));});
 await enter('OPERATIONS');assert(option('host'));assert.equal(option('fixed'),null);
 await enter('amit@example.com');assert(option('fixed'));assert.equal(option('host'),null);
 await act(()=>{select.value='fixed';select.dispatchEvent(new window.Event('change',{bubbles:true}));});
 assert.equal(chosen,people[1]);assert.equal(select.value,'fixed');assert.equal(search.value,'');
 await enter('no match');assert(option('fixed'),'Selected identity remains in the list while searching');
 await act(()=>{select.value='';select.dispatchEvent(new window.Event('change',{bubbles:true}));});assert.equal(chosen,null);
 await enter('nothing matches');assert(document.body.textContent.includes('No matching people.'));
 await act(()=>root.unmount());
});


test('the user editor provides one combined attendance checkbox for Application Users',async()=>{
 const {default:UserManagement}=await jsxModule('UserManagement.jsx');
 const account={id:'user-1',name:'Test staff',email:'staff@example.com',active:true,role:'application_user',permissions:defaultPermissions('application_user')};
 let submitted;
 const api=async(path,body,method)=>{
  if(method==='PUT'){submitted=body;return body;}
  return path==='/admin/users'?[account]:[];
 };
 const root=createRoot(document.getElementById('root'));
 try{
  await act(async()=>root.render(h(UserManagement,{api})));
  const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
  const permission=key=>[...document.querySelectorAll('.permission-grid label')].find(label=>label.textContent.trim()===permissionLabels[key]).querySelector('input');
  await act(async()=>button('Edit access').click());
  assert.equal(document.querySelector('.user-access-editor select').value,'application_user');
  assert.equal(permission('manage_users').disabled,true);
  assert.equal(permission('manage_attendance').checked,false);
  assert.equal(permission('manage_attendance').disabled,false);
  assert.equal([...document.querySelectorAll('.permission-grid label')].filter(label=>/check (?:in|out)/i.test(label.textContent)).length,1);

  await act(async()=>permission('view_visits').click());
  assert.equal(permission('manage_attendance').disabled,true);
  await act(async()=>permission('view_visits').click());
  await act(async()=>permission('manage_attendance').click());
  await act(async()=>document.querySelector('.user-access-editor form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));

  assert.equal(submitted.role,'application_user');
  assert.equal(submitted.permissions.view_visits,true);
  assert.equal(submitted.permissions.manage_attendance,true);
  assert.equal(submitted.permissions.register_visitors,true);
  assert.equal(submitted.permissions.check_out_visitors,true);
  assert.equal(submitted.permissions.manage_users,false);
  assert.equal(submitted.permissions.manage_settings,false);
 }finally{
  await act(async()=>root.unmount());
 }
});
