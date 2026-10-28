import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React,{act,useReducer} from 'react';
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
