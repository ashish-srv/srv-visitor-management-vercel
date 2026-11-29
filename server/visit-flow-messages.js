import {randomUUID} from 'node:crypto';
import {escapeHtml as e,isHost} from './domain.js';
import {sign,waSignature} from './security.js';
import {checkoutLink} from './operations.js';
const flat=value=>String(value||'Not provided').replace(/[\r\n\t]+/g,' ').trim().slice(0,1000);
const when=value=>new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'})+' IST';
const hostToken=(a,v,env)=>sign({purpose:'approval',visitId:v.id,approverId:a.id,exp:new Date(a.token_expires_at).getTime()},env.SESSION_SECRET);
const hostLink=(a,v,env,action)=>env.APP_URL.replace(/\/$/,'')+'/respond#'+new URLSearchParams({token:hostToken(a,v,env),action});
export function flowJobs(v,approvals,s,kind,env,extra={},admins=[]){
 const jobs=[],emails=new Set(),phones=new Set(),hosts=approvals.filter(isHost),fixed=approvals.filter(a=>a.roles.includes('fixed'));
 const summary='<p><strong>Visitor:</strong> '+e(v.visitor_name)+'<br/><strong>Office:</strong> '+e(v.office_location)+'<br/><strong>Person(s) to meet:</strong> '+e(v.requested_names.join('; '))+'<br/><strong>Scheduled arrival:</strong> '+e(when(v.scheduled_at))+'<br/><strong>Purpose:</strong> '+e(v.purpose)+'<br/><strong>People:</strong> '+e(v.group_size)+'</p>';
 const revision=extra.eventId||String(kind==='schedule'?v.schedule_version:kind==='booking_decision'?v.decision_version:0);
 const add=(channel,to,payload)=>jobs.push({id:randomUUID(),visitId:v.id,kind:'flow_'+kind,channel,recipient:to,dedupeKey:v.id+':flow:'+kind+':'+revision+':'+channel+':'+to,payload:{...payload,_policy:'host_only',...(extra.passId?{_passId:extra.passId}:{})}});
 function mail(to,subject,html,stage){
  if(!s.emailEnabled||!to||emails.has(to.toLowerCase()))return;emails.add(to.toLowerCase());
  add('email',to,{to,from:{email:s.senderEmail,name:s.senderName},replyTo:s.replyToEmail||s.senderEmail,subject:subject+' · '+v.reference,html:'<div style="font-family:Verdana,Arial,sans-serif;max-width:640px;margin:auto;color:#25272b"><h2>SRV Media</h2>'+html+'<p>Visit reference: '+e(v.reference)+'</p><p>SRV Media</p></div>',...(stage?{_stage:stage}:{})});
 }
 function whatsapp(to,name,values,approval,stage){
  if(!s.whatsappEnabled||!s.visitWhatsappReady||!to||phones.has(to))return;phones.add(to);
  const components=[{type:'body',parameters:values.map(value=>({type:'text',text:flat(value)}))}];
  if(approval)for(const [index,action]of ['approve','reject'].entries())components.push({type:'button',sub_type:'quick_reply',index:String(index),parameters:[{type:'payload',payload:'rms|'+action+'|'+approval.id+'|'+waSignature(approval.id,env.SESSION_SECRET)}]});
  add('whatsapp',to,{url:'https://graph.facebook.com/'+s.graphVersion+'/'+s.phoneNumberId+'/messages',body:{messaging_product:'whatsapp',to:to.replace(/^\+/,''),type:'template',template:{name,language:{code:s.templateLanguage},components}},...(stage?{_stage:stage}:{})});
 }
 function controls(a){return '<p><a href="'+e(hostLink(a,v,env,'approve'))+'">Approve</a> &nbsp; <a href="'+e(hostLink(a,v,env,'reject'))+'">Reject</a></p><p>Only selected hosts can decide. A rejection requires a reason. Any selected host can approve; all selected hosts must reject. Please keep your personal action links private.</p>';}
 const everyone=[...hosts,...fixed];
 let adminSubject='',adminText=summary;
 if(kind==='booking'){
  adminSubject='New visit registration';
  for(const a of approvals){
   const activeHost=isHost(a)&&v.visitor_category!=='vip';
   const subject=v.visitor_category==='vip'?'VIP visit registered':'Guest expected on '+when(v.scheduled_at);
   const content=summary+(activeHost?'<p>Please approve or reject the planned visit. Physical entry requires a fresh host response when the visitor arrives.</p>'+controls(a):'<p>This is an informational registration update.</p>');
   for(const to of a.emails)mail(to,subject,content,activeHost?'booking':null);
   for(const to of a.phones)whatsapp(to,v.visitor_category==='vip'?s.vipAlertTemplate:activeHost?s.bookingRequestTemplate:s.bookingAlertTemplate,[v.visitor_name,v.office_location,when(v.scheduled_at),v.requested_names.join('; '),v.purpose,v.reference],activeHost?a:null,activeHost?'booking':null);
  }
  mail(v.email,'Your visit registration', '<p>Hello '+e(v.visitor_name)+',</p><p>We have received your visit registration.</p>'+summary+'<p>'+ (v.visitor_category==='vip'?'Your visit is pre-approved. Please identify yourself at reception.':'Your host will review the planned visit. An entry pass will be sent after approval. Actual entry also requires confirmation from your host when you arrive.')+'</p>');
 }else if(kind==='booking_decision'){
  adminSubject='Visit '+v.status;
  const reasons=hosts.filter(a=>a.decision==='reject').map(a=>a.name+': '+a.reason).join('; ');
  const content=summary+'<p><strong>Booking decision:</strong> '+e(v.status)+'<br/><strong>Recorded by:</strong> '+e(v.finalized_by)+'</p>'+(v.status==='rejected'?'<p><strong>Reason:</strong> '+e(reasons)+'</p>':'<p>Your entry pass will arrive separately. Present it at reception. Your host will confirm availability again when you arrive.</p>');
  adminText=content;
  for(const to of new Set([v.email,...fixed.flatMap(a=>a.emails)]))mail(to,'Visit '+v.status,content);
  const values=v.status==='approved'?[v.visitor_name,s.officeName,v.reference,v.finalized_by]:[v.visitor_name,s.officeName,v.reference,reasons];
  for(const to of new Set([...(v.whatsapp_consent?[v.phone]:[]),...fixed.flatMap(a=>a.phones)]))whatsapp(to,v.status==='approved'?s.approvedTemplate:s.rejectedTemplate,values);
 }else if(kind==='entry_pass'){
  const content='<p>Hello '+e(v.visitor_name)+',</p><p>Your visit booking has been approved.</p>'+summary+'<p><strong>One-use entry pass:</strong> '+e(extra.code)+'<br/><strong>Expires:</strong> '+e(when(extra.expiresAt))+'</p><p>Provide this pass at reception. Entry is subject to the host’s availability confirmation on arrival.</p>';
  for(const to of new Set([v.email,...fixed.flatMap(a=>a.emails)]))mail(to,'Your visit entry pass',content,'entry_pass');
  for(const to of new Set([...(v.whatsapp_consent?[v.phone]:[]),...fixed.flatMap(a=>a.phones)]))whatsapp(to,s.entryPassTemplate,[v.visitor_name,v.reference,extra.code,when(extra.expiresAt)],null,'entry_pass');
 }else if(kind==='schedule'){
  adminSubject='Visit schedule changed';
  adminText=summary+'<p><strong>Previous schedule:</strong> '+e(when(extra.previous))+'<br/><strong>Changed by:</strong> '+e(extra.actor)+'<br/><strong>Reason:</strong> '+e(extra.reason)+'</p><p>The existing booking approval and entry-pass expiry are retained.</p>';
  for(const to of new Set(everyone.flatMap(a=>a.emails)))mail(to,adminSubject,adminText);
 }else if(kind==='arrival_request'){
  adminSubject='Guest at reception — host response required';
  adminText=summary+'<p><strong>Arrival verified by:</strong> '+e(v.entry_verified_by)+'<br/><strong>Verified at:</strong> '+e(when(v.entry_verified_at))+'</p>';
  for(const a of approvals){
   for(const to of a.emails)mail(to,adminSubject,adminText+(isHost(a)?'<p>Your guest is at reception. Are you available to receive them? Approve to admit the guest, or reject with a reason.</p>'+controls(a):'<p>The visitor is waiting for host confirmation and has not been checked in.</p>'),isHost(a)?'arrival':null);
   if(isHost(a))for(const to of a.phones)whatsapp(to,s.arrivalRequestTemplate,[v.visitor_name,v.office_location,v.purpose,v.reference],a,'arrival');
  }
  if(s.welcomeEnabled&&v.whatsapp_consent)whatsapp(v.phone,s.welcomeTemplate,[v.visitor_name,v.reference]);
 }else if(kind==='checked_in'||kind==='entry_decision'){
  const entered=kind==='checked_in';adminSubject=entered?'Visitor checked in — entry verified':'Visitor entry declined';
  adminText=summary+'<p><strong>Entry status:</strong> '+(entered?'Checked in':'Declined')+'<br/><strong>Arrival verified by:</strong> '+e(v.entry_verified_by||extra.actor)+'<br/><strong>Host response by:</strong> '+e(v.entry_decided_by||'Pre-approved VIP')+'<br/><strong>Time:</strong> '+e(when(entered?v.entered_at:v.entry_decided_at))+'</p>'+(extra.reasons?'<p><strong>Reasons:</strong> '+e(extra.reasons)+'</p>':'');
  for(const a of hosts)for(const to of a.emails)mail(to,adminSubject,adminText+(entered?'<p><a href="'+e(checkoutLink(a,v,env))+'">'+(v.visitor_category==='vip'?'Record VIP departure':'Request visitor exit')+'</a></p>':''));
  for(const to of new Set(fixed.flatMap(a=>a.emails)))mail(to,adminSubject,adminText);
  let guest=adminText;
  if(entered&&s.welcomeEnabled){
   guest='<p>Hello '+e(v.visitor_name)+',</p><p>Welcome to SRV Media. Your entry has been confirmed.</p>'+guest+'<p>'+e(s.welcomeText).replace(/\n/g,'<br/>')+'</p>';
   if(s.wifiName)guest+='<p><strong>Guest Wi-Fi:</strong> '+e(s.wifiName)+'<br/><strong>Password:</strong> '+e(s.wifiPassword)+'</p>';
   if(s.companyLinks.length)guest+='<ul>'+s.companyLinks.map(l=>'<li><a href="'+e(l.url)+'">'+e(l.label)+'</a></li>').join('')+'</ul>';
  }
  mail(v.email,adminSubject,guest);
 }else if(kind==='exit_requested'){
  adminSubject='Visitor exit requested';
  adminText=summary+'<p>Exit requested by '+e(extra.actor)+'. The visitor remains checked in until desk confirmation.</p>';
  const content=adminText+'<p><strong>Visitors covered:</strong> '+e((extra.names||[]).join('; '))+'</p><p><strong>Exit code:</strong> '+e(extra.code)+'<br/><strong>Expires:</strong> '+e(when(extra.expiresAt))+'</p><p>Provide this code at reception to complete checkout.</p>';
  for(const to of new Set([v.email,...hosts.flatMap(a=>a.emails)]))mail(to,'Visitor exit verification',content,'exit_pass');
  for(const to of new Set(fixed.flatMap(a=>a.emails)))mail(to,adminSubject,adminText);
 }else if(kind==='checked_out'){
  adminSubject='Visitor checkout confirmed';
  adminText=summary+'<p><strong>Departed visitors:</strong> '+e(extra.names.join('; '))+'<br/><strong>Recorded by:</strong> '+e(extra.actor)+'<br/><strong>Departure:</strong> '+e(when(extra.departureAt))+'</p>';
  for(const to of new Set([v.email,...everyone.flatMap(a=>a.emails)]))mail(to,adminSubject,adminText);
 }
 if(adminSubject){
  const events=kind==='checked_in'?[kind,'entry_decision']:[kind];
  for(const u of admins){
   const n=u.notifications;
   if(n?.mode==='all'||n?.mode==='custom'&&events.some(event=>n.events?.includes(event)))mail(u.email,adminSubject,adminText);
  }
 }
 return jobs;
}
