import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React,{act,useState} from 'react';
import CleanupPreview from '../src/CleanupPreview.js';
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://reception.example'});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;globalThis.Node=dom.window.Node;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client'),h=React.createElement;

test('scrollable deletion preview identifies each entry and supports individual, all, clear and locked selections',async()=>{
 const rows=[{id:'a',reference:'VIS-A',visitor_name:'First Visitor',created_at:'2026-10-28T18:30:00Z',status:'pending'},{id:'b',reference:'VIS-B',visitor_name:'Second Visitor',created_at:'2026-10-29T08:00:00Z',status:'approved'},{id:'c',reference:'VIS-C',visitor_name:'Third Visitor',created_at:'2026-10-29T09:00:00Z',status:'rejected'}];
 let selected,submitted=0;
 function Harness({disabled=false}){const [ids,setIds]=useState(rows.map(row=>row.id));selected=ids;return h('form',{onSubmit:e=>{e.preventDefault();submitted++;}},h(CleanupPreview,{rows,selectedIds:ids,onChange:setIds,disabled}));}
 const root=createRoot(document.getElementById('root'));await act(()=>root.render(h(Harness)));
 const all=()=>document.querySelector('.check-label input'),choices=()=>[...document.querySelectorAll('tbody input')];
 assert(document.querySelector('[role=region][tabindex="0"]'));assert.equal(document.querySelectorAll('tbody tr').length,3);
 for(const row of rows){assert(document.body.textContent.includes(row.visitor_name));assert(document.body.textContent.includes(row.reference));assert(document.body.textContent.includes(row.status));}
 assert.match(document.querySelector('tbody tr').textContent,/29[\s-]*Oct[\s-]*2026/,'Check-in date uses IST');assert(all().checked);
 await act(()=>choices()[1].click());assert.deepEqual(selected,['a','c']);assert(!all().checked);assert(all().indeterminate);assert(document.body.textContent.includes('2 of 3 selected'));
 await act(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Clear selection').click());assert.deepEqual(selected,[]);assert(!all().indeterminate);assert(choices().every(c=>!c.checked));
 await act(()=>all().click());assert.deepEqual(selected,['a','b','c']);assert(choices().every(c=>c.checked));
 await act(()=>all().click());assert.deepEqual(selected,[]);
 await act(()=>choices()[0].click());assert.deepEqual(selected,['a']);
 await act(()=>root.render(h(Harness,{disabled:true})));assert([...document.querySelectorAll('input,button')].every(control=>control.disabled));assert.equal(submitted,0,'Selection controls do not submit the deletion form');
 await act(()=>root.unmount());
});
