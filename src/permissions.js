export const roleLabels={super_admin:'Super Admin',admin:'Admin',application_user:'Application User'};
export const permissionLabels={view_visits:'View dashboard and all visitor history',export_visits:'Download visitor reports and audit history',manage_people:'Add, edit and bulk upload hosts and fixed recipients',manage_settings:'Manage registration, email, WhatsApp and welcome settings',retry_notifications:'Retry confirmed failed notifications',register_visitors:'Register and assist visitors, including unverified guests',check_out_visitors:'Record visitor departures as reception',view_photos:'View private visitor selfies',manage_users:'Manage application users, roles and permissions'};
export function defaultPermissions(role){return Object.fromEntries(Object.keys(permissionLabels).map(key=>[key,role==='super_admin'||role==='admin'&&!['manage_users'].includes(key)||role==='application_user'&&key==='view_visits']));}
export function permissionsFor(role,permissions={}){
 const result={...defaultPermissions(role),...Object.fromEntries(Object.keys(permissionLabels).filter(k=>typeof permissions[k]==='boolean').map(k=>[k,permissions[k]]))};
 if(role==='super_admin')return defaultPermissions(role);
 result.manage_users=false;
 if(role==='application_user')for(const key of Object.keys(result))if(!['view_visits','export_visits','view_photos'].includes(key))result[key]=false;
 if(!result.view_visits){result.export_visits=false;result.retry_notifications=false;}
 return result;
}
export const hasPermission=(user,key)=>!!user&&(user.role==='super_admin'||user.permissions?.[key]===true);
export const recoveryUser=()=>({id:null,name:'Recovery Administrator',email:'',role:'super_admin',permissions:defaultPermissions('super_admin'),provider:'password'});
