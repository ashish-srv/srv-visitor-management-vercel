import {readFile,writeFile,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {transformWithOxc} from 'vite';
export async function jsxModule(name){
 const url=new URL('../src/'+name,import.meta.url),source=await readFile(url,'utf8'),result=await transformWithOxc(source,url.pathname,{jsx:{runtime:'automatic'}});
 const code=result.code.replace(/from\s*(['"])(\.\.?\/[^'"]+)\1/g,(_,quote,path)=>'from '+quote+new URL(path,url).href+quote),temp=new URL('./.compiled-'+randomUUID()+'.mjs',import.meta.url);
 await writeFile(temp,code);try{return await import(temp.href);}finally{await unlink(temp);}
}
