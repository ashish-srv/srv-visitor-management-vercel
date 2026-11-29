import {readFile,writeFile,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {transformWithOxc} from 'vite';
// Compile JSX dependencies too, so component tests exercise the same component tree as Vite.
export async function jsxModule(name){
 const prepared=new Map(),temporary=[];
 async function compile(url){
  if(prepared.has(url.href))return prepared.get(url.href);
  const temp=new URL('./.compiled-'+randomUUID()+'.mjs',import.meta.url);
  prepared.set(url.href,temp);temporary.push(temp);
  const source=await readFile(url,'utf8'),result=await transformWithOxc(source,url.pathname,{jsx:{runtime:'automatic'}});
  const imports=[...result.code.matchAll(/from\s*(['"])(\.\.?\/[^'"]+)\1/g)];
  let code=result.code;
  for(const match of imports){
   const target=new URL(match[2],url),compiled=target.pathname.endsWith('.jsx')?await compile(target):target;
   code=code.replace(match[0],'from '+match[1]+compiled.href+match[1]);
  }
  await writeFile(temp,code);return temp;
 }
 try{return await import((await compile(new URL('../src/'+name,import.meta.url))).href);}
 finally{await Promise.all(temporary.map(url=>unlink(url).catch(()=>{})));}
}
