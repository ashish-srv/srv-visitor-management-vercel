export const emptyFilters=()=>({from:'',to:'',statuses:[],hosts:[],offices:[],attendance:[],search:''});
export function filterParams(filters,extra={}){
 const params=new URLSearchParams();
 for(const [key,value] of Object.entries({...filters,...extra}))params.set(key,Array.isArray(value)?JSON.stringify(value):String(value));
 return params;
}
export function filterState(state,action){
 if(action.type==='reset')return {draft:emptyFilters(),applied:emptyFilters(),page:1};
 if(action.type==='draft')return {...state,draft:action.value};
 if(action.type==='apply')return {draft:action.value,applied:action.value,page:1};
 if(action.type==='page')return {...state,page:action.value};
 return state;
}

export function dashboardFilters(metric, offices, dateIST) {
 const filters = { ...emptyFilters(), offices: [...offices] };
 switch (metric) {
  case 'year_people': {
   const year = dateIST.slice(0, 4);
   return { ...filters, from: year + '-01-01', to: year + '-12-31',attendance:['entered'] };
  }
  case 'today':
   return { ...filters, from: dateIST, to: dateIST,attendance:['entered'] };
  case 'onsite':
   return { ...filters, attendance: ['onsite'] };
  case 'pending':
   return { ...filters, statuses: ['awaiting_final'] };
  case 'approved':
  case 'rejected':
   return { ...filters, statuses: [metric] };
  case 'total_people':return {...filters,attendance:['entered']};
  default:
   return filters;
 }
}
