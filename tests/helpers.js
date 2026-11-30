import {sign} from '../server/security.js';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {makeStore} from '../server/store.js';
import {defaults,visitInput,personInput} from '../server/domain.js';
export const env={APP_URL:'https://reception.example',SESSION_SECRET:'test-session-secret-32-characters-minimum',N8N_WEBHOOK_SECRET:'test-workflow-secret-32-characters-minimum',ADMIN_PASSWORD:'fictional-testing-password-only',DATABASE_URL:'test-only'};
export async function fixture(){
 const pg=new PGlite();await pg.exec(readFileSync(new URL('../db/001-schema.sql',import.meta.url),'utf8'));
 const db={query:(s,p)=>pg.query(s,p),transaction:fn=>pg.transaction(tx=>fn(tx))},store=makeStore(db,env);
 const people=[personInput({name:'Priya Shah',designation:'Operations Head',department:'Operations',email:'priya@example.com',phone:'919111111111',is_poc:true}),personInput({name:'Amit Mehta',designation:'Account Director',email:'amit@example.com',phone:'919222222222',is_poc:true}),personInput({name:'Fixed recipient',email:'fixed@example.com',phone:'919333333333',is_fixed:true})];
 for(const p of people)await store.savePerson(p);
 await store.saveSettings({...defaults,enabled:true,emailEnabled:true,whatsappEnabled:true,welcomeEnabled:true,senderEmail:'communications@example.com',replyToEmail:'replies@example.com',phoneNumberId:'123456789',wifiName:'Guest only',wifiPassword:'fictional-guest-password',companyLinks:[]});
 const input=()=>visitInput({name:'Visitor Example',email:'visitor@example.com',phone:'919876543210',purpose:'Scheduled meeting',pocIds:people.slice(0,2).map(p=>p.id),other:'',requestKey:randomUUID(),whatsappConsent:true});
 async function created(i=input()){const r=await store.createVisit(i),visit=(await store.list({},1,true)).rows.find(v=>v.reference===r.reference);return{visit,detail:await store.detail(visit.id)};}
 return{pg,db,store,people,input,created,close:()=>pg.close()};
}

export async function verifiedInput(f,input=f.input()){
 const id=randomUUID();
 await f.db.query("INSERT INTO visitor_otp(id,phone,request_key,code_hash,expires_at,verified_at,delivery) VALUES($1,$2,$3,'fictional-unused-hash',now()+interval '5 minutes',now(),'sent')",[id,input.phone,input.requestKey]);
 return{...input,verificationProof:sign({purpose:'phone_verified',id,phone:input.phone,requestKey:input.requestKey,exp:Date.now()+1800000},env.SESSION_SECRET)};
}
export const otpRuntime={...env,OTP_ENABLED:'true',OTP_ROUTER_ISOLATED:'true',OTP_DELIVERY_URL:'https://automation.example/visitor-phone-otp',OTP_DELIVERY_SECRET:'fictional-dedicated-otp-secret-32-characters'};
