import React from 'react';
const h=React.createElement;
const when=value=>new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});

export default function CleanupPreview({rows,selectedIds,onChange,disabled=false}){
 const selected=new Set(selectedIds),all=rows.length>0&&rows.every(row=>selected.has(row.id)),some=rows.some(row=>selected.has(row.id));
 const toggle=(id,checked)=>onChange(checked?[...selectedIds,id]:selectedIds.filter(value=>value!==id));
 return h('div',null,
  h('div',{className:'cleanup-selection-toolbar'},
   h('label',{className:'check-label'},h('input',{type:'checkbox',disabled,checked:all,ref:node=>{if(node)node.indeterminate=some&&!all;},onChange:e=>onChange(e.target.checked?rows.map(row=>row.id):[])}),'Select all'),
   h('strong',{'aria-live':'polite'},`${selectedIds.length} of ${rows.length} selected`),
   h('button',{type:'button',className:'button small quiet',disabled:disabled||!selectedIds.length,onClick:()=>onChange([])},'Clear selection')
  ),
  h('div',{className:'cleanup-preview-table',tabIndex:0,role:'region','aria-label':'Scrollable visits available for deletion'},
   h('table',{'aria-label':'Visits available for deletion'},
    h('thead',null,h('tr',null,...['Select','Reference','Visitor','Check-in (IST)','Status'].map(label=>h('th',{key:label,scope:'col'},label)))),
    h('tbody',null,...rows.map(row=>h('tr',{key:row.id},
     h('td',null,h('input',{type:'checkbox',disabled,checked:selected.has(row.id),'aria-label':`Select ${row.visitor_name} (${row.reference})`,onChange:e=>toggle(row.id,e.target.checked)})),
     h('td',null,row.reference),h('td',null,h('strong',null,row.visitor_name)),h('td',null,when(row.created_at)),h('td',null,h('span',{className:'status '+row.status},row.status))
    )))
   )
  )
 );
}
