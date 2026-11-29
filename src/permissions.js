export const roleLabels={super_admin:'Super Admin',admin:'Admin',application_user:'Application User',staff:'Staff / Desk User'};
export const permissionLabels={
 view_visits:'View dashboard and all visitor history',
 export_visits:'Download visitor reports and audit history',
 manage_people:'Add, edit and bulk upload hosts and fixed recipients',
 manage_settings:'Manage registration, email, WhatsApp and welcome settings',
 retry_notifications:'Retry confirmed failed notifications',
 desk_access:'Use the desk workspace for assigned offices',
 manage_attendance:'Check in and check out visitors',
 reschedule_visits:'Edit a visit’s scheduled arrival',
 manage_vips:'Create and manage VIP visitor profiles',
 view_photos:'View private visitor selfies',
 manage_users:'Manage application users, roles and permissions'
};
const requiresVisitHistory=new Set(['export_visits','retry_notifications','manage_attendance','view_photos']);
const editableRole=role=>['admin','application_user','staff'].includes(role);
export function defaultPermissions(role){
 const result=Object.fromEntries(Object.keys(permissionLabels).map(key=>[key,role==='super_admin'||role==='admin'&&key!=='manage_users'||role==='application_user'&&key==='view_visits'||role==='staff'&&['desk_access','manage_attendance','reschedule_visits'].includes(key)]));
 return {...result,register_visitors:result.manage_attendance,check_out_visitors:result.manage_attendance};
}
export function permissionsFor(role,permissions={}){
 const result=defaultPermissions(role);if(!editableRole(role))return result;
 for(const key of Object.keys(result))if(key!=='manage_users'&&typeof permissions?.[key]==='boolean')result[key]=permissions[key];
 const desk=role==='staff'&&result.desk_access;
 if(typeof permissions?.manage_attendance==='boolean'||role==='staff'){
  const allowed=result.manage_attendance&&(result.view_visits||desk);
  result.register_visitors=allowed;result.check_out_visitors=allowed;
 }
 if(!result.view_visits){
  for(const key of requiresVisitHistory)if(!desk||!['manage_attendance','view_photos'].includes(key))result[key]=false;
  if(!desk)result.check_out_visitors=false;
 }
 if(result.register_visitors&&result.check_out_visitors)result.desk_access=true;
 result.manage_attendance=result.register_visitors===result.check_out_visitors?result.register_visitors:null;
 return result;
}
export function canConfigurePermission(role,key,permissions){
 if(!editableRole(role)||!Object.hasOwn(permissionLabels,key)||key==='manage_users')return false;
 if(key==='manage_attendance'&&permissions.manage_attendance===null)return true;
 if(role==='staff'&&permissions.desk_access&&['manage_attendance','view_photos'].includes(key))return true;
 return !requiresVisitHistory.has(key)||permissions.view_visits===true;
}
export const hasPermission=(user,key)=>!!user&&(user.role==='super_admin'||key!=='manage_users'&&user.permissions?.[key]===true);
export const recoveryUser=()=>({id:null,name:'Recovery Administrator',email:'',role:'super_admin',permissions:defaultPermissions('super_admin'),provider:'password',offices:[],notifications:{mode:'off',events:[]}});
