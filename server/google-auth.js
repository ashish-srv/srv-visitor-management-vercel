import {randomBytes} from 'node:crypto';
import {OAuth2Client} from 'google-auth-library';
import {fail} from './domain.js';
import {sign,verify,same} from './security.js';
export function passwordLoginStatus(env){
 if(env.DISABLE_PASSWORD_LOGIN==='true')return 'disabled';
 if(env.ADMIN_PASSWORD_HASH||env.ADMIN_PASSWORD?.length>=12)return 'available';
 return env.ADMIN_PASSWORD?'too_short':'not_configured';
}
export const passwordEnabled=env=>passwordLoginStatus(env)==='available';
export function googleSettings(env){
 const domains=String(env.GOOGLE_ALLOWED_DOMAINS||'').split(',').map(s=>s.trim().toLowerCase().replace(/^@/,'')).filter(Boolean);
 const clientId=env.GOOGLE_CLIENT_ID?.trim(),clientSecret=env.GOOGLE_CLIENT_SECRET?.trim();
 return {configured:!!(clientId&&clientSecret&&domains.length),clientId,clientSecret,domains,redirectUri:env.APP_URL.replace(/\/$/,'')+'/api/auth/google/callback'};
}
const stateCookie=(value,maxAge)=>`srv_google_state=${value}; Path=/api/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
export const expiredGoogleCookie=()=>stateCookie('',0);
const getClient=(s,factory)=>factory?factory(s):new OAuth2Client(s.clientId,s.clientSecret,s.redirectUri);
export async function googleStart(env,factory){
 const s=googleSettings(env);if(!s.configured)fail(503,'Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_ALLOWED_DOMAINS in Vercel Production, then redeploy.');
 const client=getClient(s,factory),pkce=await client.generateCodeVerifierAsync(),state=randomBytes(24).toString('hex'),nonce=randomBytes(24).toString('hex');
 const cookie=stateCookie(sign({purpose:'google_state',exp:Date.now()+600000,state,nonce,codeVerifier:pkce.codeVerifier},env.SESSION_SECRET),600);
 const url=client.generateAuthUrl({access_type:'online',scope:['openid','email','profile'],prompt:'select_account',state,nonce,code_challenge:pkce.codeChallenge,code_challenge_method:'S256',...(s.domains.length===1?{hd:s.domains[0]}:{})});
 return {url,cookie};
}
export async function googleCallback(request,env,store,factory){
 const s=googleSettings(env);if(!s.configured)fail(503,'Google sign-in is not configured.');
 const url=new URL(request.url),state=url.searchParams.get('state'),code=url.searchParams.get('code');
 const cookie=(request.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('srv_google_state='));
 const claim=verify(cookie?.slice('srv_google_state='.length),env.SESSION_SECRET,'google_state');
 if(!code||code.length>4096||!same(state,claim.state))fail(401,'Google sign-in expired or its state is invalid. Try again.');
 const client=getClient(s,factory),{tokens}=await client.getToken({code,codeVerifier:claim.codeVerifier,redirect_uri:s.redirectUri});
 if(!tokens.id_token)fail(401,'Google did not return a verified identity.');
 const ticket=await client.verifyIdToken({idToken:tokens.id_token,audience:s.clientId}),p=ticket.getPayload()||{};
 if(!p.sub||p.email_verified!==true||typeof p.email!=='string'||!same(p.nonce,claim.nonce))fail(401,'Google identity could not be verified.');
 if(!s.domains.includes(String(p.hd||'').toLowerCase()))fail(403,'This Google Workspace domain is not allowed.');
 const user=await store.authorizeGoogle({email:p.email.toLowerCase(),sub:p.sub});
 await store.recordSignIn?.(user);
 return {user,sub:p.sub,hostedDomain:String(p.hd).toLowerCase()};
}
