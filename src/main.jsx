import DeskWorkspace from './DeskWorkspace.jsx';
import VisitFlowSettings from './VisitFlowSettings.jsx';
import {attendanceLabel} from './visit-flow.js';
import React, { useEffect, useState, useRef, useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, Check, CheckCircle2, XCircle, Clock3, Users, Search, Download, ShieldCheck, LayoutDashboard, Settings, ClipboardList, LogOut, Plus, RefreshCw, Trash2, Mail, MessageCircle, X, QrCode, ExternalLink, Upload, Camera } from 'lucide-react';
import './styles.css';
import MultiSelect from './MultiSelect.js';
import {dashboardFilters,emptyFilters,filterParams,filterState} from './filter-state.js';
import {hasPermission,roleLabels} from './permissions.js';
import UserManagement from './UserManagement.jsx';
import RegistrationPanel from './RegistrationForm.jsx';
import CheckoutPage,{CheckoutMembers} from './Checkout.jsx';
import StorageSettings from './StorageSettings.jsx';
import DashboardMetrics from './DashboardMetrics.jsx';
import {readApiResponse,fetchWithConnectionError} from './api-response.js';

let csrf = '';
async function api(path, body, method) {
  const response = await fetchWithConnectionError('/api' + path, { method:method || (body ? 'POST':'GET'), credentials:'same-origin', headers:{...(body ? {'content-type':'application/json'}:{}),...(csrf ? {'x-csrf-token':csrf}:{})}, ...(body ? {body:JSON.stringify(body)}:{}) });
  if(response.status===401&&path.startsWith('/admin/'))window.dispatchEvent(new Event('staff-session-expired'));
  return readApiResponse(response);
}
const when = value => value ? new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '—';
function Status({value,provisional=false}) { return <span className={'status '+value}>{value==='approved'?<CheckCircle2 size={13}/>:value==='rejected'?<XCircle size={13}/>:<Clock3 size={13}/>} {String(value).replaceAll('_',' ')}{provisional?' · provisional':''}</span>; }
function Notice({children,error=false}) { return children ? <div role={error?'alert':'status'} className={'notice '+(error?'error':'')} >{children}</div>:null; }
function AuditMeta({detail}) {return <>{detail.previousStatus&&<p>Previous: {detail.previousStatus} by {detail.previousActor||'—'} ({detail.previousSource}). Updated: {detail.status} ({detail.source}, {detail.isFinal?'final':'provisional'}).</p>}{detail.reason&&<blockquote>{detail.reason}</blockquote>}</>;}
function Brand({subtitle='VISITOR CENTRE'}) { return <a className="brand" href="/"><img src="/srv-logo.png" alt="SRV Media"/><span>{subtitle}</span></a>; }
const hostDisplay=p=>p.name+(p.designation?' ('+p.designation+')':'');
function Avatar({person}){const[bad,setBad]=useState(false);useEffect(()=>setBad(false),[person.photo_url]);return <span className="host-avatar">{person.photo_url&&!bad?<img src={person.photo_url} alt={person.name+' photo'} loading="lazy" onError={()=>setBad(true)}/>:person.name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase()}</span>;}
async function fileBase64(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(new Error('Could not read the file.'));r.readAsDataURL(file);});}
async function downloadFile(path,name){const r=await fetch('/api'+path);if(!r.ok)throw new Error((await r.json()).error);const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);}
async function resizeHeadshot(file){
 if(file.size>10000000||!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Use a JPG, PNG or WebP photo smaller than 10 MB.');
 const url=URL.createObjectURL(file);
 try{const image=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('Could not read that image.'));img.src=url;});const canvas=document.createElement('canvas');canvas.width=512;canvas.height=512;const scale=Math.max(512/image.width,512/image.height);canvas.getContext('2d').drawImage(image,(512-image.width*scale)/2,(512-image.height*scale)/2,image.width*scale,image.height*scale);return canvas.toDataURL('image/webp',.85);}finally{URL.revokeObjectURL(url);}
}
function Field({label,required,children,hint,...props}) { return <label className="field"><span>{label}{required&&<b className="required"> *</b>}</span>{children || <input required={required} {...props}/>} {hint&&<small>{hint}</small>}</label>; }
function Modal({title,children,onClose}) { useEffect(()=>{const fn=e=>{if(e.key==='Escape')onClose();};document.addEventListener('keydown',fn);return()=>document.removeEventListener('keydown',fn);},[onClose]);return <div className="modal-shade"><section className="modal" role="dialog" aria-modal="true" aria-label={title}><div className="modal-title"><h2>{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X/></button></div>{children}</section></div>; }
const countries=[['India','91'],['United States / Canada','1'],['United Kingdom','44'],['United Arab Emirates','971'],['Australia','61'],['Singapore','65'],['Germany','49'],['France','33'],['Other country','other']];
function IndiaFlag(){return <svg className="india-flag" viewBox="0 0 30 20" role="img" aria-label="India flag"><rect width="30" height="20" fill="#fff"/><rect width="30" height="6.667" fill="#FF9933"/><rect y="13.333" width="30" height="6.667" fill="#138808"/><g fill="none" stroke="#000080" strokeWidth=".28"><circle cx="15" cy="10" r="2.8"/>{Array.from({length:24},(_,i)=><line key={i} x1="15" y1="10" x2="15" y2="7.2" transform={`rotate(${i*15} 15 10)`}/>)}</g><circle cx="15" cy="10" r=".45" fill="#000080"/></svg>;}

function VisitorForm(){return <div className="visitor-page"><header className="public-header"><Brand/><a className="staff-link" href="/manage"><ShieldCheck size={15}/> Staff sign in</a></header><main className="visitor-layout"><aside className="welcome-copy"><div className="eyebrow"><span className="live-dot"/> WELCOME TO SRV Media</div><h1><span>Good connections</span>{' '}<span>start with a <em>Hello.</em></span></h1><p><span>Let your host know you’re here.</span>{' '}<span>A few details, and we’ll take it from there.</span></p><div className="welcome-steps"><div><span>01</span><p><strong>Introduce yourself</strong><small>Register individually or with your group.</small></p></div><div><span>02</span><p><strong>Choose your office and host</strong><small>Select one or more people to meet.</small></p></div><div><span>03</span><p><strong>Your host is notified</strong><small>We’ll guide you through the visit approval process.</small></p></div></div><div className="privacy-note"><ShieldCheck size={19}/><p>Your visitor details help us manage your office visit and send the updates you request.</p></div></aside><section className="visitor-card"><RegistrationPanel api={api}/></section></main><footer className="public-footer">SRV Media · Visitor Centre <span>Thoughtfully connected.</span></footer></div>;}

function Respond() {
  const values=new URLSearchParams(location.hash.slice(1));
  const [token]=useState(()=>values.get('token')||''),[choice,setChoice]=useState(()=>values.get('action')||'approve');
  const [data,setData]=useState(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[result,setResult]=useState(null);
  useEffect(()=>{api('/action/view',{token}).then(setData).catch(e=>setError(e.message));},[token]);
  async function decide(e){e.preventDefault();setBusy(true);setError('');try{setResult(await api('/action/decide',{token,decision:choice,reason}));setData(await api('/action/view',{token}));}catch(e){setError(e.message);}finally{setBusy(false);}}
  const v=data?.visit,final=v?.is_final;
  const relevantReasons=data?.reasons||[];
  return <div className="action-page"><Brand/><section className="action-card">
    <span className="eyebrow">{data?.stage==='arrival'?'GUEST AT RECEPTION':data?.stage==='booking'?'VISIT BOOKING':'VISITOR REQUEST'}</span><h1>{final?'This request is already '+v.status:data?.canRespond?'Confirm your response':'Current request decision'}</h1>
    <Notice error>{error}</Notice>{v?<>
      <div className="request-summary"><h2>{v.visitor_name}</h2><p>{v.requested_names.join('; ')}</p><p>{v.purpose}</p><small>{v.reference} · {when(v.created_at)} IST</small>{v.flow_version===2&&<p>Scheduled arrival: {when(v.scheduled_at)} IST</p>}</div>{v.flow_version===2&&<Notice>{data.stage==='arrival'?'The guest is at reception and waiting for your availability confirmation. Approve to admit them.':'This response approves the planned booking. Actual entry requires desk verification and a fresh host approval on arrival.'}</Notice>}
      {v.status!=='pending'&&<><Status value={v.status}/><p>Finalized by <strong>{v.finalized_by}</strong> on {when(v.finalized_at)} IST.</p></>}

      {relevantReasons.length>0&&v.status==='rejected'&&<div>{relevantReasons.map((r,i)=><p key={i}><strong>{r.name}:</strong> {r.reason}</p>)}</div>}
      {!data.canRespond?<Notice>{data.blockedReason}</Notice>:<form onSubmit={decide}>
        <p>Responding as <strong>{data.approval.name}</strong>{data.approval.roles.includes('poc')?' · selected host':' · fixed recipient'}.</p>

        <div className="decision-options"><button type="button" className={'button '+(choice==='approve'?'success':'')} onClick={()=>setChoice('approve')}><CheckCircle2 size={17}/> Approve</button><button type="button" className={'button '+(choice==='reject'?'danger':'')} onClick={()=>setChoice('reject')}><XCircle size={17}/> Reject</button></div>
        {choice==='reject'&&<Field label="Reason for rejection" required hint="The reason will accompany the applicable rejection update."><textarea required minLength={5} maxLength={1000} rows={4} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Please explain why this visit cannot be accepted."/></Field>}
        <button className={'button wide '+(choice==='approve'?'success':'danger')} disabled={busy}>{busy?'Saving…':'Confirm '+(choice==='approve'?'approval':'rejection')}</button>
        <small className="form-footnote">Only selected hosts can approve or reject. Any selected host approval approves; all selected hosts must reject. Fixed recipients receive informational updates.</small>
      </form>}<Notice>{result?.message}</Notice>{data.checkoutUrl&&<p><a className="button" href={data.checkoutUrl}>Record visitor departure</a></p>}
    </>:!error&&<p>Loading request…</p>}</section></div>;
}

function Login({onLogin}) {
 const [password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[auth,setAuth]=useState(null);
 useEffect(()=>{api('/auth/status').then(setAuth).catch(e=>setError(e.message));const code=new URLSearchParams(location.search).get('auth_error');if(code){setError({not_allowed:'Your Google account is not allowed. Ask a Super Admin to add or activate your account and check the allowed Workspace domain.',setup_required:'Finish Google configuration and run db/004-google-users.sql before using Google sign-in.',cancelled:'Google sign-in was cancelled.',failed:'Google sign-in could not be verified. Please try again.'}[code]||'Google sign-in failed.');history.replaceState(null,'','/manage');}},[]);
 async function submit(e){e.preventDefault();setBusy(true);setError('');try{const data=await api('/login',{password});csrf=data.csrf;onLogin(data.user);}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <div className="action-page"><Brand/><section className="login-card"><div className="login-icon"><ShieldCheck/></div><span className="eyebrow">STAFF ACCESS</span><h1>Visitor Management</h1><p>Sign in using your approved Google Workspace account.</p><Notice error>{error}</Notice>
 {auth?.googleEnabled&&<a className="button google-login wide" href="/api/auth/google/start">Continue with Google <ArrowRight size={17}/></a>}
 {auth?.passwordEnabled&&<details className="recovery-login" open={!auth.googleEnabled}><summary>Management password / recovery access</summary><form onSubmit={submit}><Field label="Management password" required type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} maxLength={200}/><button className="button primary wide" disabled={busy}>{busy?'Signing in…':'Sign in'}<ArrowRight size={17}/></button></form></details>}
 {auth&&!auth.googleEnabled&&auth.passwordEnabled&&<p className="small-text muted">Google sign-in will appear once its Vercel configuration is complete.</p>}
 {auth&&!auth.googleEnabled&&!auth.passwordEnabled&&<Notice error>Sign-in is not configured. Contact the application owner.</Notice>}
 {!auth&&!error&&<p>Loading sign-in options…</p>}<a className="back-link" href="/">Back to visitor registration</a></section></div>;
}

function VisitDetail({id,onClose,onUpdate,canRetry,canCheckout,canPhotos,checkoutOnly=false}) {
  const [data,setData]=useState(null),[error,setError]=useState('');
  const load=()=>api('/admin/visits/'+id).then(setData).catch(e=>setError(e.message));
  useEffect(()=>{load();},[id]);
  async function retry(job){try{await api('/admin/retry',{id:job.id});await load();onUpdate();}catch(e){setError(e.message);}}
  const departure = canCheckout && data && (
    <CheckoutMembers api={api} visit={data.visit} members={data.members || []} onSaved={()=>{
      load();
      onUpdate();
    }}/>
  );

  return <Modal title={checkoutOnly ? 'Check out visitors' : 'Visit information & audit'} onClose={onClose}>
    <Notice error>{error}</Notice>
    {data ? <>
      <div className="detail-top">
        <div><h3>{data.visit.visitor_name}</h3><small>{data.visit.reference} · {when(data.visit.created_at)} IST</small></div>
        <Status value={data.visit.status} provisional={!data.visit.is_final&&data.visit.status!=='pending'}/>
      </div>
      {checkoutOnly ? departure : <>
        <dl className="detail-grid">
          <div><dt>Email</dt><dd>{data.visit.email}</dd></div>
          <div><dt>Mobile</dt><dd>{data.visit.phone}</dd></div>
          <div><dt>Person(s) to meet</dt><dd>{data.visit.requested_names.join('; ')}</dd></div>
          <div><dt>Purpose</dt><dd>{data.visit.purpose}</dd></div>
          <div><dt>Office / company</dt><dd>{data.visit.office_location||'Not recorded'} · {data.visit.company||'Not provided'}</dd></div>
          <div><dt>Designation</dt><dd>{data.visit.designation||'Not provided'}</dd></div>
          <div><dt>People / phone verification</dt><dd>{data.visit.group_size} · {data.visit.verification_status} (lead only)</dd></div>
          <div><dt>Registered by</dt><dd>{data.visit.registered_by||'Guest'}</dd></div>{data.visit.flow_version===2&&<><div><dt>Attendance</dt><dd>{attendanceLabel(data.visit)}</dd></div><div><dt>Scheduled arrival</dt><dd>{when(data.visit.scheduled_at)} IST</dd></div><div><dt>Arrival verified by</dt><dd>{data.visit.entry_verified_by||'Not verified'} · {when(data.visit.entry_verified_at)} IST</dd></div><div><dt>Actual entry</dt><dd>{when(data.visit.entered_at)} IST · {data.visit.entry_decided_by||'Awaiting arrival decision'}</dd></div></>}
        </dl>
        {canPhotos&&data.members?.some(m=>m.has_photo)&&<div className="visitor-photos">
          {data.members.filter(m=>m.has_photo).map(m=><figure key={m.id}>
            <img src={'/api/admin/member-photo/'+m.id} alt={'Selfie of '+m.name}/><figcaption>{m.name}</figcaption>
          </figure>)}
        </div>}
        {departure || <div className="member-list">
          {data.members?.map(m=><p key={m.id}>
            <strong>{m.name}</strong> · {m.checked_out_at
              ? `Checked out by ${m.checked_out_by} at ${when(m.checked_out_at)} IST`
              : 'Departure not recorded'}
          </p>)}
        </div>}
        <h3>Approval responses</h3>
        <div className="scroll-table"><table>
          <thead><tr><th>Person</th><th>Role</th><th>Stage</th><th>Response</th><th>Reason</th><th>Time</th></tr></thead>
          <tbody>{data.approvals.map(a=><tr key={a.id}>
            <td>{a.name}</td><td>{a.roles.join(', ')}</td><td>{a.stage||'booking'}</td><td>{a.roles.includes('poc')?a.decision:'Information only'}</td>
            <td>{a.reason||'—'}</td><td>{when(a.decided_at)}</td>
          </tr>)}</tbody>
        </table></div>
        <h3>Notifications</h3>
        <div className="scroll-table"><table>
          <thead><tr><th>Channel</th><th>Type</th><th>Recipient</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>{data.jobs.map(j=><tr key={j.id}>
            <td>{j.channel}</td><td>{j.kind}</td><td>{j.recipient}</td>
            <td><strong>{j.status}</strong>{j.error&&<small className="error-text">{j.error}</small>}</td>
            <td>{canRetry&&j.status==='failed'&&j.attempts<3&&<button className="button small" onClick={()=>retry(j)}>Retry confirmed failure</button>}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="muted small-text">“Sent” means the provider accepted the message, not that the recipient read it. Unknown sends require provider verification before any manual resend.</p>
        <h3>Audit history</h3>
        <ol className="timeline">{data.audit.map((a,i)=><li key={i}>
          <span className="timeline-dot"/><div><strong>{a.action.replaceAll('_',' ')}</strong><p>{a.actor} · {a.channel} · {when(a.at)} IST</p><AuditMeta detail={a.detail}/></div>
        </li>)}</ol>
      </>}
    </> : !error && <p>Loading…</p>}
  </Modal>;
}

function VisitorTable({rows,onSelect,onCheckout,showOnsiteNames=false,busy=false}) {
  if (busy) return <p className="empty-state" role="status">Loading visits…</p>;
  return <div className="scroll-table">
    <table className="visitor-table">
      <thead><tr><th>Visitor</th><th>Person(s) to meet</th><th>Visit time · IST</th><th>Approval / attendance</th><th>Actions</th></tr></thead>
      <tbody>{rows.map(visit=><tr key={visit.id}>
        <td>
          <strong>{visit.visitor_name}</strong><small>{visit.email}</small>
          <small>{visit.office_location||'Office not recorded'} · {visit.group_size||1} visitor(s) · {visit.onsite_count??'—'} onsite</small>
          {showOnsiteNames && visit.onsite_names?.length > 0 &&
            <small className="onsite-names">Departure pending: {visit.onsite_names.join(', ')}</small>}
        </td>
        <td>{visit.requested_names.join('; ')}</td>
        <td>{when(visit.entered_at||visit.scheduled_at||visit.created_at)}<small>{visit.flow_version===2&&!visit.entered_at?'Scheduled arrival · ':''}{visit.reference}</small></td>
        <td><Status value={visit.status} provisional={!visit.is_final&&visit.status!=='pending'}/>{visit.flow_version===2&&<small>{attendanceLabel(visit)}</small>}</td>
        <td><div className="visitor-row-actions">
          {onCheckout && visit.onsite_count>0 &&
            <button className="button primary small" type="button" onClick={()=>onCheckout(visit.id)}>Check out</button>}
          <button className="button small" type="button" onClick={()=>onSelect(visit.id)}>View <ArrowRight size={13}/></button>
        </div></td>
      </tr>)}</tbody>
    </table>
    {!rows.length&&<div className="empty-state"><Users size={30}/><h3>No visits to show</h3><p>New registrations will appear here. Try adjusting your filters.</p></div>}
  </div>;
}

function Filters({filters,setFilters,onApply,onReset,hosts,disabled}) {
 const set=(key,value)=>setFilters(f=>({...f,[key]:value}));
 const confirm=(key,values)=>{const next={...filters,[key]:values};setFilters(next);onApply(next);};
 return <form className="filters" onSubmit={e=>{e.preventDefault();onApply(filters);}}>
  <Field label="From date"><input type="date" value={filters.from} onChange={e=>set('from',e.target.value)}/></Field>
  <Field label="To date"><input type="date" value={filters.to} onChange={e=>set('to',e.target.value)}/></Field>
  <MultiSelect label="Office" placeholder="All offices" options={['Pune','Kolkata','Delhi'].map(value=>({value,label:value}))} value={filters.offices||[]} onChange={values=>confirm('offices',values)} disabled={disabled}/>
  <MultiSelect label="Attendance" placeholder="All departures" options={[{value:'onsite',label:'Departure not recorded'},{value:'out',label:'All checked out'},{value:'entered',label:'Entered visits'},{value:'expected',label:'Expected visits'},{value:'waiting_host',label:'Awaiting arrival approval'},{value:'missing',label:'Not checked out — previous day'}]} value={filters.attendance||[]} onChange={values=>confirm('attendance',values)} disabled={disabled}/>
  <MultiSelect label="Status" placeholder="All statuses" options={[{value:'pending',label:'Pending'},{value:'awaiting_final',label:'Awaiting a final decision'},{value:'approved',label:'Approved'},{value:'rejected',label:'Rejected'}]} value={filters.statuses} onChange={values=>confirm('statuses',values)} disabled={disabled}/>
  <MultiSelect label="Person(s) to meet" placeholder="All hosts" options={hosts.map(value=>({value,label:value}))} value={filters.hosts} onChange={values=>confirm('hosts',values)} max={20} disabled={disabled}/>
  <Field label="Find a visitor"><input placeholder="Name, email, mobile or reference" value={filters.search} onChange={e=>set('search',e.target.value)}/></Field>
  <div className="filter-buttons"><button className="button primary" type="submit" disabled={disabled}><Search size={15}/> Apply</button><button className="button quiet" type="button" onClick={onReset} disabled={disabled}>Reset all</button></div>
  <p className="filter-help">Choose multiple statuses or hosts, then OK to apply. Clear then OK removes that selection. Reset all clears dates, search and selections.</p>
 </form>;
}

function People({people,onRefresh,onError}) {
  const blank=()=>({name:'',designation:'',department:'',email:'',phone:'',photo_url:'',offices:[],is_poc:true,is_fixed:false,active:true});
  const [editing,setEditing]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[preview,setPreview]=useState(null);
  const uploadRef=useRef(null),photoRef=useRef(null);
  async function save(e){e.preventDefault();setBusy(true);setError('');try{await api('/admin/people',editing,'PUT');setEditing(null);await onRefresh();setMessage('Person saved.');}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function toggle(p){try{await api('/admin/people',{...p,active:!p.active},'PUT');await onRefresh();}catch(e){onError(e.message);}}
  async function download(path,name){setError('');try{await downloadFile(path,name);}catch(e){setError(e.message);}}
  async function previewUpload(event){const file=event.target.files?.[0];event.target.value='';if(!file)return;setError('');setMessage('');setBusy(true);try{if(file.size>2000000)throw new Error('Use an Excel or CSV file under 2 MB.');setPreview(await api('/admin/hosts/import/preview',{name:file.name,base64:await fileBase64(file)}));}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function confirmUpload(){setError('');setBusy(true);try{const r=await api('/admin/hosts/import',{rows:preview.rows,token:preview.token});setPreview(null);await onRefresh();setMessage(`${r.created} hosts added and ${r.updated} hosts updated.`);}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function uploadPhoto(event){const file=event.target.files?.[0];event.target.value='';if(!file||!editing?.id)return;setError('');setBusy(true);try{const r=await api('/admin/people/photo',{personId:editing.id,photoData:await resizeHeadshot(file)});setEditing(p=>({...p,photo_url:r.photo_url}));await onRefresh();}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function removePhoto(){setError('');setBusy(true);try{await api('/admin/people/photo',{personId:editing.id},'DELETE');setEditing(p=>({...p,photo_url:''}));await onRefresh();}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <>
    <div className="section-title"><div><h2>Hosts & fixed recipients</h2><p>Selected hosts approve or reject. Other fixed recipients receive informational notifications.</p></div><button className="button primary" disabled={busy} onClick={()=>{setError('');setEditing(blank());}}><Plus size={16}/> Add person</button></div>
    <Notice error>{!editing&&error}</Notice><Notice>{message}</Notice>
    <div className="bulk-host-tools"><div><strong>Bulk host upload</strong><p>Excel or CSV · up to 500 rows · preview before saving</p></div><div className="inline-actions"><button className="button small" disabled={busy} onClick={()=>download('/admin/hosts/template','SRV_Host_Upload_Template.xlsx')}><Download size={15}/> Download template</button><button className="button small" disabled={busy} onClick={()=>download('/admin/hosts/export','SRV_Hosts_For_Update.xlsx')}>Export hosts for update</button><button className="button primary small" disabled={busy} onClick={()=>uploadRef.current.click()}><Upload size={15}/> {busy?'Working…':'Upload hosts'}</button><input ref={uploadRef} type="file" accept=".xlsx,.csv" hidden onChange={previewUpload}/></div></div>
    {preview&&<section className="import-preview"><div className="section-title"><div><h3>Review host upload</h3><p>{preview.creates} new · {preview.updates} updates · {preview.errors.length} errors</p></div><button className="button small quiet" onClick={()=>setPreview(null)}>Discard preview</button></div>{preview.errors.length>0&&<div className="notice error import-errors">{preview.errors.map((e,i)=><p key={i}>Row {e.row}: {e.message}</p>)}</div>}<div className="scroll-table"><table><thead><tr><th>Action</th><th>Name</th><th>Designation</th><th>Department</th><th>Email</th><th>WhatsApp</th></tr></thead><tbody>{preview.rows.map(p=><tr key={p.id}><td>{p.action}</td><td>{p.name}</td><td>{p.designation||'—'}</td><td>{p.department||'—'}</td><td>{p.email||'—'}</td><td>{p.phone||'—'}</td></tr>)}</tbody></table></div><p className="small-text muted">No data is saved until you confirm. Fix every error before continuing. Bulk upload does not grant fixed-recipient permissions.</p><button className="button primary" disabled={busy||preview.errors.length>0||!preview.rows.length} onClick={confirmUpload}>Confirm host upload</button></section>}
    <div className="scroll-table"><table className="people-table"><thead><tr><th>Name / designation / department</th><th>Email</th><th>WhatsApp</th><th>Roles</th><th>State</th><th/></tr></thead><tbody>{people.map(p=><tr key={p.id}><td><div className="person-cell"><Avatar person={p}/><div><strong>{hostDisplay(p)}</strong><small>{p.department}</small><small>{p.offices?.length?p.offices.join(', '):'All offices'}</small></div></div></td><td>{p.email||'Not provided'}</td><td>{p.phone||'Not provided'}</td><td><div className="person-roles">{p.is_poc&&<span>Host</span>}{p.is_fixed&&<span>Fixed recipient</span>}</div></td><td><span className={'person-state '+(p.active?'active':'')}>{p.active?'Active':'Inactive'}</span></td><td><div className="inline-actions"><button className="button small" disabled={busy} onClick={()=>{setError('');setEditing(p);}}>Edit</button><button className="button small quiet" disabled={busy} onClick={()=>toggle(p)}>{p.active?'Deactivate':'Activate'}</button></div></td></tr>)}</tbody></table>{!people.length&&<div className="empty-state"><Users/><h3>Add your first host</h3><p>Add hosts and at least one fixed recipient before opening registration.</p></div>}</div>
    <p className="small-text muted">Department, designation, contact details and photo are optional. Guests see Name (Designation) when provided. Hosts without contact details remain selectable, but their requests stay pending for follow-up. Fixed recipients never approve unless selected as a host.</p>
    {editing&&<Modal title={editing.id?'Edit person':'Add person'} onClose={()=>setEditing(null)}><Notice error>{error}</Notice><form onSubmit={save}><div className="form-grid">{[['name','Full name'],['designation','Designation'],['department','Department (optional)'],['email','Email'],['phone','WhatsApp number with country code']].map(([key,label])=><Field key={key} label={label} required={key==='name'} type={key==='email'?'email':'text'} value={editing[key]||''} onChange={e=>setEditing(p=>({...p,[key]:e.target.value}))}/>)}</div><MultiSelect label="Office locations" placeholder="All offices (temporary default)" options={['Pune','Kolkata','Delhi'].map(value=>({value,label:value}))} value={editing.offices||[]} onChange={offices=>setEditing(p=>({...p,offices}))}/><p className="small-text muted">Assign offices so guests see this host at the correct location. An empty selection currently makes the host available at all offices.</p><div className="host-photo-editor"><Avatar person={editing}/><div><strong>Host photo (optional)</strong><p>{editing.id?'Photos save immediately. Use an approved staff headshot.':'Save the person first, then edit to upload a photo.'}</p><div className="inline-actions"><button className="button small" type="button" disabled={busy||!editing.id} onClick={()=>photoRef.current.click()}><Camera size={15}/> Upload photo</button>{editing.photo_url&&<button className="button small danger" type="button" disabled={busy||!editing.id} onClick={removePhoto}>Remove photo</button>}<input ref={photoRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={uploadPhoto}/></div></div></div><Field label="Existing public Vercel Blob photo URL" value={editing.photo_url||''} onChange={e=>setEditing(p=>({...p,photo_url:e.target.value}))} hint="Optional alternative to uploading a photo."/>{[['is_poc','Show in Person(s) to meet'],['is_fixed','Fixed recipient: informational arrival and decision notifications'],['active','Active']].map(([key,label])=><label className="check-label" key={key}><input type="checkbox" checked={editing[key]} onChange={e=>setEditing(p=>({...p,[key]:e.target.checked}))}/>{label}</label>)}<button className="button primary" disabled={busy}>{busy?'Saving…':'Save person'}</button></form></Modal>}
  </>;
}

function Configuration({initial,onSaved}) {
  const [form,setForm]=useState(initial),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[setup,setSetup]=useState(null);
  useEffect(()=>{api('/admin/setup').then(setSetup).catch(e=>setError(e.message));},[]);
  const set=(key,value)=>setForm(f=>({...f,[key]:value}));
  async function save(e){e.preventDefault();setBusy(true);setError('');setMessage('');try{const s=await api('/admin/settings',form,'PUT');setForm(s);onSaved(s);setMessage('Settings saved.');}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <form onSubmit={save}><div className="section-title"><div><h2>Registration & messaging</h2><p>Configure your sender, WhatsApp templates and welcome information.</p></div><button className="button primary" disabled={busy}>{busy?'Saving…':'Save settings'}</button></div><Notice>{message}</Notice><Notice error>{error}</Notice>
  {setup?.registrationIssues.length>0&&<div className="notice setup-notice" role="status"><strong>Complete notification setup before opening registration</strong>{setup.registrationIssues.map(issue=><p key={issue.variable}>{issue.message}</p>)}</div>}
  {setup&&!setup.dispatchReady&&<div className="notice setup-notice" role="status">Immediate notification dispatch is not configured. Set N8N_DISPATCH_URL in Vercel Production to the reception delivery workflow's HTTPS production webhook and redeploy. You can save settings with registration closed while finishing setup.</div>}
  <VisitFlowSettings form={form} set={set}/><section className="settings-section"><h3>Visitor registration</h3><div className="form-grid"><Field label="Office name" value={form.officeName} onChange={e=>set('officeName',e.target.value)}/><Field label="Approval link validity (hours)" type="number" min={1} max={72} value={form.approvalHours} onChange={e=>set('approvalHours',e.target.value)}/></div><label className="switch-row"><input type="checkbox" checked={form.enabled} onChange={e=>set('enabled',e.target.checked)}/><span><strong>Accept visitor registrations</strong><small>Keep enabled for self-service registration at any time.</small></span><span className={'on-off '+(form.enabled?'on':'')}>{form.enabled?'OPEN':'CLOSED'}</span></label></section>
  <section className="settings-section"><h3><Mail size={18}/> Email sender</h3><label className="check-label"><input type="checkbox" checked={form.emailEnabled} onChange={e=>set('emailEnabled',e.target.checked)}/> Send email notifications</label><div className="form-grid"><Field label="Authorized sender email" type="email" placeholder="Your authorized Internal Communications address" value={form.senderEmail} onChange={e=>set('senderEmail',e.target.value)}/><Field label="Sender display name" value={form.senderName} onChange={e=>set('senderName',e.target.value)}/><Field label="Reply-to email" type="email" placeholder="Defaults to sender email" value={form.replyToEmail} onChange={e=>set('replyToEmail',e.target.value)}/></div><p className="small-text muted">Select your saved SMTP credential in n8n. Use a sender address allowed by that SMTP account and verify the From address with a test email.</p></section>
  <section className="settings-section"><h3><MessageCircle size={18}/> WhatsApp</h3><label className="check-label"><input type="checkbox" checked={form.whatsappEnabled} onChange={e=>set('whatsappEnabled',e.target.checked)}/> Send WhatsApp notifications</label><p className="channel-help">Turn on WhatsApp arrival and decision messages. Selected hosts receive approval requests; other fixed recipients receive informational alerts. Visitors receive messages only when they opt in. Welcome messages also require the welcome switch below. Email is controlled separately.</p><div className="form-grid">{[['graphVersion','Graph version'],['phoneNumberId','Phone number ID'],['templateLanguage','Template language'],['requestTemplate','Host approval request template'],['arrivalTemplate','Fixed-recipient arrival alert template'],['approvedTemplate','Approved visit template'],['rejectedTemplate','Rejected visit template'],['welcomeTemplate','Welcome template']].map(([key,label])=><Field key={key} label={label} value={form[key]} onChange={e=>set(key,e.target.value)}/>)}</div><p className="small-text muted">Keep your Meta access token in n8n’s credential store. Enter the language code exactly as approved by Meta, such as en.</p></section>
  <section className="settings-section"><h3>Visitor selfies</h3><label className="check-label"><input type="checkbox" checked={!!form.selfiesRequired} onChange={e=>set('selfiesRequired',e.target.checked)}/> Require a selfie for every visitor, including group members</label><p className="small-text muted">A Super Admin must connect Google storage before enabling this.</p></section><section className="settings-section"><h3>Welcome information</h3><label className="switch-row"><input type="checkbox" checked={form.welcomeEnabled} onChange={e=>set('welcomeEnabled',e.target.checked)}/><span><strong>{form.visitFlowEnabled?'Send guest welcome information':'Send after the visitor submits the form'}</strong><small>{form.visitFlowEnabled?'WhatsApp welcome is sent after reception verifies arrival. Welcome email and Wi-Fi details are sent after the host confirms actual entry.':'This is sent at check-in, before the approval decision.'}</small></span><span className={'on-off '+(form.welcomeEnabled?'on':'')}>{form.welcomeEnabled?'ON':'OFF'}</span></label><p className="small-text muted">Welcome emails include the message, guest Wi-Fi details and links below. WhatsApp welcome messages include the visitor’s name and visit reference.</p><Field label="Welcome message"><textarea rows={4} value={form.welcomeText} maxLength={3000} onChange={e=>set('welcomeText',e.target.value)}/></Field><div className="form-grid"><Field label="Guest Wi-Fi network" value={form.wifiName} onChange={e=>set('wifiName',e.target.value)}/><Field label="Guest Wi-Fi password" type="password" autoComplete="new-password" value={form.wifiPassword} onChange={e=>set('wifiPassword',e.target.value)}/></div><h4>Company information & video links</h4>{form.companyLinks.map((link,index)=><div className="link-row" key={index}><input aria-label="Link label" placeholder="Link label" value={link.label} onChange={e=>set('companyLinks',form.companyLinks.map((l,i)=>i===index?{...l,label:e.target.value}:l))}/><input aria-label="HTTPS URL" type="url" placeholder="https://…" value={link.url} onChange={e=>set('companyLinks',form.companyLinks.map((l,i)=>i===index?{...l,url:e.target.value}:l))}/><button className="icon-button" type="button" aria-label="Remove link" onClick={()=>set('companyLinks',form.companyLinks.filter((_,i)=>i!==index))}><Trash2 size={17}/></button></div>)}<button className="button small" type="button" disabled={form.companyLinks.length>=10} onClick={()=>set('companyLinks',[...form.companyLinks,{label:'',url:''}])}><Plus size={15}/> Add link</button></section><button className="button primary" disabled={busy}>{busy?'Saving…':'Save all settings'}</button></form>;
}


function Admin() {
  const [signedIn,setSignedIn]=useState(null),[currentUser,setCurrentUser]=useState(null),[tab,setTab]=useState(new URLSearchParams(location.search).has('storage')?'manage':'dashboard'),[manageTab,setManageTab]=useState(new URLSearchParams(location.search).has('storage')?'storage':'people'),[stats,setStats]=useState({}),[rows,setRows]=useState([]),[total,setTotal]=useState(0),[people,setPeople]=useState([]),[settings,setSettings]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState(null),[qr,setQr]=useState('');
  const [filterModel,filterDispatch]=useReducer(filterState,null,()=>({draft:emptyFilters(),applied:emptyFilters(),page:1}));
  const filters=filterModel.draft,applied=filterModel.applied,page=filterModel.page;
  const setFilters=value=>filterDispatch({type:'draft',value:typeof value==='function'?value(filters):value});
  const setPage=value=>filterDispatch({type:'page',value});
  const [hostOptions,setHostOptions]=useState([]);
  const loadVersion=useRef(0);
  const can=key=>hasPermission(currentUser,key);
  const manageTabs=[['people','People & recipients','manage_people'],['settings','Messaging & welcome','manage_settings'],['users','Application Users','manage_users'],['storage','Google storage & history','super_admin']].filter(t=>t[2]==='super_admin'?currentUser?.role==='super_admin':can(t[2]));
  useEffect(()=>{api('/session').then(s=>{csrf=s.csrf;setCurrentUser(s.user);setSignedIn(true);}).catch(()=>setSignedIn(false));},[]);
  async function load(f=applied,p=page){if(!can('view_visits'))return;const version=++loadVersion.current;setBusy(true);setError('');try{const [s,v,o]=await Promise.all([api('/admin/stats?'+filterParams({offices:f.offices||[]})),api('/admin/visits?'+filterParams(f,{page:p})),api('/admin/filter-options')]);if(version!==loadVersion.current)return;setStats(s);setRows(v.rows);setTotal(v.total);setHostOptions(o.hosts);}catch(e){if(version===loadVersion.current)setError(e.message);}finally{if(version===loadVersion.current)setBusy(false);}}
  function applyFilters(next){setRows([]);setTotal(0);filterDispatch({type:'apply',value:next});load(next,1);}
  function openMetric(metric){
    setTab('visitors');
    applyFilters(dashboardFilters(metric, applied.offices, stats.date_ist));
  }
  const openVisit=id=>setSelected({id, checkoutOnly:false});
  const openCheckout=can('check_out_visitors')?id=>setSelected({id, checkoutOnly:true}):undefined;
  function resetFilters(){filterDispatch({type:'reset'});load(emptyFilters(),1);}
  const loadPeople=()=>api('/admin/people').then(setPeople);
  useEffect(()=>{if(signedIn){if(new URLSearchParams(location.search).get('workspace')==='desk'&&can('desk_access'))setTab('desk');load();if(can('manage_people'))loadPeople().catch(e=>setError(e.message));if(can('manage_settings'))api('/admin/settings').then(setSettings).catch(e=>setError(e.message));if(!can('view_visits'))setTab(can('desk_access')?'desk':can('register_visitors')?'reception':'manage');if(manageTabs.length&&!manageTabs.some(t=>t[0]===manageTab))setManageTab(manageTabs[0][0]);}},[signedIn]);
  async function download(format){setBusy(true);setError('');try{const response=await fetch('/api/admin/export?'+filterParams(applied,{format}));if(!response.ok)throw new Error((await response.json()).error);const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`SRV_Visitors.${format}`;a.click();URL.revokeObjectURL(url);}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function showQr(){try{const QRCode=(await import('qrcode')).default;setQr(await QRCode.toDataURL(location.origin+'/',{width:800,margin:4,errorCorrectionLevel:'Q'}));}catch(e){setError(e.message);}}
  function clearStaff(){loadVersion.current++;csrf='';setSignedIn(false);setCurrentUser(null);setRows([]);setStats({});setTotal(0);setPeople([]);setSettings(null);setSelected(null);setQr('');setHostOptions([]);setBusy(false);filterDispatch({type:'reset'});}
  useEffect(()=>{const expired=()=>clearStaff();window.addEventListener('staff-session-expired',expired);return()=>window.removeEventListener('staff-session-expired',expired);},[]);
  if(signedIn===null)return <div className="loading">Checking staff session…</div>;
  if(!signedIn)return <Login onLogin={user=>{setCurrentUser(user);setTab('dashboard');setSignedIn(true);}}/>;
  const tabs=[['dashboard','Overview',LayoutDashboard,'view_visits'],['visitors','Visitors & requests',ClipboardList,'view_visits'],['reports','Reports',Download,'export_visits'],['desk','Desk workspace',ClipboardList,'desk_access'],['reception','Register visitor',Plus,'register_visitors'],['manage','Manage',Settings,null]].filter(t=>t[3]?can(t[3]):manageTabs.length>0);
  async function signOut(){try{await api('/logout',{});clearStaff();}catch(e){setError(e.message);}}
  function chooseTab(key){setTab(key);if(key==='dashboard')resetFilters();else if(['visitors','reports'].includes(key))load(applied,page);}
  return <div className="admin-shell"><aside className="sidebar"><Brand/><div className="sidebar-label">WORKSPACE</div><nav>{tabs.map(([key,label,Icon])=><button key={key} className={'nav-item '+(tab===key?'active':'')} onClick={()=>chooseTab(key)}><Icon size={18}/>{label}{key==='visitors'&&stats.pending>0&&<span>{stats.pending}</span>}</button>)}</nav><div className="sidebar-bottom"><a href="/" target="_blank" rel="noreferrer"><ExternalLink size={16}/> Open visitor form</a><button onClick={showQr}><QrCode size={16}/> Visitor QR code</button><button onClick={signOut}><LogOut size={16}/> Sign out</button></div></aside><div className="admin-content"><header className="admin-topbar"><div className="workspace-heading"><span className="eyebrow">SRV MEDIA</span><span>Visitor Management</span></div><div className="topbar-right"><span className="staff-identity" title={currentUser?.email}><strong>{currentUser?.name}</strong><small>{roleLabels[currentUser?.role]}</small></span>{settings&&<span className={'registration-state '+(settings.enabled?'open':'') }><span className="live-dot"/>{settings.enabled?'Registration open':'Registration closed'}</span>}<div className="mobile-staff-actions"><a className="icon-button" href="/" target="_blank" rel="noreferrer" aria-label="Open visitor form"><ExternalLink size={16}/></a><button className="icon-button" aria-label="Visitor QR code" onClick={showQr}><QrCode size={16}/></button><button className="icon-button" aria-label="Sign out" onClick={signOut}><LogOut size={16}/></button></div><span className="admin-avatar">SM</span></div></header><main className="admin-main"><div className="page-heading"><div><span className="eyebrow">VISITOR CENTRE</span><h1>{tabs.find(t=>t[0]===tab)?.[1]||'Application access'}</h1><p>{tab==='dashboard'?'A clear view of who’s here and what needs a response.':tab==='visitors'?'Every visit, decision and conversation in one place.':tab==='reports'?'Download visitor information with the filters you need.':'Manage your people, messaging and visit information.'}</p></div><button className="button" disabled={busy} onClick={()=>load()}><RefreshCw size={15} className={busy?'spin':''}/> Refresh</button></div><Notice error>{error}</Notice>{!tabs.length&&<Notice>Your account has no active permissions. Contact a Super Admin.</Notice>}
  {can('desk_access')&&tab==='desk'&&<DeskWorkspace api={api} user={currentUser}/>}
  {can('view_visits')&&tab==='dashboard'&&<><div className="dashboard-office-filter"><MultiSelect label="Office" placeholder="All offices" options={['Pune','Kolkata','Delhi'].map(value=>({value,label:value}))} value={filters.offices||[]} onChange={values=>applyFilters({...emptyFilters(),offices:values})}/><button type="button" className="button quiet" onClick={resetFilters}>Reset</button><p className="small-text muted">Visitor totals count people, including group members. Approval counts refer to registrations.</p></div><DashboardMetrics stats={stats} busy={busy} onSelect={openMetric}/><section className="panel"><div className="panel-heading"><div><h2>Recent visitor activity</h2><p>Check-in time and approval status · IST</p></div><button className="text-button" onClick={()=>openMetric('total_people')}>View all visits <ArrowRight size={15}/></button></div><VisitorTable rows={rows.slice(0,8)} onSelect={openVisit} onCheckout={openCheckout} busy={busy}/></section><div className="overview-note"><ShieldCheck size={20}/><div><strong>Selected hosts have the final say.</strong><p>Only selected hosts approve or reject. Other fixed recipients receive arrival alerts and the final decision. Every response is audited.</p></div></div></>}
  {can('view_visits')&&['visitors','reports'].includes(tab)&&<section className="panel"><Filters filters={filters} setFilters={setFilters} onApply={applyFilters} onReset={resetFilters} hosts={[...new Set([...hostOptions,...people.filter(p=>p.is_poc).map(hostDisplay),...filters.hosts])].sort()} disabled={busy}/><div className="results-toolbar"><strong>{busy?'Loading visits…':`${total} matching visits`}</strong>{can('export_visits')&&<div className="inline-actions"><button className="button" disabled={busy} onClick={()=>download('csv')}><Download size={15}/> CSV</button><button className="button primary" disabled={busy} onClick={()=>download('xlsx')}><Download size={15}/> Excel with audit</button></div>}</div><VisitorTable rows={rows} onSelect={openVisit} onCheckout={openCheckout} showOnsiteNames={applied.attendance.length===1&&applied.attendance.includes('onsite')} busy={busy}/><div className="pagination"><span>Page {page} · up to 50 visits per page</span><div className="inline-actions"><button className="button small" disabled={page<=1||busy} onClick={()=>{setPage(page-1);load(applied,page-1);}}>Previous</button><button className="button small" disabled={page*50>=total||busy} onClick={()=>{setPage(page+1);load(applied,page+1);}}>Next</button></div></div>{tab==='reports'&&<p className="report-note">Exports use the applied filters, not only this page. Excel includes a separate approval and audit sheet. Exports are limited to 5,000 visits per file; narrow the date range for larger histories.</p>}</section>}
  {tab==='reception'&&can('register_visitors')&&<section className="panel padded reception-panel"><RegistrationPanel api={api} assisted staffUser={currentUser}/></section>}
  {tab==='manage'&&<><div className="subnav">{manageTabs.map(([key,label])=><button className={manageTab===key?'active':''} key={key} onClick={()=>setManageTab(key)}>{label}</button>)}</div><section className="panel padded">{can('manage_people')&&manageTab==='people'&&<People people={people} onRefresh={loadPeople} onError={setError}/ >}{can('manage_settings')&&manageTab==='settings'&&settings&&<Configuration initial={settings} onSaved={setSettings}/ >}{can('manage_users')&&manageTab==='users'&&<UserManagement api={api}/ >}{currentUser?.role==='super_admin'&&manageTab==='storage'&&<StorageSettings api={api}/ >}</section></>}
  </main><footer className="admin-footer">SRV Media · Visitor Centre <span>All displayed visit times are in IST.</span></footer></div>{can('view_visits')&&selected&&<VisitDetail canRetry={can('retry_notifications')} canCheckout={can('check_out_visitors')} canPhotos={can('view_photos')} id={selected.id} checkoutOnly={selected.checkoutOnly} onClose={()=>setSelected(null)} onUpdate={()=>load()}/ >}{qr&&<Modal title="Visitor registration QR" onClose={()=>setQr('')}><div className="qr-preview"><img src={qr} alt="QR code for this application's visitor registration page"/><p>Scan to register your visit</p><small>{location.origin}/</small><a className="button primary" href={qr} download="SRV_Visitor_QR.png"><Download size={16}/> Download QR image</a></div></Modal>}</div>;
}

function App(){
 const [route,setRoute]=useState(()=>location.pathname+location.hash);
 useEffect(()=>{const update=()=>setRoute(location.pathname+location.hash);window.addEventListener('hashchange',update);window.addEventListener('popstate',update);return()=>{window.removeEventListener('hashchange',update);window.removeEventListener('popstate',update);};},[]);
 return route.startsWith('/checkout')?<CheckoutPage key={route} api={api} Brand={Brand}/>:route.startsWith('/respond')?<Respond key={route}/>:route.startsWith('/manage')?<Admin/>:<VisitorForm/>;
}
createRoot(document.getElementById('root')).render(<App/>);
