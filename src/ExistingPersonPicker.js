import React,{useId,useState} from 'react';
const h=React.createElement;

export default function ExistingPersonPicker({people,value,onChange,disabled=false}){
 const id=useId(),[search,setSearch]=useState('');
 const query=search.trim().toLowerCase();
 const roles=p=>[p.is_poc?'Host':'',p.is_fixed?'Fixed recipient':''].filter(Boolean).join(' + ');
 const visible=people.filter(p=>p.id===value||[p.name,p.designation,p.department,p.email,roles(p)].join(' ').toLowerCase().includes(query));
 const label=p=>`${p.name}${p.designation?' ('+p.designation+')':''} · ${roles(p)} · ${p.email?.trim()||'Email missing'}${p.application_user_id?' · Already an application user':''}${!p.active?' · Inactive contact':''}`;
 return h('div',{className:'field existing-person-picker'},
  h('label',{htmlFor:id},'Existing host / fixed recipient *'),
  h('input',{type:'search',value:search,disabled,'aria-label':'Search existing hosts and fixed recipients',placeholder:'Search name, email, designation or department',onChange:e=>setSearch(e.target.value)}),
  h('select',{id,required:true,value,disabled,onChange:e=>{onChange(people.find(p=>p.id===e.target.value)||null);setSearch('');}},
   h('option',{value:''},'Select an existing person'),
   visible.map(p=>h('option',{key:p.id,value:p.id,disabled:!p.email?.trim()||!!p.application_user_id},label(p)))
  ),
  !visible.length&&h('small',null,people.length?'No matching people.':'Add hosts or fixed recipients in People & recipients first.'),
  h('small',null,'An email is required for Google sign-in. Add missing emails in People & recipients. For someone already added, use Edit access in the application users list.')
 );
}
