import {fail,offices as locations} from './domain.js';
export function allowedOffices(user){
 if(user?.role==='staff'){
  const values=(user.offices||[]).filter(v=>locations.includes(v));
  if(!values.length)fail(403,'Ask a Super Admin to assign an office to your desk account.');
  return values;
 }
 return locations;
}
export function requireOffice(user,office){if(user?.role==='staff'&&!allowedOffices(user).includes(office))fail(403,'This office is outside your assigned access.');}
export function scopedFilters(raw,user){
 if(user?.role!=='staff')return raw;
 const allowed=allowedOffices(user);
 let requested=raw.offices;
 if(typeof requested==='string'){try{requested=JSON.parse(requested);}catch{fail(400,'Invalid office filter.');}}
 if(requested&&!Array.isArray(requested))fail(400,'Invalid office filter.');
 if(requested?.some(v=>!allowed.includes(v)))fail(403,'This office is outside your assigned access.');
 return {...raw,offices:requested?.length?requested:allowed};
}
