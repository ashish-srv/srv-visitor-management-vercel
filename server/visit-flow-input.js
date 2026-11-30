import {fail,text,isUuid} from './domain.js';
export function flowInput(body,{staff=false}={}){
 const category=body.visitorCategory||'regular';
 if(!['regular','service','vip'].includes(category))fail(400,'Choose a valid visitor category.');
 if(!staff&&category==='vip')fail(403,'Only authorised staff can register VIP visitors.');
 const profileId=body.profileId||'';
 if(profileId&&!isUuid(profileId))fail(400,'Choose a valid visitor profile.');
 let scheduledAt=null;
 if(body.scheduledAt){
  const raw=text(body.scheduledAt,50);
  const date=new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)?raw+':00+05:30':raw);
  if(!Number.isFinite(date.getTime()))fail(400,'Choose a valid scheduled arrival date and time.');
  scheduledAt=date.toISOString();
 }
 return {visitorCategory:category,profileId,scheduledAt,useSavedPhoto:body.useSavedPhoto!==false};
}
