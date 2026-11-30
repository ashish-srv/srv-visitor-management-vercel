import React,{useEffect,useId,useState} from 'react';
import {ArrowRight,Eye,EyeOff,ShieldCheck} from 'lucide-react';
const unavailable={
 disabled:'Management password login is disabled in this deployment. Use Google sign-in or ask the application owner to enable password access.',
 too_short:'Management password login is unavailable because the configured password is shorter than 12 characters. Ask the application owner to update it.',
 not_configured:'Management password login has not been configured for this deployment. Ask the application owner to complete password setup.'
};
const authErrors={not_allowed:'Your Google account is not allowed. Ask a Super Admin to add or activate your account and check the allowed Workspace domain.',setup_required:'Finish Google configuration and run db/004-google-users.sql before using Google sign-in.',cancelled:'Google sign-in was cancelled.',failed:'Google sign-in could not be verified. Please try again.'};
export default function Login({api,Brand,onLogin}){
 const [password,setPassword]=useState(''),[showPassword,setShowPassword]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[auth,setAuth]=useState(null);
 const passwordId=useId(),headingId=useId();
 useEffect(()=>{
  let active=true;
  api('/auth/status').then(value=>{if(active)setAuth(value);}).catch(e=>{if(active)setError(e.message);});
  const code=new URLSearchParams(location.search).get('auth_error');
  if(code){setError(authErrors[code]||'Google sign-in failed.');window.history.replaceState(null,'','/manage');}
  return()=>{active=false;};
 },[api]);
 async function submit(e){
  e.preventDefault();if(busy||!auth?.passwordEnabled)return;setBusy(true);setError('');setShowPassword(false);
  try{const data=await api('/login',{password});setPassword('');onLogin(data);}
  catch(e){setError(e.message);}finally{setBusy(false);}
 }
 return <div className="action-page"><Brand/><section className="login-card"><div className="login-icon"><ShieldCheck/></div><span className="eyebrow">STAFF ACCESS</span><h1>Visitor Management</h1><p>Use an available sign-in option below.</p>
 {error&&<div className="notice error" role="alert">{error}</div>}
 {auth?.googleEnabled&&<a className="button google-login wide" href="/api/auth/google/start">Continue with Google <ArrowRight size={17}/></a>}
 {auth&&<section className="management-login" aria-labelledby={headingId}><h2 id={headingId}>Management password login</h2><p className="small-text muted">For the application owner and recovery access.</p>
 {auth.passwordEnabled?<form onSubmit={submit}>
 <div className="field password-field"><label htmlFor={passwordId}>Management password <b className="required">*</b></label><div className="password-input-wrap"><input id={passwordId} name="password" type={showPassword?'text':'password'} autoComplete="current-password" required maxLength={200} value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/><button type="button" className="password-toggle" aria-label={showPassword?'Hide password':'Show password'} aria-controls={passwordId} aria-pressed={showPassword} disabled={busy} onClick={()=>setShowPassword(value=>!value)}>{showPassword?<EyeOff size={18} aria-hidden="true"/>:<Eye size={18} aria-hidden="true"/>}</button></div></div>
 <button className="button primary wide" disabled={busy}>{busy?'Signing in…':'Sign in with management password'}<ArrowRight size={17}/></button>
 </form>:<div className="notice" role="status">{unavailable[auth.passwordStatus]||'Management password login is currently unavailable. Use Google sign-in or contact the application owner.'}</div>}
 </section>}
 {auth&&!auth.googleEnabled&&auth.passwordEnabled&&<p className="small-text muted">Google sign-in will appear once its configuration is complete.</p>}
 {!auth&&!error&&<p>Loading sign-in options…</p>}<a className="back-link" href="/">Back to visitor registration</a></section></div>;
}
