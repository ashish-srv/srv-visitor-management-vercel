import { randomUUID } from 'node:crypto';
import { fail } from './domain.js';

export async function prepareHeadshot(value){
 if(typeof value!=='string'||value.length>750000)fail(400,'Choose a photo smaller than 500 KB after resizing.');
 const base64=value.replace(/^data:image\/(?:webp|png|jpeg);base64,/,'');
 if(!/^[A-Za-z0-9+/=]+$/.test(base64))fail(400,'Invalid photo data.');
 const input=Buffer.from(base64,'base64');if(input.length>500000)fail(400,'The resized photo must be under 500 KB.');
 try{
  const sharp=(await import('sharp')).default;
  const image=sharp(input,{limitInputPixels:16000000,animated:false});const meta=await image.metadata();
  if(!['jpeg','png','webp'].includes(meta.format)||(meta.pages||1)>1)fail(400,'Use a still JPG, PNG or WebP photo.');
  return await image.rotate().resize(256,256,{fit:'cover'}).webp({quality:80}).toBuffer();
 }catch(error){if(error.status)throw error;fail(400,'Could not process the photo. Use a still JPG, PNG or WebP image.');}
}
function blobAuth(env){
 const storeId=env.BLOB_STORE_ID?.trim();
 // Let the SDK read Vercel's rotating request-context token on every operation.
 if(storeId)return {storeId};
 const token=env.BLOB_READ_WRITE_TOKEN?.trim();
 if(token)return {token};
 fail(503,'Connect a public Vercel Blob store to this project for Production, then redeploy. BLOB_STORE_ID or BLOB_READ_WRITE_TOKEN is missing.');
}
function blobError(error){
 if(error?.message?.includes('No blob credentials found'))fail(503,'The photo store has no usable credentials. Connect it to this project for Production, then redeploy. Let Vercel supply its automatic authentication.');
 throw error;
}
export async function uploadHeadshot(data,env,putOverride){
 const auth=blobAuth(env);
 const bytes=await prepareHeadshot(data),put=putOverride||(await import('@vercel/blob')).put;
 try{
  const result=await put('hosts/'+randomUUID()+'.webp',bytes,{access:'public',contentType:'image/webp',addRandomSuffix:true,...auth});
  return result.url;
 }catch(error){blobError(error);}
}
export async function removeHeadshot(url,env,delOverride){
 if(!url)return;
 try{const auth=blobAuth(env),del=delOverride||(await import('@vercel/blob')).del;await del(url,auth);}catch{/* Other stores and already-removed files are not deleted by these credentials. */}
}
