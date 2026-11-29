import React from 'react';
export default function VisitFlowSettings({form,set}){
 return <section className="settings-section"><h3>Desk verification and advance visits</h3>
 <label className="switch-row"><input type="checkbox" checked={!!form.visitFlowEnabled} onChange={e=>set('visitFlowEnabled',e.target.checked)}/><span><strong>Use verified entry for new registrations</strong><small>Booking approval, 15-day entry pass, desk arrival verification, then a fresh host decision before check-in.</small></span></label>
 <p className="small-text muted">Enable only after the rollout checks. VISIT_FLOW_READY must be configured on the server. Existing registrations retain their original controls.</p>
 <p>Advance booking requests and VIP information use email. When a regular guest reaches reception, host requests and fixed-recipient alerts reuse the existing WhatsApp templates configured above. Booking decisions and optional welcome messages also reuse your existing templates. Schedule changes, entry confirmations, exit codes and checkout confirmations use email.</p>
 <label className="field"><span>Entry-pass WhatsApp template</span><input value={form.entryPassTemplate||''} onChange={e=>set('entryPassTemplate',e.target.value)}/></label>
 <label className="check-label"><input type="checkbox" checked={!!form.visitWhatsappReady} onChange={e=>set('visitWhatsappReady',e.target.checked)}/> Entry-pass WhatsApp template is approved and ready</label>
 <p className="small-text muted">Only the entry pass needs a new template. Until this switch is on, entry passes are sent by email; your existing WhatsApp templates still work when WhatsApp notifications are enabled. The five-minute phone-verification template is unchanged.</p>
 </section>;
}
