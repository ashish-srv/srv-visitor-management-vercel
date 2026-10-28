import { passwordHash } from '../server/security.js';
const chunks=[];
process.stderr.write('Paste a strong management password into stdin, then end input. The password is never saved by this script.\n');
for await(const chunk of process.stdin)chunks.push(chunk);
const password=Buffer.concat(chunks).toString().trim();
if(password.length<12){process.stderr.write('Use at least 12 characters.\n');process.exit(1);}
process.stdout.write(passwordHash(password)+'\n');
