import { createHash, randomUUID } from 'node:crypto';
import {flowInput} from './visit-flow-input.js';

export const offices = ['Pune','Kolkata','Delhi'];
export const hostAtOffice=(person,office)=>!person.offices?.length||person.offices.includes(office);
export const defaults = {
  officeName: 'SRV Media', enabled: false,
  senderName: 'SRV Media · Visitor Centre', senderEmail: '', replyToEmail: '',
  emailEnabled: true, whatsappEnabled: false, welcomeEnabled: false,
  welcomeText: 'Welcome to SRV Media. Thank you for visiting us.',
  wifiName: '', wifiPassword: '', companyLinks: [],
  graphVersion: 'v23.0', phoneNumberId: '', templateLanguage: 'en',
  requestTemplate: 'reception_visitor_approval',
  arrivalTemplate: 'reception_visitor_arrival',
  approvedTemplate: 'reception_visit_approved', rejectedTemplate: 'reception_visit_rejected',
  visitFlowEnabled:false, visitWhatsappReady:false, bookingRequestTemplate:'reception_booking_request', bookingAlertTemplate:'reception_booking_alert', entryPassTemplate:'reception_entry_pass', arrivalRequestTemplate:'reception_arrival_approval', vipAlertTemplate:'reception_vip_visit',
  welcomeTemplate: 'reception_visitor_welcome', approvalHours: 24, selfiesRequired:false
};
export class AppError extends Error { constructor(status, message) { super(message); this.status = status; } }
export const fail = (status, message) => { throw new AppError(status, message); };
export const text = (value, max = 300) => {
  if (typeof value !== 'string' || value.trim().length > max) fail(400, 'A text field is invalid or too long.');
  return value.trim();
};
export const email = value => {
  const result = text(value || '', 254).toLowerCase();
  if (result && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(result)) fail(400, 'Enter a valid email address.');
  return result;
};
export const phone = value => {
  const result = text(String(value || ''), 35).replace(/[\s().-]/g, '').replace(/^\+/, '');
  if (result && !/^[1-9]\d{6,14}$/.test(result)) fail(400, 'Enter a valid phone number including its country code.');
  return result ? '+' + result : '';
};
export const hostLabel = person => person.name + (person.designation ? ' ('+person.designation+')' : '');
export function photoUrl(value){
  const result=text(value||'',1000);if(!result)return '';
  try{const url=new URL(result);if(url.protocol!=='https:'||!url.hostname.endsWith('.public.blob.vercel-storage.com')||url.port||url.username||url.password||url.search||url.hash||!/\.(?:webp|png|jpe?g)$/i.test(url.pathname))throw new Error();}catch{fail(400,'Use a public Vercel Blob image URL (WebP, JPG or PNG), or upload a photo.');}
  return result;
}
export function personInput(body) {
  const result = { id: body.id || randomUUID(), name: text(body.name, 100), designation:text(body.designation||'',100), department: text(body.department || '', 100), photo_url:photoUrl(body.photo_url), offices:Array.isArray(body.offices)?[...new Set(body.offices)]:[], email: email(body.email), phone: phone(body.phone), is_poc: body.is_poc === true, is_fixed: body.is_fixed === true, active: body.active !== false };
  if(result.offices.some(value=>!offices.includes(value)))fail(400,'Select a valid office location.');
  if (!result.name) fail(400, 'A person needs a name.');
  if (!isUuid(result.id)) fail(400, 'Invalid person ID.');
  if (!result.is_poc && !result.is_fixed) fail(400, 'Choose POC, fixed recipient, or both.');
  if (result.is_fixed && !result.email && !result.phone) fail(400, 'A fixed recipient needs an email or WhatsApp number.');
  return result;
}
export const isUuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export function visitInput(body,context={}) {
  const name = text(body.name, 100), visitorEmail = email(body.email), visitorPhone = phone(body.phone);
  const purpose = text(body.purpose, 1000), other = text(body.other || '', 150);
  const pocIds = Array.isArray(body.pocIds) ? [...new Set(body.pocIds)] : [];
  if (!name || (!context.staff && (!visitorEmail || !visitorPhone)) || !purpose) fail(400, 'Complete your name, email, mobile number and visit purpose.');
  if (pocIds.length > 20 || pocIds.some(id => !isUuid(id))) fail(400, 'Invalid POC selection.');
  if (!pocIds.length && !other) fail(400, 'Select a person to meet or enter their name.');
  if (!isUuid(body.requestKey)) fail(400, 'Reload the form and try again.');
  if (body.website) fail(400, 'Unable to accept this submission.');
  const office = body.office || 'Pune';
  if(!offices.includes(office))fail(400,'Choose Pune, Kolkata or Delhi.');
  const registrationType=body.registrationType||'individual';
  if(!['individual','group'].includes(registrationType))fail(400,'Choose Individual or Group registration.');
  const raw=Array.isArray(body.members)?body.members:[];
  if(raw.length>19||registrationType==='individual'&&raw.length||registrationType==='group'&&!raw.length)fail(400,'A group needs 2–20 visitors, including the lead.');
  const members=raw.map(m=>({id:m.id,name:text(m.name,100)}));
  if(members.some(m=>!isUuid(m.id)||!m.name)||new Set(members.map(m=>m.id)).size!==members.length||members.some(m=>m.id===body.requestKey))fail(400,'Enter each companion name with a unique member ID.');
  return { name, email: visitorEmail, phone: visitorPhone, purpose, other, pocIds, requestKey: body.requestKey, whatsappConsent: body.whatsappConsent === true,
    office,company:text(body.company||'',150),designation:text(body.designation||'',100),registrationType,members,
    privacyConsent:body.privacyConsent===true,verificationProof:text(body.verificationProof||'',3000),unverifiedReason:text(body.unverifiedReason||'',300),
    ...(Object.hasOwn(body,'visitorCategory')||Object.hasOwn(body,'profileId')||Object.hasOwn(body,'scheduledAt')?flowInput(body,context):{}),photoIds:Array.isArray(body.photoIds)?body.photoIds:[] };

}
export const requestHash = input => createHash('sha256').update(JSON.stringify({ ...input, pocIds: [...input.pocIds].sort() })).digest('hex');

// Merge actual duplicate contacts transitively (email OR WhatsApp), but never merge by name.
export function approverGroups(selected, fixed) {
  const groups = [];
  for (const source of [...selected.map(p => ({ ...p, role: 'poc' })), ...fixed.map(p => ({ ...p, role: 'fixed' }))]) {
    const matches = groups.filter(g => (source.email && g.emails.has(source.email)) || (source.phone && g.phones.has(source.phone)) || g.ids.has(source.id));
    let group = matches[0];
    if (!group) { group = { name: source.name, ids: new Set(), emails: new Set(), phones: new Set(), roles: new Set() }; groups.push(group); }
    for (const other of matches.slice(1)) {
      for (const key of ['ids', 'emails', 'phones', 'roles']) for (const value of other[key]) group[key].add(value);
      groups.splice(groups.indexOf(other), 1);
    }
    group.ids.add(source.id); group.roles.add(source.role);
    if (source.email) group.emails.add(source.email);
    if (source.phone) group.phones.add(source.phone);
  }
  return groups.map(g => ({ id: randomUUID(), name: g.name, emails: [...g.emails], phones: [...g.phones], roles: [...g.roles] }));
}
export function nextStatus(approvals) {
  if (approvals.some(a => a.decision === 'approve')) return 'approved';
  if (approvals.length && approvals.every(a => a.decision === 'reject')) return 'rejected';
  return 'pending';
}
export const isHost = approval => approval.roles.includes('poc');
export function decisionState(approvals) {
  const hosts = approvals.filter(isHost);
  const hostResponded = hosts.some(a => a.decision !== 'pending');
  const hostStatus = nextStatus(hosts);
  return {status:hostStatus,isFinal:hostStatus!=='pending',source:hostResponded?'host':'none',hostResponded};
}
export function actionAccess(visit, approval) {
  if(visit.flow_version===2&&approval.stage==='arrival'){
   const open=visit.entry_state==='waiting_host'&&approval.roles.includes('poc')&&approval.decision==='pending';
   return {canRespond:open,blockedReason:open?'':'This arrival response is already recorded or you are not a selected host.'};
  }
  if (visit.is_final) return { canRespond:false, blockedReason:`This request was already ${visit.status} by ${visit.finalized_by}.` };
  if (!isHost(approval)) return {canRespond:false,blockedReason:'This is an informational notification. Only the person(s) selected for this visit can approve or reject.'};
  if (approval.decision !== 'pending') return { canRespond:false, blockedReason:`You already ${approval.decision === 'approve' ? 'approved' : 'rejected'} this request. Your response is recorded.` };
  return { canRespond:true, blockedReason:'' };
}
export function settingsInput(body) {
  const value = { ...defaults };
  for (const key of ['officeName', 'senderName', 'welcomeText', 'wifiName', 'wifiPassword', 'requestTemplate', 'arrivalTemplate', 'approvedTemplate', 'rejectedTemplate', 'welcomeTemplate', 'templateLanguage', 'phoneNumberId', 'graphVersion','bookingRequestTemplate','bookingAlertTemplate','entryPassTemplate','arrivalRequestTemplate','vipAlertTemplate']) value[key] = text(body[key] ?? value[key], key === 'welcomeText' ? 3000 : 200);
  for (const key of ['enabled', 'emailEnabled', 'whatsappEnabled', 'welcomeEnabled', 'selfiesRequired','visitFlowEnabled','visitWhatsappReady']) value[key] = body[key] === true;
  if(value.visitFlowEnabled&&!value.emailEnabled)fail(400,'The verified-entry flow requires email notifications.');
  if(value.visitWhatsappReady&&['bookingRequestTemplate','bookingAlertTemplate','entryPassTemplate','arrivalRequestTemplate','vipAlertTemplate'].some(k=>!/^[a-z0-9_]+$/.test(value[k])))fail(400,'Enter the approved visit-flow template names.');
  value.senderEmail = email(body.senderEmail); value.replyToEmail = email(body.replyToEmail);
  value.approvalHours = Number(body.approvalHours || 24);
  if (!Number.isInteger(value.approvalHours) || value.approvalHours < 1 || value.approvalHours > 72) fail(400, 'Approval links must expire within 1–72 hours.');
  value.companyLinks = (Array.isArray(body.companyLinks) ? body.companyLinks : []).slice(0, 10).map(link => {
    const label = text(link.label, 100), url = text(link.url, 1000);
    try { if (new URL(url).protocol !== 'https:') throw new Error(); } catch { fail(400, 'Company links must be valid HTTPS URLs.'); }
    return { label, url };
  });
  if (value.enabled && !value.emailEnabled && !value.whatsappEnabled) fail(400, 'Enable at least one notification channel.');
  if (value.enabled && value.emailEnabled && !value.senderEmail) fail(400, 'Enter the authorized sender email.');
  if (value.whatsappEnabled && (!/^v\d+\.\d+$/.test(value.graphVersion) || !/^\d+$/.test(value.phoneNumberId) || !/^[a-z]{2}(?:_[A-Z]{2})?$/.test(value.templateLanguage) || ['requestTemplate','arrivalTemplate','approvedTemplate','rejectedTemplate','welcomeTemplate'].some(k => !/^[a-z0-9_]+$/.test(value[k])))) fail(400, 'Check the WhatsApp Graph version, phone ID, language and template names.');
  return value;
}
export function filters(input) {
  const list=(value,label,max)=>{
    if(value==null||value==='')return [];
    let values=value;
    if(typeof values==='string'){try{values=JSON.parse(values);}catch{fail(400,`Invalid ${label} filter.`);}}
    if(!Array.isArray(values)||values.length>max||values.some(v=>typeof v!=='string'||!v.trim()||v.length>250))fail(400,`Invalid ${label} filter.`);
    return [...new Set(values.map(v=>v.trim()))];
  };
  const locations=list(input.offices,'office',3),attendance=list(input.attendance,'attendance',6);
  if(locations.some(v=>!offices.includes(v))||attendance.some(v=>!['onsite','out','entered','expected','waiting_host','missing'].includes(v)))fail(400,'Invalid office or attendance filter.');
  const statuses=list(input.statuses??(input.status?[input.status]:[]),'status',4),hosts=list(input.hosts,'host',20);
  const result = { from: input.from || '', to: input.to || '', statuses,hosts,offices:locations,attendance,search: String(input.search || '').slice(0, 100), poc: String(input.poc || '').slice(0, 100) };
  for (const key of ['from','to']) if (result[key] && (!/^\d{4}-\d{2}-\d{2}$/.test(result[key]) || !Number.isFinite(Date.parse(result[key])) || new Date(result[key]).toISOString().slice(0,10)!==result[key])) fail(400, 'Use valid dates.');
  if (result.from && result.to && result.from > result.to) fail(400, 'Start date must be on or before end date.');
  if (statuses.some(value=>!['pending','approved','rejected','awaiting_final'].includes(value))) fail(400, 'Invalid status filter.');
  return result;
}
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
export const sheetText = value => /^[=+\-@\t\r]/.test(String(value ?? '')) ? "'" + value : String(value ?? '');
