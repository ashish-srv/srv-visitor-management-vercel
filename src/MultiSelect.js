import React,{useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown,Search} from 'lucide-react';
const h=React.createElement;

export default function MultiSelect({label,options,value,onChange,placeholder='All',max=Infinity,disabled=false,renderOption,searchPlaceholder='Search options',emptyMessage='No matching options.',required=false,className=''}){
 const [open,setOpen]=useState(false),[draft,setDraft]=useState([]),[search,setSearch]=useState(''),[position,setPosition]=useState({});
 const button=useRef(null),panel=useRef(null),searchInput=useRef(null),id=useId();
 const close=()=>{setOpen(false);button.current?.focus();};
 useEffect(()=>{
  if(!open)return;
  const place=()=>{const r=button.current.getBoundingClientRect(),width=Math.min(Math.max(r.width,280),window.innerWidth-24),below=window.innerHeight-r.bottom-12,above=below<250&&r.top>below;
   setPosition({position:'fixed',width,left:Math.max(12,Math.min(r.left,window.innerWidth-width-12)),...(above?{bottom:window.innerHeight-r.top+6,maxHeight:r.top-18}:{top:r.bottom+6,maxHeight:below})});};
  place();searchInput.current?.focus();
  const outside=e=>{if(!panel.current?.contains(e.target)&&!button.current?.contains(e.target))setOpen(false);};
  const escape=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}};
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);window.addEventListener('resize',place);window.addEventListener('scroll',place,true);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);};
 },[open]);
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 const selected=value.map(v=>options.find(o=>o.value===v)?.label||v),summary=selected.length?selected.length===1?selected[0]:`${selected.length} selected`:placeholder;
 const visible=options.filter(o=>(o.label+' '+(o.searchText||'')).toLowerCase().includes(search.trim().toLowerCase()));
 return h('div',{className:'field multi-filter '+className},
  h('span',{id:id+'-label'},label,required&&h('b',{className:'required'},' *')),
  h('button',{ref:button,type:'button',className:'multi-trigger','aria-labelledby':id+'-label '+id+'-summary','aria-haspopup':'dialog','aria-expanded':open,'aria-controls':open?id:undefined,disabled,title:selected.join('; '),onClick:()=>{if(open)close();else{setDraft([...value]);setSearch('');setOpen(true);}}},h('span',{id:id+'-summary'},summary),h(ChevronDown,{size:15})),
  open&&createPortal(h('section',{ref:panel,id,role:'dialog','aria-label':label+' choices',className:'multi-menu '+(className?className+'-menu':''),style:position},
   h('div',{className:'multi-search'},h(Search,{size:15}),h('input',{ref:searchInput,'aria-label':'Search '+label,placeholder:searchPlaceholder,value:search,onChange:e=>setSearch(e.target.value)})),
   h('div',{className:'multi-options',role:'group','aria-label':label+' choices'},visible.length?visible.map(o=>h('label',{key:o.value,className:'multi-option'},h('input',{type:'checkbox',checked:draft.includes(o.value),disabled:!draft.includes(o.value)&&draft.length>=max,onChange:e=>setDraft(d=>e.target.checked?[...d,o.value]:d.filter(v=>v!==o.value))}),renderOption?renderOption(o):h('span',null,o.label))):h('p',{className:'empty-small'},emptyMessage)),
   h('div',{className:'multi-meta'},`${draft.length} selected${Number.isFinite(max)?' · maximum '+max:''}`),
   h('div',{className:'multi-actions'},h('button',{type:'button',className:'button small quiet',onClick:()=>setDraft([])},'Clear'),h('button',{type:'button',className:'button small quiet',onClick:close},'Cancel'),h('button',{type:'button',className:'button primary small',onClick:()=>{onChange([...draft]);close();}},'OK'))
  ),document.body)
 );
}
