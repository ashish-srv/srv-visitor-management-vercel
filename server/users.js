import {randomUUID} from 'node:crypto';
import {notificationEvents} from '../src/visit-flow.js';
import {email,text,isUuid,fail,offices as locations} from './domain.js';
import {permissionsFor,roleLabels} from '../src/permissions.js';
const columns='id,email,name,role,permissions,active,offices,notifications,last_login_at,created_at,updated_at,(google_sub IS NOT NULL) AS google_linked';
const access=row=>row?{id:row.id,email:row.email,name:row.name||row.email,role:row.role,permissions:permissionsFor(row.role,row.permissions),provider:'google',offices:row.offices||[],notifications:row.notifications}:null;
const migrationError=e=>{if(e.code==='42P01')fail(503,'Run db/004-google-users.sql in the reception Neon database to enable application users and Google sign-in.');throw e;};
export function makeUserStore(db){
 return {
  async appUsers(){try{return(await db.query(`SELECT ${columns} FROM app_users ORDER BY email`)).rows.map(r=>({...r,permissions:permissionsFor(r.role,r.permissions)}));}catch(e){migrationError(e);}},
  async appUserPeople(){
   try{return(await db.query(`SELECT p.id,p.name,p.designation,p.department,p.email,p.is_poc,p.is_fixed,p.active,u.id AS application_user_id FROM people p LEFT JOIN app_users u ON u.email=lower(btrim(p.email)) WHERE p.is_poc OR p.is_fixed ORDER BY p.name,p.email,p.id`)).rows;}catch(e){migrationError(e);}
  },
  async saveAppUser(input,actor){
   if(actor.role!=='super_admin')fail(403,'Only Super Admin can manage users and permissions.');
   const id=input.id||randomUUID(),sourceId=input.personId,role=input.role;
   if(!isUuid(id)||!Object.hasOwn(roleLabels,role))fail(400,'Enter a valid name/email and role.');
   if(sourceId!==undefined&&(!isUuid(sourceId)||input.id))fail(400,'Select an existing host or fixed recipient to add as a new application user.');
   const permissions=permissionsFor(role,input.permissions),active=input.active!==false;
   const offices=Array.isArray(input.offices)?[...new Set(input.offices)]:[];
   if(offices.some(v=>!locations.includes(v))||role==='staff'&&!offices.length)fail(400,'Assign at least one valid office to a desk user.');
   const notifications=input.notifications||{mode:'off',events:[]};
   if(!['off','all','custom'].includes(notifications.mode)||!Array.isArray(notifications.events)||notifications.events.some(v=>!Object.hasOwn(notificationEvents,v)))fail(400,'Choose valid email notification preferences.');
   try{return await db.transaction(async client=>{
    await client.query('SELECT id FROM settings WHERE id=true FOR UPDATE');
    const source=sourceId?(await client.query('SELECT id,name,email FROM people WHERE id=$1 AND (is_poc OR is_fixed) FOR SHARE',[sourceId])).rows[0]:null;
    if(sourceId&&!source)fail(404,'This host or fixed recipient no longer exists. Refresh the list.');
    const address=email(source?source.email:input.email),name=text(source?source.name:input.name||'',100);
    if(!address)fail(400,source?'Add an email to this person in People & recipients before granting application access.':'Enter a valid name/email and role.');
    const previous=(await client.query('SELECT * FROM app_users WHERE id=$1',[id])).rows[0];
    if(previous&&previous.email!==address)fail(400,'The Google email of an existing user cannot be changed. Deactivate it and add the new email separately.');
    if(previous?.active&&previous.role==='super_admin'&&(!active||role!=='super_admin')){
     const other=(await client.query("SELECT id FROM app_users WHERE active=true AND role='super_admin' AND id<>$1 LIMIT 1",[id])).rows[0];
     if(!other)fail(409,'Keep at least one active Google Super Admin. Add another before changing this account.');
    }
    const row=(await client.query(`INSERT INTO app_users(id,email,name,role,permissions,active,offices,notifications) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8::jsonb) ON CONFLICT(id) DO UPDATE SET name=excluded.name,role=excluded.role,permissions=excluded.permissions,active=excluded.active,offices=excluded.offices,notifications=excluded.notifications,updated_at=now() RETURNING ${columns}`,[id,address,name,role,JSON.stringify(permissions),active,offices,JSON.stringify(notifications)])).rows[0];
    await client.query("INSERT INTO audit(id,actor,action,channel,detail) VALUES($1,$2,'application_user_saved','app',$3::jsonb)",[randomUUID(),actor.email||actor.name,JSON.stringify({userId:id,email:address,role,active,permissions,offices,notifications,previousRole:previous?.role,...(source?{sourcePersonId:source.id}:{})})]);
    return {...row,permissions:permissionsFor(row.role,row.permissions)};
   });}catch(e){if(e.code==='23505')fail(409,'That email already has an application user account. Edit the existing account.');migrationError(e);}
  },
  async authorizeGoogle(identity){
   try{return await db.transaction(async client=>{
    const row=(await client.query('SELECT * FROM app_users WHERE email=$1 FOR UPDATE',[identity.email])).rows[0];
    if(!row?.active)fail(403,'This Google account has not been granted application access. Ask a Super Admin.');
    if(row.google_sub&&row.google_sub!==identity.sub)fail(403,'This account identity differs from the approved Google account. Ask a Super Admin.');
    await client.query('UPDATE app_users SET google_sub=$1,last_login_at=now() WHERE id=$2',[identity.sub,row.id]);
    return access(row);
   });}catch(e){migrationError(e);}
  },
  async sessionUser(id,sub){try{return access((await db.query('SELECT * FROM app_users WHERE id=$1 AND google_sub=$2 AND active=true',[id,sub])).rows[0]);}catch(e){migrationError(e);}},
  async recordSignIn(user){await db.query("INSERT INTO audit(id,actor,action,channel,detail) VALUES($1,$2,'staff_signed_in','app',$3::jsonb)",[randomUUID(),user.email||user.name,JSON.stringify({role:user.role,provider:user.provider})]);}
 };
}
