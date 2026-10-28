import { randomUUID } from 'node:crypto';
import { escapeHtml as e, isHost } from './domain.js';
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
    dedupeKey: `${visit.id}:${kind}:${channel}:${recipient}:${kind==='outcome'?'v'+visit.decision_version:suffix}`, payload: {...body,_policy:'host_only',...(kind==='outcome'?{_decision:{status:visit.status,isFinal:visit.is_final,source:visit.decision_source}}:{})}
  });
  const wrapEmail = (to, subject, content) => ({ to, from: { email: settings.senderEmail, name: settings.senderName }, replyTo: settings.replyToEmail || settings.senderEmail, subject, html: `<div style="font-family:Verdana,Arial,sans-serif;color:#25272b;max-width:620px;margin:auto"><h2 style="color:#981922">${e(settings.officeName)}</h2>${content}<p style="color:#66707d;font-size:12px">Reference: ${e(visit.reference)}</p></div>` });
  const template = (to, name, params, buttons = []) => ({
    url: `https://graph.facebook.com/${settings.graphVersion}/${settings.phoneNumberId}/messages`,
    body: { messaging_product: 'whatsapp', to: to.replace(/^\+/, ''), type: 'template', template: { name, language: { code: settings.templateLanguage }, components: [
      { type: 'body', parameters: params.map(value => ({ type: 'text', text: flat(value) || 'Not provided' })) },
      ...buttons.map((payload, index) => ({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] }))
    ] } }
  });
  const summary = `<p><strong>${e(visit.visitor_name)}</strong> has checked in.</p><p><strong>Person(s) to meet:</strong> ${e(visit.requested_names.join('; '))}<br/><strong>Purpose:</strong> ${e(visit.purpose)}<br/><strong>Email:</strong> ${e(visit.email)}<br/><strong>Mobile:</strong> ${e(visit.phone)}</p>`;
  const reasons = approvals.filter(a => a.decision === 'reject' && isHost(a)).map(a => `${a.name}: ${a.reason}`).join('; ');
  if (kind === 'arrival') {
    for (const approval of approvals) {
      const host=isHost(approval);
      let content=summary+'<p>This is an informational arrival alert. Only the person(s) selected by the visitor can approve or reject. You will receive the final decision.</p>';
      if(host){
        const token=actionToken(approval,visit,env);
        content=summary+`<p><a style="display:inline-block;background:#16885d;color:white;padding:12px 18px;border-radius:6px;text-decoration:none" href="${e(linkFor(token,'approve',env))}">Approve request</a> <a style="display:inline-block;background:#b53d32;color:white;padding:12px 18px;border-radius:6px;text-decoration:none" href="${e(linkFor(token,'reject',env))}">Reject request</a></p><p>You are selected as a host for this visit. Any selected host can approve; all selected hosts must reject for final rejection. A rejection requires a reason. Links expire after ${settings.approvalHours} hours. Do not forward your personal action links.</p>`;
      }
      if (settings.emailEnabled) for (const to of approval.emails) add('email',to,{...wrapEmail(to,`Visitor arrival: ${visit.visitor_name} · ${visit.reference}`,content),_approvalRequest:host});
      const buttons=host?[`rms|approve|${approval.id}|${waSignature(approval.id,env.SESSION_SECRET)}`,`rms|reject|${approval.id}|${waSignature(approval.id,env.SESSION_SECRET)}`]:[];
      if (settings.whatsappEnabled) for (const to of approval.phones) add('whatsapp',to,{...template(to,host?settings.requestTemplate:settings.arrivalTemplate,[settings.officeName,visit.visitor_name,visit.requested_names.join('; '),visit.purpose,visit.phone,visit.reference],buttons),_approvalRequest:host});
    }
  } else if (kind === 'welcome') {
    const wifi = settings.wifiName ? `<p><strong>Guest Wi-Fi:</strong> ${e(settings.wifiName)}<br/><strong>Password:</strong> ${e(settings.wifiPassword)}</p>` : '';
    const links = settings.companyLinks.map(link => `<li><a href="${e(link.url)}">${e(link.label)}</a></li>`).join('');
    if (settings.emailEnabled) add('email', visit.email, wrapEmail(visit.email, `Welcome to ${settings.officeName}`, `<p>Hello ${e(visit.visitor_name)},</p><p>${e(settings.welcomeText).replace(/\n/g, '<br/>')}</p>${wifi}${links ? '<ul>' + links + '</ul>' : ''}<p>Your visit request is recorded. Approval is a separate update.</p>`));
    if (settings.whatsappEnabled && visit.whatsapp_consent) add('whatsapp', visit.phone, template(visit.phone, settings.welcomeTemplate, [visit.visitor_name, settings.officeName, settings.welcomeText, settings.wifiName || 'Ask your host', settings.wifiPassword || 'Ask your host', settings.companyLinks.map(l => `${l.label}: ${l.url}`).join('; ') || 'Ask your host', visit.reference]));
  } else if (kind === 'outcome') {
    const approved = visit.status === 'approved';
    const content = `<p>The visit for <strong>${e(visit.visitor_name)}</strong> is <strong>${e(visit.status)}</strong>.</p><p><strong>Host response by:</strong> ${e(visit.finalized_by)}</p>${approved ? '' : '<p><strong>Reasons:</strong> ' + e(reasons) + '</p>'}`;
    const fixed=approvals.filter(a=>a.roles.includes('fixed'));
    const recipients = new Set([visit.email, ...fixed.flatMap(a => a.emails)]);
    if (settings.emailEnabled) for (const to of recipients) add('email',to,wrapEmail(to,`Visit ${visit.status}: ${visit.reference}`,content));
    const phones = new Set(fixed.flatMap(a => a.phones));
    if (visit.whatsapp_consent) phones.add(visit.phone);
    if (settings.whatsappEnabled) for (const to of phones) add('whatsapp',to,template(to,approved?settings.approvedTemplate:settings.rejectedTemplate,approved?[visit.visitor_name,settings.officeName,visit.reference,visit.finalized_by]:[visit.visitor_name,settings.officeName,visit.reference,reasons]));
  }
  return jobs;
}
export function rejectionPrompt(approval, visit, env) {
  return { message: `Please enter a reason to reject visitor request ${visit.reference}: ${linkFor(actionToken(approval, visit, env), 'reject', env)}` };
}
