export function setupStatus(env){
 const registrationIssues=[];
 try{const url=new URL(env.APP_URL);if(url.protocol!=='https:'||url.pathname!=='/'||url.search||url.hash||url.username||url.password)throw new Error();}
 catch{registrationIssues.push({variable:'APP_URL',message:'Set APP_URL in Vercel Production to the HTTPS application origin, without /manage or another path, then redeploy.'});}
 if(!env.SESSION_SECRET||env.SESSION_SECRET.length<32)registrationIssues.push({variable:'SESSION_SECRET',message:'Set SESSION_SECRET in Vercel Production to a random secret of at least 32 characters, then redeploy.'});
 if(!env.N8N_WEBHOOK_SECRET||env.N8N_WEBHOOK_SECRET.length<32)registrationIssues.push({variable:'N8N_WEBHOOK_SECRET',message:'Before opening registration, set N8N_WEBHOOK_SECRET in Vercel Production to a random secret of at least 32 characters, use the same secret in the reception n8n Header Auth credential, and redeploy. Keep registration closed to save other settings while completing setup.'});
 let dispatchReady=false;
 try{const url=new URL(env.N8N_DISPATCH_URL);dispatchReady=url.protocol==='https:'&&!url.username&&!url.password;}catch{}
 return {registrationIssues,dispatchReady};
}
