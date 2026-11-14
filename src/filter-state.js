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
