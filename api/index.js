import {waitUntil} from '@vercel/functions';
import {ensureUpgrade} from '../server/migration.js';
import { database } from '../server/database.js';
import { makeStore } from '../server/store.js';
import { createApi } from '../server/api.js';

function uploadTooLarge(res,path) {
  res.statusCode=413;
  res.setHeader('content-type','application/json; charset=utf-8');
  res.setHeader('cache-control','no-store');
  const error=path==='/api/public/photos'||path==='/api/admin/people/photo'?'The upload is too large. Please take or choose the photo again.':'The request is too large. Reduce the upload and try again.';
  res.end(JSON.stringify({error}));
}

let ready;
export default async function handler(req,res) {
  try {
    const url = new URL(req.url,'https://' + (req.headers.host || 'localhost'));
    if (url.searchParams.has('route')) url.pathname = '/api/' + url.searchParams.get('route');
    const headers = new Headers();
    for (const [key,value] of Object.entries(req.headers)) if (value !== undefined) headers.set(key,Array.isArray(value)?value.join(','):value);
    const chunks = []; let length=0;
    const bodyLimit=url.pathname.startsWith('/api/admin/hosts/import')?3000000:(url.pathname==='/api/admin/people/photo'||url.pathname==='/api/public/photos')?800000:100000;
    if (!['GET','HEAD'].includes(req.method)) {
      if(req.body !== undefined) chunks.push(Buffer.isBuffer(req.body)?req.body:Buffer.from(typeof req.body==='string'?req.body:JSON.stringify(req.body)));
      else for await (const chunk of req) { length += Buffer.byteLength(chunk); if (length>bodyLimit) {uploadTooLarge(res,url.pathname);return;} chunks.push(Buffer.from(chunk)); }
      if(Buffer.concat(chunks).length>bodyLimit){uploadTooLarge(res,url.pathname);return;}
    }
    const request = new Request(url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
    const db=database();ready ||= ensureUpgrade(db).catch(error=>{ready=null;throw error;});await ready;
    const response = await createApi(makeStore(db,process.env),process.env,{background:task=>waitUntil(task)})(request);
    res.statusCode=response.status;
    const cookies=response.headers.getSetCookie();if(cookies.length)res.setHeader('set-cookie',cookies);
    response.headers.forEach((value,key)=>{if(key!=='set-cookie')res.setHeader(key,value);});
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    res.statusCode=error.status || 500; res.setHeader('content-type','application/json'); res.setHeader('cache-control','no-store');
    res.end(JSON.stringify({error:error.status===503?error.message:'Application setup is incomplete.'}));
  }
}
