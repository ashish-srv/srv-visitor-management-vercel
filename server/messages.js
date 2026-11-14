import { randomUUID } from 'node:crypto';
import { escapeHtml as e, isHost } from './domain.js';
import {checkoutLink} from './operations.js';
import { sign, waSignature } from './security.js';

const flat = value => String(value || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 1000);
export function actionToken(approval, visit, env) {
  return sign({ purpose: 'approval', visitId: visit.id, approverId: approval.id, exp: new Date(approval.token_expires_at).getTime() }, env.SESSION_SECRET);
}
function linkFor(token, action, env) {
  return env.APP_URL.replace(/\/$/, '') + '/respond#' + new URLSearchParams({ token, action });
}
export function makeJobs(visit, approvals, settings, kind, env) {
  const jobs = [];
  const add = (channel, recipient, body, suffix = '') => jobs.push({
    id: randomUUID(), visitId: visit.id, kind, channel, recipient,
    dedupeKey: `${visit.id}:${kind}:${channel}:${recipient}:${kind==='outcome'?'v'+visit.decision_version:kind==='checkout'?visit.checkout.eventId:suffix}`, payload: {...body,_policy:'host_only',...(kind==='outcome'?{_decision:{status:visit.status,isFinal:visit.is_final,source:visit.decision_source}}:{})}
  });
  const wrapEmail = (to, subject, content) => ({ to, from: { email: settings.senderEmail, name: settings.senderName }, replyTo: settings.replyToEmail || settings.senderEmail, subject, html: `<div style="font-family:Verdana,Arial,sans-serif;color:#25272b;max-width:620px;margin:auto"><h2 style="color:#981922">${e(settings.officeName)}</h2>${content}<p style="color:#66707d;font-size:12px">Reference: ${e(visit.reference)}</p></div>` });
  const template = (to, name, params, buttons = []) => ({
    url: `https://graph.facebook.com/${settings.graphVersion}/${settings.phoneNumberId}/messages`,
    body: { messaging_product: 'whatsapp', to: to.replace(/^\+/, ''), type: 'template', template: { name, language: { code: settings.templateLanguage }, components: [
      { type: 'body', parameters: params.map(value => ({ type: 'text', text: flat(value) || 'Not provided' })) },
      ...buttons.map((payload, index) => ({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] }))
    ] } }
  });
  const summary = `<p><strong>${e(visit.visitor_name)}</strong> has checked in${visit.office_location?' at our '+e(visit.office_location)+' office':''}.</p><p><strong>Person(s) to meet:</strong> ${e(visit.requested_names.join('; '))}<br/><strong>Company:</strong> ${e(visit.company||'Not provided')}<br/><strong>Designation:</strong> ${e(visit.designation||'Not provided')}<br/><strong>Visitors:</strong> ${e(visit.group_size||1)}<br/><strong>Phone:</strong> ${e(visit.verification_status||'unverified')}<br/><strong>Purpose:</strong> ${e(visit.purpose)}<br/><strong>Email:</strong> ${e(visit.email)}<br/><strong>Mobile:</strong> ${e(visit.phone)}</p>`;
  const reasons = approvals.filter(a => a.decision === 'reject' && isHost(a)).map(a => `${a.name}: ${a.reason}`).join('; ');
  if (kind === 'arrival') {
    for (const approval of approvals) {
      const host=isHost(approval);
      let content=summary+'<p>This is an informational arrival alert. Only the person(s) selected by the visitor can approve or reject. You will receive the final decision.</p>';
      if(host){
        const token=actionToken(approval,visit,env);
        content=summary+`<p><a style="display:inline-block;background:#16885d;color:white;padding:12px 18px;border-radius:6px;text-decoration:none" href="${e(linkFor(token,'approve',env))}">Approve request</a> <a style="display:inline-block;background:#b53d32;color:white;padding:12px 18px;border-radius:6px;text-decoration:none" href="${e(linkFor(token,'reject',env))}">Reject request</a></p><p>You are selected as a host for this visit. Any selected host can approve; all selected hosts must reject for final rejection. A rejection requires a reason. Links expire after ${settings.approvalHours} hours. Do not forward your personal action links.</p><p>When the visitor leaves, <a href="${e(checkoutLink(approval,visit,env))}">record their departure</a>. Opening this link does not check anyone out.</p>`;
      }
      if (settings.emailEnabled) for (const to of approval.emails) add('email',to,{...wrapEmail(to,`Visitor arrival: ${visit.visitor_name} · ${visit.reference}`,content),_approvalRequest:host});
      const buttons=host?[`rms|approve|${approval.id}|${waSignature(approval.id,env.SESSION_SECRET)}`,`rms|reject|${approval.id}|${waSignature(approval.id,env.SESSION_SECRET)}`]:[];
      if (settings.whatsappEnabled) for (const to of approval.phones) add('whatsapp',to,{...template(to,host?settings.requestTemplate:settings.arrivalTemplate,[settings.officeName,visit.visitor_name,visit.requested_names.join('; '),visit.purpose,visit.phone,visit.reference],buttons),_approvalRequest:host});
    }
  } else if (kind === 'welcome') {
    const wifi = settings.wifiName ? `<p><strong>Guest Wi-Fi:</strong> ${e(settings.wifiName)}<br/><strong>Password:</strong> ${e(settings.wifiPassword)}</p>` : '';
    const links = settings.companyLinks.map(link => `<li><a href="${e(link.url)}">${e(link.label)}</a></li>`).join('');
    if (settings.emailEnabled) add('email', visit.email, wrapEmail(visit.email, `Welcome to ${settings.officeName}`, `<p>Hi ${e(visit.visitor_name)},</p><p>Welcome to ${e(settings.officeName)}!</p><p>Thank you for registering your visit${visit.office_location?' to our '+e(visit.office_location)+' office':''}. We’ve informed ${e(visit.requested_names.join('; '))} that you’re here.</p><p>Please make yourself comfortable at reception while your host reviews the request. We’ll update you as soon as they respond.</p><p>${e(settings.welcomeText).replace(/\n/g, '<br/>')}</p>${wifi}${links ? '<ul>' + links + '</ul>' : ''}<p>If you need any assistance, our reception team will be happy to help.</p><p>Warm regards,<br/>SRV Media</p>`));
    if (settings.whatsappEnabled && visit.whatsapp_consent) add('whatsapp', visit.phone, template(visit.phone, settings.welcomeTemplate, [visit.visitor_name, settings.officeName, settings.welcomeText, settings.wifiName || 'Ask your host', settings.wifiPassword || 'Ask your host', settings.companyLinks.map(l => `${l.label}: ${l.url}`).join('; ') || 'Ask your host', visit.reference]));
  } else if (kind === 'outcome') {
    const approved = visit.status === 'approved';
    const content = approved?`<p>Hi ${e(visit.visitor_name)},</p><p>Your visit${visit.office_location?' to our '+e(visit.office_location)+' office':''} has been <strong>approved</strong>. We’re pleased to welcome you!</p><p><strong>Person(s) to meet:</strong> ${e(visit.requested_names.join('; '))}<br/><strong>Approved by:</strong> ${e(visit.finalized_by)}<br/><strong>Number of visitors:</strong> ${e(visit.group_size||1)}</p><p>Please follow the reception team’s directions to meet your host.</p><p>We hope you have a pleasant visit.</p><p>Warm regards,<br/>SRV Media</p>`:`<p>Hi ${e(visit.visitor_name)},</p><p>The visit for <strong>${e(visit.visitor_name)}</strong> is <strong>${e(visit.status)}</strong>.</p><p><strong>Host response by:</strong> ${e(visit.finalized_by)}</p>${approved ? '' : '<p><strong>Reasons:</strong> ' + e(reasons) + '</p>'}<p>Please contact your host if you would like to arrange another time.</p><p>Warm regards,<br/>SRV Media</p>`;
    const fixed=approvals.filter(a=>a.roles.includes('fixed'));
    const recipients = new Set([visit.email, ...fixed.flatMap(a => a.emails)]);
    if (settings.emailEnabled) for (const to of recipients) add('email',to,wrapEmail(to,`Visit ${visit.status}: ${visit.reference}`,content));
    const phones = new Set(fixed.flatMap(a => a.phones));
    if (visit.whatsapp_consent) phones.add(visit.phone);
    if (settings.whatsappEnabled) for (const to of phones) add('whatsapp',to,template(to,approved?settings.approvedTemplate:settings.rejectedTemplate,approved?[visit.visitor_name,settings.officeName,visit.reference,visit.finalized_by]:[visit.visitor_name,settings.officeName,visit.reference,reasons]));
  } else if(kind==='checkout_request'){
    if(settings.emailEnabled)for(const a of approvals.filter(isHost))for(const to of a.emails)add('email',to,wrapEmail(to,`Record visitor departure: ${visit.reference}`,`${summary}<p>Please confirm when the visitor or group leaves. You can record individual members or everyone together.</p><p><a href="${e(checkoutLink(a,visit,env))}">Mark visitor(s) out</a></p><p>The first confirmed departure is retained with the name of the person who recorded it. Other links will show that confirmation.</p>`));
  }else if(kind==='checkout'){
    const event=visit.checkout,content=`<p>Departure recorded${visit.office_location?' at our '+e(visit.office_location)+' office':''}.</p><p><strong>Visitor(s):</strong> ${e(event.members.map(m=>m.name).join('; '))}<br/><strong>Recorded by:</strong> ${e(event.actor)}<br/><strong>Departure:</strong> ${e(new Date(event.departureAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}))} IST</p><p>SRV Media</p>`;
    const recipients=new Set(approvals.flatMap(a=>a.emails));
    if(settings.emailEnabled)for(const to of recipients)add('email',to,wrapEmail(to,`Visitor departure: ${visit.reference}`,content));
  }

  return jobs;
}
export function rejectionPrompt(approval, visit, env) {
  return { message: `Please enter a reason to reject visitor request ${visit.reference}: ${linkFor(actionToken(approval, visit, env), 'reject', env)}` };
}
