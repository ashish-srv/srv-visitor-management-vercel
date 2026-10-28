import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
let failed=false;
for(const folder of ['server','api','scripts','scripts/lib','tests'])for(const file of readdirSync(folder)){
 if(!/\.(m?js)$/.test(file))continue;
 const result=spawnSync(process.execPath,['--check',path.join(folder,file)],{encoding:'utf8'});
 if(result.status){process.stderr.write(result.stderr);failed=true;}
}
for(const file of ['package.json','vercel.json'])JSON.parse(readFileSync(file,'utf8'));
if(failed)process.exit(1);
console.log('Server/scripts syntax and deployment configuration verified.');
