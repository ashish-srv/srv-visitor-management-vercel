import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React,{act,useReducer,useState} from 'react';
import MultiSelect from '../src/MultiSelect.js';
import {filterState,emptyFilters} from '../src/filter-state.js';
const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://reception.example'});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;globalThis.Node=dom.window.Node;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client'),h=React.createElement;
const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent===text);
const click=node=>act(()=>node.click());
const option=text=>[...document.querySelectorAll('.multi-option')].find(l=>l.textContent===text)?.querySelector('input');

test('multi-select stages changes, OK commits, Clear waits for OK, Escape cancels and Reset clears the applied selection',async()=>{
 let state;
 function Harness(){const [model,dispatch]=useReducer(filterState,{draft:emptyFilters(),applied:emptyFilters(),page:4});state=model;return h('div',null,h(MultiSelect,{label:'Hosts',placeholder:'All hosts',options:[{value:'a',label:'Priya Shah'},{value:'b',label:'Shah, Amit'}],value:model.draft.hosts,onChange:hosts=>dispatch({type:'apply',value:{...model.draft,hosts}})}),h('button',{onClick:()=>dispatch({type:'reset'})},'Reset all'));}
 const root=createRoot(document.getElementById('root'));await act(()=>root.render(h(Harness)));
 await click(document.querySelector('.multi-trigger'));await click(option('Priya Shah'));await click(option('Shah, Amit'));assert.deepEqual(state.applied.hosts,[]);
 await click(button('OK'));assert.deepEqual(state.applied.hosts,['a','b']);assert.equal(state.page,1);assert.equal(document.querySelector('[role=dialog]'),null);
 await click(document.querySelector('.multi-trigger'));await click(button('Clear'));assert.deepEqual(state.applied.hosts,['a','b']);await click(button('Cancel'));assert.deepEqual(state.applied.hosts,['a','b']);
 await click(document.querySelector('.multi-trigger'));await click(button('Clear'));await click(button('OK'));assert.deepEqual(state.applied.hosts,[]);
 await click(document.querySelector('.multi-trigger'));await click(option('Priya Shah'));await act(()=>document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true})));assert.deepEqual(state.applied.hosts,[]);assert.equal(document.activeElement,document.querySelector('.multi-trigger'));
 await click(document.querySelector('.multi-trigger'));await click(option('Shah, Amit'));await click(button('OK'));await click(button('Reset all'));assert.deepEqual(state.applied,emptyFilters());assert.equal(document.querySelector('.multi-trigger').textContent,'All hosts');
 await act(()=>root.unmount());
});

test('visitor host dropdown keeps the list collapsed, searches departments and confirms multiple people without submitting the form',async()=>{
 let selected=[],submitted=0;
 const hosts=[{value:'private-id-1',label:'Priya Shah (Director)',searchText:'Operations'},{value:'private-id-2',label:'Amit Mehta (Manager)',searchText:'Analytics'},{value:'private-id-3',label:'Sam Roy',searchText:'Finance'}];
 function Visitor(){const [value,setValue]=useState([]);selected=value;return h('form',{onSubmit:e=>{e.preventDefault();submitted++;}},h(MultiSelect,{label:'Person(s) to meet',placeholder:'Select people to meet',required:true,options:hosts,value,onChange:setValue,max:2,renderOption:o=>h('span',null,h('img',{src:'https://test.public.blob.vercel-storage.com/photo.webp',alt:o.label+' photo'}),o.label,h('small',null,o.searchText))}));}
 const root=createRoot(document.getElementById('root'));await act(()=>root.render(h(Visitor)));
 assert.equal(document.querySelector('.multi-option'),null);assert(!document.body.textContent.includes('Priya Shah'));
 await click(document.querySelector('.multi-trigger'));assert.equal(document.querySelectorAll('.multi-option img').length,3);assert(!document.body.textContent.includes('private-id-'));
 const input=document.querySelector('.multi-search input');
 await act(()=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(input,'analytics');input.dispatchEvent(new window.Event('input',{bubbles:true}));});
 assert.equal(document.querySelectorAll('.multi-option').length,1);assert(document.querySelector('.multi-option').textContent.includes('Amit Mehta'));
 await click(document.querySelector('.multi-option input'));
 await act(()=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new window.Event('input',{bubbles:true}));});
 await click([...document.querySelectorAll('.multi-option')].find(l=>l.textContent.includes('Priya Shah')).querySelector('input'));
 assert([...document.querySelectorAll('.multi-option')].find(l=>l.textContent.includes('Sam Roy')).querySelector('input').disabled);
 await click(button('OK'));assert.deepEqual(selected,['private-id-2','private-id-1']);assert.equal(submitted,0);assert.equal(document.querySelectorAll('.multi-option').length,0);
 await click(document.querySelector('.multi-trigger'));await click(button('Clear'));await click(button('OK'));assert.deepEqual(selected,[]);assert.equal(submitted,0);
 await act(()=>root.unmount());
});
