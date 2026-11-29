import {dayIST} from './visit-flow.js';
import React,{useEffect,useState} from 'react';
const when=v=>v?new Date(v).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'';
export function CheckoutMembers({api,visit,members,token,onSaved}){
 const [ids,setIds]=useState(()=>members.filter(m=>!m.checked_out_at).map(m=>m.id)),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const remaining=members.filter(m=>!m.checked_out_at),modern=visit.flow_version===2,start=modern?visit.entered_at:visit.created_at,today=!start||dayIST(start)===dayIST(new Date());
 useEffect(()=>setIds(members.filter(m=>!m.checked_out_at).map(m=>m.id)),[members]);
 async function confirm(e){
  e.preventDefault();setBusy(true);setError('');
  try{const body={memberIds:ids},r=await api(token?'/checkout/confirm':'/admin/checkout',token?{...body,token}:{...body,visitId:visit.id});setMessage(r.message);onSaved(r);}
  catch(e){setError(e.message);}finally{setBusy(false);}
 }
 if(modern&&!token)return <section className="checkout-members"><h3>Visitor departure</h3><p>Use the desk workspace to verify exit codes or record a VIP departure.</p><a className="button" href="/manage?workspace=desk">Open desk workspace</a></section>;
 return <section className="checkout-members"><h3>Visitor departure</h3><p>{modern&&visit.visitor_category!=='vip'?'Request an exit code by email. Desk staff will verify it and confirm departure.':'Confirm when the visitor leaves. Opening this link does not record departure.'}</p>
 {error&&<div className="notice error" role="alert">{error}</div>}{message&&<div className="notice" role="status">{message}</div>}
 <div className="member-list" role="group" aria-label="Visitors to check out">{members.map(m=><label className={'checkout-member '+(m.checked_out_at?'departed':'')} key={m.id}><input type="checkbox" disabled={busy||!!m.checked_out_at} checked={!!m.checked_out_at||ids.includes(m.id)} onChange={e=>setIds(v=>e.target.checked?[...v,m.id]:v.filter(id=>id!==m.id))}/><span><strong>{m.name}{m.is_lead?' · lead':''}</strong>{m.checked_out_at?<small>Already checked out by {m.checked_out_by} · {when(m.checked_out_at)} IST<br/>Recorded {when(m.checkout_recorded_at)} IST · {m.checkout_channel}</small>:<small>{today?'Departure not recorded':'Not checked out — previous day'}</small>}</span></label>)}</div>
 {remaining.length>0?(!today?<div className="notice">Normal checkout is available only for today’s entries. This visit remains Not checked out.</div>:modern&&visit.entry_state!=='checked_in'?<div className="notice">The visitor has not been admitted. Entry must be confirmed first.</div>:<form onSubmit={confirm}><div className="inline-actions"><button type="button" className="button small quiet" disabled={busy} onClick={()=>setIds([])}>Clear selection</button><button type="button" className="button small quiet" disabled={busy} onClick={()=>setIds(remaining.map(m=>m.id))}>Select remaining</button></div><p>Confirmed departures use the current date and time in IST.</p><button className="button primary" disabled={busy||!ids.length}>{busy?'Saving…':modern&&visit.visitor_category!=='vip'?'Request exit code by email':'Confirm checkout ('+ids.length+')'}</button></form>):<div className="notice" role="status">All visitors in this visit have already been checked out. The recorded names and times are shown above.</div>}
 </section>;
}

export default function CheckoutPage({api,Brand}){
 const [token]=useState(()=>new URLSearchParams(location.hash.slice(1)).get('token')||''),[data,setData]=useState(null),[error,setError]=useState('');
 useEffect(()=>{api('/checkout/view',{token}).then(setData).catch(e=>setError(e.message));},[token,api]);
 return <div className="action-page"><Brand/><section className="action-card"><span className="eyebrow">VISITOR CHECKOUT</span><h1>{data?.complete?'Departure already recorded':'Confirm visitor departure'}</h1>{error&&<div className="notice error" role="alert">{error}</div>}{data?<><h2>{data.visit.visitor_name}</h2><p>{data.visit.reference} · {data.visit.office_location||'Office not recorded'} · {data.visit.group_size} visitor(s)</p><p>Personal link for <strong>{data.host}</strong>.</p><CheckoutMembers api={api} visit={data.visit} members={data.members} token={token} onSaved={setData}/></>:!error&&<p>Loading visitor details…</p>}</section></div>;
}
