import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import {fixture,env} from './helpers.js';
import {hostWorkbook,parseHostFile} from '../server/host-import.js';
import {prepareHeadshot,uploadHeadshot,removeHeadshot} from '../server/host-photos.js';
import {photoUrl} from '../server/domain.js';
import {createApi} from '../server/api.js';

test('host Excel export round-trips designation, optional department, IDs and international phone text',async()=>{
 const f=await fixture();try{const bytes=await hostWorkbook(await f.store.people()),rows=await parseHostFile({name:'hosts.xlsx',base64:Buffer.from(bytes).toString('base64')});assert.equal(rows.length,2);assert.equal(rows.find(r=>r.name==='Priya Shah').designation,'Operations Head');assert.equal(rows.find(r=>r.name==='Amit Mehta').department,'');assert(rows[0].phone.startsWith('+'));const preview=await f.store.previewHostImport(rows);assert.equal(preview.errors.length,0);assert.equal(preview.updates,2);assert.equal(preview.creates,0);}finally{await f.close();}
});
test('CSV reads quoted names and empty optional cells; invalid headers and formulas are rejected',async()=>{
 const csv='Host ID,Name,Designation,Department,Email,WhatsApp,Active,Photo URL\r\n,"Shah, Priya",Director,,,919876543210,Yes,\r\n';const rows=await parseHostFile({name:'hosts.csv',base64:Buffer.from(csv).toString('base64')});assert.equal(rows[0].name,'Shah, Priya');assert.equal(rows[0].department,'');await assert.rejects(parseHostFile({name:'bad.csv',base64:Buffer.from('Wrong,Header\nExample,Name').toString('base64')}),/column headings/);const book=new ExcelJS.Workbook(),s=book.addWorksheet('Hosts');s.addRow(['Host ID','Name','Designation','Department','Email','WhatsApp','Active','Photo URL']);s.addRow(['',{formula:'1+1'},'','','','','Yes','']);await assert.rejects(parseHostFile({name:'formulas.xlsx',base64:Buffer.from(await book.xlsx.writeBuffer()).toString('base64')}),/plain values/);
});
test('bulk preview reports bad rows and confirmation rejects changed previews or stale directory updates',async()=>{
 const f=await fixture();try{let p=await f.store.previewHostImport([{name:'Good',active:true},{name:'Bad',email:'not-an-email',active:true}]);assert.equal(p.errors.length,1);assert.equal(p.errors[0].row,3);p=await f.store.previewHostImport([{name:'New Host',designation:'Manager',department:'',email:'',phone:'',active:true}]);assert.equal((await f.store.importHosts(p.rows,p)).created,1);assert((await f.store.people()).some(h=>h.name==='New Host'&&h.designation==='Manager'));await assert.rejects(f.store.importHosts(p.rows.map(r=>({...r,is_fixed:true,email:'forged@example.com'})),p),/changed/);const update=await f.store.previewHostImport([{...f.people[0],name:'Updated Priya'}]);await f.store.savePerson({...f.people[0],department:'Changed in another window'});await assert.rejects(f.store.importHosts(update.rows,update),/changed/);}finally{await f.close();}
});
test('bulk updates preserve existing fixed membership and cannot create new fixed-recipient rights',async()=>{
 const f=await fixture();try{const p=await f.store.previewHostImport([{...f.people[2],designation:'Administrator'},{name:'New imported',is_fixed:true,active:true}]);assert.equal(p.errors.length,0);assert(p.rows[0].is_fixed);assert(!p.rows[1].is_fixed);await f.store.importHosts(p.rows,p);const people=await f.store.people();assert(people.find(h=>h.id===f.people[2].id).is_fixed);assert(!people.find(h=>h.name==='New imported').is_fixed);}finally{await f.close();}
});
test('bulk import rolls back every row if it would disable the last reachable fixed recipient',async()=>{
 const f=await fixture();try{const p=await f.store.previewHostImport([{...f.people[2],active:false},{name:'Must not be partially saved',active:true}]);await assert.rejects(f.store.importHosts(p.rows,p),/fixed recipient/);assert(!(await f.store.people()).some(h=>h.name==='Must not be partially saved'));assert((await f.store.people()).find(h=>h.id===f.people[2].id).active);}finally{await f.close();}
});
test('photo URLs accept only public Blob images, rejecting executable and private locations',()=>{
 assert.equal(photoUrl('https://example.public.blob.vercel-storage.com/hosts/photo.webp'),'https://example.public.blob.vercel-storage.com/hosts/photo.webp');for(const value of ['javascript:alert(1)','https://example.com/photo.jpg','https://a.private.blob.vercel-storage.com/photo.png','https://a.public.blob.vercel-storage.com/photo.svg'])assert.throws(()=>photoUrl(value));
});
test('headshots are resized and re-encoded with server-side Blob credentials; tests send nothing to real services',async()=>{
 const png=await sharp({create:{width:600,height:400,channels:3,background:'#aabbcc'}}).png().toBuffer(),bytes=await prepareHeadshot(png.toString('base64')),meta=await sharp(bytes).metadata();assert.equal(meta.width,256);assert.equal(meta.height,256);assert.equal(meta.format,'webp');assert(!meta.exif);await assert.rejects(prepareHeadshot(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')),/photo|image/);let called=false;const url=await uploadHeadshot(png.toString('base64'),{...env,BLOB_READ_WRITE_TOKEN:'fictional-test-token'},async(path,body,options)=>{called=true;assert(path.startsWith('hosts/'));assert(body.length<500000);assert.equal(options.access,'public');assert.equal(options.contentType,'image/webp');return{url:'https://test.public.blob.vercel-storage.com/photo.webp'};});assert(called);assert(url.endsWith('.webp'));await assert.rejects(uploadHeadshot(png.toString('base64'),env),/Connect a public/);
});

test('host profiles expose designation and photo to guests while keeping contacts private and preserving visit labels',async()=>{
 const f=await fixture();try{
 const photo='https://test.public.blob.vercel-storage.com/hosts/priya.webp';await f.store.savePhoto(f.people[0].id,photo);
 const app=createApi(f.store,env),config=await(await app(new Request(env.APP_URL+'/api/public/config'))).json(),host=config.pocs.find(p=>p.id===f.people[0].id);
 assert.equal(host.designation,'Operations Head');assert.equal(host.photo_url,photo);assert(!('email' in host));assert(!('phone' in host));
 const {visit}=await f.created({...f.input(),pocIds:[host.id]});await f.store.savePerson({...f.people[0],designation:'New title'});
 const detail=await f.store.detail(visit.id);assert.deepEqual(detail.visit.requested_names,['Priya Shah (Operations Head)']);
 }finally{await f.close();}
});

test('photo uploads and cleanup use connected-store authentication without a static token or manually copied OIDC token',async()=>{
 const png=await sharp({create:{width:50,height:50,channels:3,background:'#ffffff'}}).png().toBuffer(),data=png.toString('base64'),url='https://test.public.blob.vercel-storage.com/hosts/test.webp';
 let uploads=0,deletes=0;
 const connected={...env,BLOB_STORE_ID:'store_connected',VERCEL_OIDC_TOKEN:'fictional-managed-token',BLOB_READ_WRITE_TOKEN:'obsolete-static-token'};
 const put=async(path,bytes,options)=>{uploads++;assert.equal(options.storeId,'store_connected');assert(!('token' in options));assert(!('oidcToken' in options));assert.equal(options.access,'public');return{url};};
 assert.equal(await uploadHeadshot(data,connected,put),url);
 // Vercel can supply the rotating token through request context rather than env.
 assert.equal(await uploadHeadshot(data,{...env,BLOB_STORE_ID:'store_connected'},put),url);
 await removeHeadshot(url,connected,async(target,options)=>{deletes++;assert.equal(target,url);assert.deepEqual(options,{storeId:'store_connected'});});
 await removeHeadshot(url,{...env,BLOB_READ_WRITE_TOKEN:'legacy-test-token'},async(target,options)=>{deletes++;assert.deepEqual(options,{token:'legacy-test-token'});});
 assert.equal(uploads,2);assert.equal(deletes,2);
 await assert.rejects(uploadHeadshot(data,{...env,BLOB_WEBHOOK_PUBLIC_KEY:'public-key-only'},put),/BLOB_STORE_ID or BLOB_READ_WRITE_TOKEN is missing/);
 await assert.rejects(uploadHeadshot(data,connected,async()=>{throw new Error('Vercel Blob: No blob credentials found.');}),/no usable credentials/);
 await assert.doesNotReject(removeHeadshot(url,connected,async()=>{throw new Error('Different store');}));
});
