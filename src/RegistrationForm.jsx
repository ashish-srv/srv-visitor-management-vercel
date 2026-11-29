import {hasPermission} from './permissions.js';
import {dayIST} from './visit-flow.js';
import React,{useEffect,useRef,useState} from 'react';
import {Camera,Check,Plus,Trash2,ArrowRight,ShieldCheck,X} from 'lucide-react';
import MultiSelect from './MultiSelect.js';
import {canvasSelfie,smallSelfie,prepareSelfieUpload} from './selfie.js';
export {smallSelfie} from './selfie.js';
const blank=()=>({profileId:'',visitorCategory:'regular',scheduledAt:new Date(Date.now()+330*60000).toISOString().slice(0,16),useSavedPhoto:true,requestKey:crypto.randomUUID(),name:'',email:'',country:'91',dial:'',mobile:'',company:'',designation:'',office:'Pune',registrationType:'individual',members:[],pocIds:[],other:'',purpose:'',privacyConsent:false,whatsappConsent:false,unverifiedReason:'',website:''});
const phoneOf=f=>f.mobile.trim()?'+'+(f.country==='other'?f.dial:f.country)+f.mobile.replace(/[\s()-]/g,''):'';
const label=p=>p.name+(p.designation?' ('+p.designation+')':'');
function Field({label,children,required=false,...props}){return <label className="field"><span>{label}{required&&<b className="required"> *</b>}</span>{children||<input required={required} {...props}/>}</label>;}
function Notice({children,error}){return children?<div className={'notice '+(error?'error':'')} role={error?'alert':'status'}>{children}</div>:null;}
function Selfie({name,value,onChange,disabled,onPreparing}){
 const input=useRef(null),video=useRef(null),stream=useRef(null),[camera,setCamera]=useState(false),[error,setError]=useState('');
 function stop(){stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;setCamera(false);}
 useEffect(()=>()=>stream.current?.getTracks().forEach(t=>t.stop()),[]);
 useEffect(()=>{if(camera&&video.current){video.current.srcObject=stream.current;video.current.play().catch(()=>{});}},[camera]);
 async function open(){setError('');try{stream.current=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640},height:{ideal:640}},audio:false});setCamera(true);}catch{setError('Camera access is unavailable. Use Take / choose photo instead.');}}
 function capture(){setError('');try{onChange(canvasSelfie(video.current));stop();}catch(e){setError(e.message);}}
 async function choose(e){const file=e.target.files?.[0];e.target.value='';if(!file)return;onPreparing(true);try{setError('');onChange(await smallSelfie(file));}catch(e){setError(e.message);}finally{onPreparing(false);}}
 return <div className="selfie-field"><div className="selfie-preview">{value?<img src={value} alt={'Selfie of '+(name||'visitor')}/>:<Camera size={28}/>}</div><div><strong>{value?'Selfie captured':'Visitor selfie'}</strong><p>Photos are compressed and stored privately.</p><div className="inline-actions"><button className="button small" type="button" disabled={disabled||!name.trim()} onClick={open}><Camera size={14}/> Open camera</button><button className="button small" type="button" disabled={disabled||!name.trim()} onClick={()=>input.current.click()}>Take / choose photo</button>{value&&<button type="button" className="button small quiet" disabled={disabled} onClick={()=>onChange('')}>Remove</button>}</div><input ref={input} type="file" accept="image/jpeg,image/png,image/webp" capture="user" hidden onChange={choose}/><Notice error>{error}</Notice></div>{camera&&<div className="camera-dialog" role="dialog" aria-modal="true" aria-label="Capture visitor selfie"><video ref={video} autoPlay playsInline muted/><div className="inline-actions"><button className="button primary" type="button" onClick={capture}>Capture photo</button><button className="button" type="button" onClick={stop}><X size={16}/> Cancel</button></div></div>}</div>;
}
export default function RegistrationPanel({api,assisted=false,staffUser=null,initialProfile=null,onRegistered}){
 const [noContact,setNoContact]=useState(false),[savedPhoto,setSavedPhoto]=useState(false);
 useEffect(()=>{if(assisted&&staffUser?.offices?.length)setForm(f=>({...f,office:staffUser.offices[0]}));},[staffUser?.id]);
 useEffect(()=>{if(!initialProfile)return;const digits=(initialProfile.phone||'').replace(/^\+/,'');const country=['971','91','44','61','65','1'].find(c=>digits.startsWith(c))||'91';setForm(f=>({...f,profileId:initialProfile.id,name:initialProfile.name,email:initialProfile.email,company:initialProfile.company,designation:initialProfile.designation,visitorCategory:initialProfile.category,country,mobile:digits.slice(country.length)}));setSavedPhoto(!!(initialProfile.hasSavedPhoto||initialProfile.hasPhoto));setNoContact(!digits);},[initialProfile?.id]);
 const [config,setConfig]=useState(null),[form,setForm]=useState(blank),[error,setError]=useState(''),[busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[done,setDone]=useState(null),[photos,setPhotos]=useState({}),[uploaded,setUploaded]=useState({}),[preparingPhotos,setPreparingPhotos]=useState({});
 const submitting = useRef(false);
 const formElement = useRef(null);
 const [retryVisit, setRetryVisit] = useState(null);
 const [submissionFailed, setSubmissionFailed] = useState(false);
 const [challenge,setChallenge]=useState(null),[code,setCode]=useState(''),[proof,setProof]=useState(''),[otpBusy,setOtpBusy]=useState(false),[verificationConsent,setVerificationConsent]=useState(false),[verifiedPhone,setVerifiedPhone]=useState(''),[resendAt,setResendAt]=useState(0),[clock,setClock]=useState(Date.now());
 useEffect(()=>{api('/public/config').then(setConfig).catch(e=>setError(e.message));},[api]);
 useEffect(()=>{if(!resendAt)return;const t=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(t);},[resendAt]);
 const set=(key,value)=>{if(['mobile','country','dial'].includes(key)){setSavedPhoto(false);setProof('');setVerifiedPhone('');}setForm(f=>{const next={...f,[key]:value};if(key==='office')next.pocIds=[];if(['mobile','country','dial'].includes(key)&&!initialProfile)next.profileId='';return next;});};
 const number=initialProfile?initialProfile.phone:phoneOf(form),verified=!!proof&&verifiedPhone===number;
 useEffect(()=>{setProof('');setChallenge(null);setVerifiedPhone('');setCode('');},[number]);
 const all=[{id:form.requestKey,name:form.name},...form.members];
 const setPhoto=(id,value)=>{setPhotos(p=>({...p,[id]:value}));setUploaded(p=>({...p,[id]:null}));};
 function rename(id,name){if(id===form.requestKey)set('name',name);else set('members',form.members.map(m=>m.id===id?{...m,name}:m));setPhoto(id,'');}
 async function sendOtp(){setOtpBusy(true);setError('');try{const r=await api('/public/phone/send',{phone:number,requestKey:form.requestKey,consent:verificationConsent});setChallenge(r);setCode('');setResendAt(Date.now()+r.resendAfter*1000);}catch(e){setError(e.message);}finally{setOtpBusy(false);}}
 async function verifyOtp(){setOtpBusy(true);setError('');try{const r=await api('/public/phone/verify',{phone:number,requestKey:form.requestKey,challengeId:challenge.challengeId,code});setProof(r.proof);setVerifiedPhone(number);if(r.profile){setForm(f=>({...f,...r.profile}));setSavedPhoto(!!r.profile.hasPhoto);}}catch(e){setError(e.message);}finally{setOtpBusy(false);}}
 async function submit(event) {
  event?.preventDefault();
  if (submitting.current || Object.values(preparingPhotos).some(Boolean)) return;
  if (!retryVisit && !formElement.current?.reportValidity()) return;
  submitting.current = true;
  setBusy(true);
  setError('');
  setSubmissionFailed(false);
  let stage = '';
  try {
   let payload = retryVisit;
   if (!payload) {
    if (!form.pocIds.length && !form.other.trim()) throw new Error('Select at least one host or enter an unlisted name.');
    if (config.selfiesRequired && all.some(member => !photos[member.id] && !(member.id===form.requestKey&&savedPhoto))) throw new Error('Capture a selfie for every visitor.');
    const saved = {...uploaded};
    const pending = all.filter(member => photos[member.id] && (!saved[member.id] || saved[member.id].name !== member.name));
    for (let i = 0; i < pending.length; i++) {
     const member = pending[i];
     stage = `Saving photo ${i + 1} of ${pending.length}`;
     setProgress(stage + '…');
     const photoData = await prepareSelfieUpload(photos[member.id]);
     if (photoData !== photos[member.id]) setPhotos(previous => ({...previous, [member.id]:photoData}));
     const photo = await api('/public/photos', {
      requestKey:form.requestKey, phone:number, privacyConsent:form.privacyConsent, assisted, office:form.office,
      memberId:member.id, name:member.name, photoData
     });
     saved[member.id] = photo;
     setUploaded({...saved});
    }
    payload = {...form, phone:number, verificationProof:verified ? proof : '', photoIds:all.map(member => saved[member.id]?.id).filter(Boolean)};
   }
   stage = 'Registering your visit';
   setProgress(stage + '…');
   // Keep exactly this payload until an uncertain response has been resolved.
   setRetryVisit(payload);
   try {
    const result = await api(assisted ? '/admin/register' : '/public/visits', payload);
    setRetryVisit(null);
    setDone(result);
    onRegistered?.(result);
   } catch (error) {
    if (error.status >= 400 && error.status < 500 && error.status !== 408) setRetryVisit(null);
    throw error;
   }
  } catch (error) {
   setError((stage ? stage + ': ' : '') + error.message);
   setSubmissionFailed(true);
  } finally {
   submitting.current = false;
   setBusy(false);
   setProgress('');
  }
 }
 function reset(){setNoContact(false);setSavedPhoto(false);setRetryVisit(null);setSubmissionFailed(false);setPreparingPhotos({});setForm({...blank(),office:staffUser?.offices?.[0]||'Pune'});setPhotos({});setUploaded({});setDone(null);setProof('');setChallenge(null);setCode('');setError('');setVerificationConsent(false);setResendAt(0);}
 const options=(config?.pocs||[]).filter(p=>!p.offices?.length||p.offices.includes(form.office)).map(p=>({value:p.id,label:label(p),searchText:p.department||'',person:p}));
 return <div className={'registration-panel '+(assisted?'assisted-registration':'')}>{done?<div className="success-screen"><div className="success-icon"><Check size={36}/></div><span className="eyebrow">{done.flow_version===2?'REGISTRATION COMPLETE':'CHECK-IN COMPLETE'}</span><h2>Welcome, {form.name.split(' ')[0]}.</h2><p>Your {form.registrationType==='group'?'group visit':'visit'} to our {form.office} office is registered. {done.flow_version===2?'Physical entry will be verified at reception.':'We’ve queued the host approval requests.'}</p><div className="reference"><small>YOUR VISIT REFERENCE</small><strong>{done.reference}</strong><span>{all.length} visitor{all.length>1?'s':''} · {verified?'Lead phone verified':'Phone unverified'}</span></div><p>{done.flow_version===2?'We’ll send the booking decision separately. After booking approval, bring your entry pass to reception; your host will confirm availability when you arrive.':'We’ll send the host’s response separately. Thank you for visiting SRV Media.'}</p><button className="button primary wide" onClick={reset}>Register another visit <ArrowRight size={17}/></button></div>:<><div className="card-heading"><div><span className="eyebrow">LET’S GET YOU CHECKED IN</span><h2>{assisted?'Reception registration':'Visitor registration'}</h2></div></div><Notice error>{error}</Notice>{submissionFailed&&<div className="notice" role="status"><p>{retryVisit?'The registration result could not be confirmed. Retry with the saved details to recover the same visit reference.':'Your details and captured photos are still here. Retry when the connection is available.'}</p><button type="button" className="button primary" disabled={busy} onClick={()=>submit()}>{retryVisit?'Retry registration':'Retry submission'}</button></div>}{config&&!config.enabled&&<Notice error>Registration is closed. Please contact your host.</Notice>}<form ref={formElement} onSubmit={submit}><fieldset disabled={busy||!!retryVisit||!config?.enabled} className="registration-fields"><div className="form-grid"><Field label="Office visiting" required><select value={form.office} onChange={e=>set('office',e.target.value)}>{(assisted&&staffUser?.role==='staff'?staffUser.offices:config?.offices||['Pune','Kolkata','Delhi']).map(v=><option key={v}>{v}</option>)}</select></Field><Field label="Registration type" required><select value={form.registrationType} onChange={e=>{set('registrationType',e.target.value);if(e.target.value==='individual')set('members',[]);else if(!form.members.length)set('members',[{id:crypto.randomUUID(),name:''}]);}}><option value="individual">Individual</option><option value="group">Group</option></select></Field></div>
 {config?.visitFlowEnabled&&<><div className="form-grid"><Field label="Scheduled arrival · IST" required><input type="datetime-local" required min={dayIST(new Date())+'T00:00'} value={form.scheduledAt} onChange={e=>set('scheduledAt',e.target.value)}/></Field>{assisted&&<Field label="Visitor category"><select value={form.visitorCategory} onChange={e=>set('visitorCategory',e.target.value)}><option value="regular">Regular guest</option><option value="service">Service / worker</option>{(hasPermission(staffUser,'manage_vips')||initialProfile?.category==='vip')&&<option value="vip">VIP guest</option>}</select></Field>}</div>{assisted&&<label className="check-label"><input type="checkbox" disabled={!!initialProfile} checked={noContact} onChange={e=>{setNoContact(e.target.checked);if(e.target.checked){set('mobile','');setProof('');setVerifiedPhone('');}}}/> Visitor has no mobile number — desk-assisted registration</label>}</>}
 {initialProfile&&<p className="notice">Saved mobile: {initialProfile.phone||'Not recorded — desk-assisted visitor'}</p>}<div className="phone-grid" hidden={!!initialProfile}><Field label="Country code" required><div className="country-code-select india-default">{form.country==='91'&&<svg className="country-flag" viewBox="0 0 30 20" role="img" aria-label="India flag"><rect width="30" height="20" fill="#fff"/><rect width="30" height="6.667" fill="#ff9933"/><rect y="13.333" width="30" height="6.667" fill="#138808"/><circle cx="15" cy="10" r="2.6" fill="none" stroke="#000080" strokeWidth=".6"/><circle cx="15" cy="10" r=".6" fill="#000080"/></svg>}<select aria-label="Country calling code" value={form.country} onChange={e=>set('country',e.target.value)}>{[['91','+91 India'],['1','+1 United States / Canada'],['44','+44 United Kingdom'],['971','+971 UAE'],['61','+61 Australia'],['65','+65 Singapore'],['other','Other country']].map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></div></Field><Field label="Lead visitor mobile" required={!noContact} inputMode="tel" autoComplete="tel-national" value={form.mobile} pattern="[0-9 ()-]{4,20}" onChange={e=>set('mobile',e.target.value)}/></div>{form.country==='other'&&<Field label="Country calling code" required value={form.dial} pattern="[1-9][0-9]{0,2}" onChange={e=>set('dial',e.target.value)}/>}
 {config?.otpEnabled&&!noContact&&form.visitorCategory!=='vip'?<section className="verification-panel"><strong><ShieldCheck size={17}/> {verified?'Lead mobile verified':'Verify lead visitor mobile'}</strong>{!verified&&<><p>The visitor can enter the code here or tell reception. This verifies the lead mobile only.</p><label className="check-label"><input type="checkbox" checked={verificationConsent} onChange={e=>setVerificationConsent(e.target.checked)}/> Send a WhatsApp verification code to this number.</label><button type="button" className="button small" disabled={otpBusy||!verificationConsent||clock<resendAt} onClick={sendOtp}>{clock<resendAt?`Resend in ${Math.ceil((resendAt-clock)/1000)}s`:challenge?'Resend code':'Send code'}</button>{challenge&&<div className="otp-input"><Field label="Six-digit code" value={code} inputMode="numeric" maxLength={6} autoComplete="one-time-code" onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/><button type="button" className="button primary" disabled={otpBusy||code.length!==6} onClick={verifyOtp}>Verify</button></div>}{!assisted&&<p>WhatsApp verification is optional. You can still register and request host approval.</p>}</>}{verified&&<p>You may review the prefilled details below. Companions remain unverified.</p>}</section>:<p className="small-text muted">{noContact?'Desk-assisted registration without a mobile number.':form.visitorCategory==='vip'?'VIP visits are pre-approved. Desk records arrival without OTP.':'Phone verification is currently unavailable. This visit will be recorded as unverified.'}</p>}
 {assisted&&!verified&&form.visitorCategory!=='vip'&&!initialProfile?.phoneVerified&&<Field label="Reason for unverified registration" required={config?.otpEnabled||noContact} value={form.unverifiedReason} minLength={config?.otpEnabled?5:undefined} maxLength={300} placeholder="For example: visitor does not use WhatsApp" onChange={e=>set('unverifiedReason',e.target.value)}/>}
 <div className="form-grid"><Field label={form.registrationType==='group'?'Lead visitor full name':'Full name'} required maxLength={100} autoComplete="name" value={form.name} onChange={e=>rename(form.requestKey,e.target.value)}/><Field label="Email address" required={!assisted||!config?.visitFlowEnabled} type="email" maxLength={254} autoComplete="email" value={form.email} onChange={e=>set('email',e.target.value)}/><Field label="Company name" required={!assisted||!config?.visitFlowEnabled} maxLength={150} autoComplete="organization" value={form.company} onChange={e=>set('company',e.target.value)}/><Field label="Designation" required={!assisted||!config?.visitFlowEnabled} maxLength={100} autoComplete="organization-title" value={form.designation} onChange={e=>set('designation',e.target.value)}/></div>
 <label className="consent"><input type="checkbox" required checked={form.privacyConsent} onChange={e=>set('privacyConsent',e.target.checked)}/><span>I acknowledge that SRV Media records visitor details, photos when captured, host decisions and departure information for office visit management. The lead phone verification does not verify companions. I have informed the accompanying visitors and they agree to registration and photo capture.</span></label>
 {savedPhoto&&<p className="notice">The saved visitor photo will be reused. Capture a new photo below to replace it.</p>}{config?.selfiesAvailable&&<Selfie name={form.name} value={photos[form.requestKey]} onChange={v=>setPhoto(form.requestKey,v)} disabled={busy||!form.privacyConsent||preparingPhotos[form.requestKey]} onPreparing={value=>setPreparingPhotos(p=>({...p,[form.requestKey]:value}))}/>}
 {config?.selfiesRequired&&!config.selfiesAvailable&&<Notice error>Photo capture is unavailable. Please contact reception.</Notice>}
 {form.registrationType==='group'&&<section className="group-members"><div className="section-title"><div><h3>Accompanying visitors</h3><p>{all.length} visitors in total, including the lead.</p></div><button type="button" className="button small" disabled={form.members.length>=19} onClick={()=>set('members',[...form.members,{id:crypto.randomUUID(),name:''}])}><Plus size={15}/> Add visitor</button></div>{form.members.map((m,i)=><article className="group-member" key={m.id}><div className="member-heading"><Field label={`Visitor ${i+2} full name`} required maxLength={100} value={m.name} onChange={e=>rename(m.id,e.target.value)}/><button type="button" className="icon-button" aria-label={'Remove visitor '+(i+2)} disabled={form.members.length===1} onClick={()=>set('members',form.members.filter(v=>v.id!==m.id))}><Trash2 size={17}/></button></div>{config?.selfiesAvailable&&<Selfie name={m.name} value={photos[m.id]} onChange={v=>setPhoto(m.id,v)} disabled={busy||!form.privacyConsent||preparingPhotos[m.id]} onPreparing={value=>setPreparingPhotos(p=>({...p,[m.id]:value}))}/>}</article>)}</section>}
 <MultiSelect label="Person(s) to meet" required placeholder="Select one or more hosts" options={options} value={form.pocIds} onChange={v=>set('pocIds',v)} max={20} disabled={busy||!config?.enabled} searchPlaceholder="Search name, designation or department" emptyMessage="No matching hosts for this office. Enter an unlisted name below." renderOption={o=><>{o.person.photo_url&&<img className="host-select-photo" src={o.person.photo_url} alt=""/>}<span><strong>{o.label}</strong>{o.person.department&&<small>{o.person.department}</small>}</span></>}/>
 <Field label="Someone not listed?" maxLength={150} value={form.other} onChange={e=>set('other',e.target.value)} placeholder="Enter another host name"/><Field label="Purpose of visit" required><textarea required rows={3} maxLength={1000} value={form.purpose} onChange={e=>set('purpose',e.target.value)}/></Field>
 {config?.whatsappEnabled&&<label className="consent"><input type="checkbox" checked={form.whatsappConsent} onChange={e=>set('whatsappConsent',e.target.checked)}/><span>I agree to receive visit updates and welcome information from SRV Media on WhatsApp.</span></label>}
 <div className="honeypot" aria-hidden="true"><input aria-label="Website" tabIndex={-1} value={form.website} onChange={e=>set('website',e.target.value)} autoComplete="off"/></div><button className="button primary wide submit-button" disabled={busy||Object.values(preparingPhotos).some(Boolean)||!config?.enabled||(config.selfiesRequired&&!config.selfiesAvailable)}>{Object.values(preparingPhotos).some(Boolean)?'Preparing photo…':busy?progress||'Saving…':`Register ${all.length>1?all.length+' visitors':'my visit'}${config?.otpEnabled&&!verified?' without verification':''}`}<ArrowRight size={17}/></button><p className="form-footnote">{config?.visitFlowEnabled?'Registration creates a visit booking. Physical entry requires desk verification and host confirmation on arrival.':'Registration records arrival at the office and requests approval from the selected hosts.'}</p></fieldset></form></>}</div>;
}
