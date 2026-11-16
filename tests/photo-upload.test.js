import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {canvasSelfie,smallSelfie,MAX_SELFIE_DATA_LENGTH} from '../src/selfie.js';
import {readApiResponse} from '../src/api-response.js';
import handler from '../api/index.js';

function canvasDocument(encode) {
  const sizes=[],calls=[];
  const canvas={width:0,height:0,getContext:()=>({fillRect(){},drawImage(){sizes.push([canvas.width,canvas.height]);}}),toDataURL(type,quality){calls.push({type,quality});return encode(canvas,type,quality);}};
  return {document:{createElement:()=>canvas},sizes,calls};
}
function photo(type,length){return `data:image/${type};base64,`+'A'.repeat(length);}

test('high-detail phone photos reduce quality and stay below the upload body limit without requesting WebP',()=>{
  const mock=canvasDocument((canvas,type,quality)=>photo('jpeg',quality>.54?850000:200000));
  const previous=globalThis.document;globalThis.document=mock.document;
  try {
    const result=canvasSelfie({videoWidth:4032,videoHeight:3024});
    assert(result.length<=MAX_SELFIE_DATA_LENGTH);
    assert(mock.calls.every(c=>c.type==='image/jpeg'));
    assert.deepEqual(mock.calls.map(c=>c.quality),[.82,.68,.54]);
    assert.deepEqual(mock.sizes,[[640,480]]);
    assert(Buffer.byteLength(JSON.stringify({token:'a'.repeat(1000),memberId:crypto.randomUUID(),name:'Visitor',photoData:result}))<750000);
  } finally {globalThis.document=previous;}
});

test('browsers that fall back to PNG shrink dimensions until the actual encoded photo fits',()=>{
  const mock=canvasDocument(canvas=>photo('png',canvas.width*canvas.height*4));
  const previous=globalThis.document;globalThis.document=mock.document;
  try {
    const result=canvasSelfie({width:640,height:640});
    assert(result.length<=MAX_SELFIE_DATA_LENGTH);
    assert(mock.sizes.length>1);
    assert(mock.sizes.at(-1)[0]<640);
    assert.equal(mock.calls.length,mock.sizes.length,'PNG ignores quality, so repeated quality attempts are skipped');
    assert.throws(()=>canvasSelfie({videoWidth:0,videoHeight:0}),/camera is not ready/);
  } finally {globalThis.document=previous;}
});

test('phone file selection falls back to HTML image decoding when createImageBitmap is unavailable or fails',async()=>{
  for(const bitmap of [undefined,async()=>{throw new Error('Unsupported decoder');}]) {
    const previous={document:globalThis.document,bitmap:globalThis.createImageBitmap,create:URL.createObjectURL,revoke:URL.revokeObjectURL};
    const mock=canvasDocument(()=>photo('jpeg',1000));let revoked=false;
    globalThis.document={createElement:tag=>tag==='canvas'?mock.document.createElement():{naturalWidth:4000,naturalHeight:3000,set src(value){queueMicrotask(()=>this.onload());}}};
    globalThis.createImageBitmap=bitmap;URL.createObjectURL=()=>'blob:local-photo';URL.revokeObjectURL=()=>{revoked=true;};
    try {assert((await smallSelfie({size:9000000,type:'image/jpeg'})).startsWith('data:image/jpeg;'));assert(revoked);assert.deepEqual(mock.sizes,[[640,480]]);}
    finally {globalThis.document=previous.document;globalThis.createImageBitmap=previous.bitmap;URL.createObjectURL=previous.create;URL.revokeObjectURL=previous.revoke;}
  }
});

test('hosting responses show upload-size or timeout errors instead of an unexpected response',async()=>{
  await assert.rejects(readApiResponse(new Response('Request too large',{status:413})),error=>error.status===413&&/upload is too large/.test(error.message));
  await assert.rejects(readApiResponse(new Response('<html>Timed out</html>',{status:504})),/timed out/);
  await assert.rejects(readApiResponse(new Response('<html>Crash</html>',{status:500})),/HTTP 500/);
  await assert.rejects(readApiResponse(new Response('<html>Not JSON</html>')),/HTTP 200/);
  await assert.rejects(readApiResponse(Response.json({error:'Reconnect Google storage.'},{status:503})),/Reconnect Google storage/);
  assert.deepEqual(await readApiResponse(Response.json({reference:'VIS-EXAMPLE'})),{reference:'VIS-EXAMPLE'});
});

test('oversized buffered and streamed photo requests return readable JSON before any database or Drive operation',async()=>{
  const json=JSON.stringify({token:'invalid-test-token',photoData:'A'.repeat(810000)});
  for(const buffered of [true,false]) {
    const req=buffered?{body:JSON.parse(json)}:Readable.from([Buffer.from(json.slice(0,400000)),Buffer.from(json.slice(400000))]);
    Object.assign(req,{url:'/api/index.js?route=public/photos',method:'POST',headers:{host:'reception.example','content-type':'application/json'}});
    const res={headers:{},setHeader(name,value){this.headers[name]=value;},end(body){this.body=body;}};
    await handler(req,res);
    assert.equal(res.statusCode,413);assert.match(res.headers['content-type'],/application\/json/);assert.equal(res.headers['cache-control'],'no-store');
    assert.match(JSON.parse(res.body).error,/upload is too large/);
  }
});
