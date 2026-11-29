import React from 'react';
export default function VisitFlowSettings({form,set}){
 return <section className="settings-section"><h3>Desk verification and advance visits</h3>
 <label className="switch-row"><input type="checkbox" checked={!!form.visitFlowEnabled} onChange={e=>set('visitFlowEnabled',e.target.checked)}/><span><strong>Use verified entry for new registrations</strong><small>Booking approval, 15-day entry pass, desk arrival verification, then a fresh host decision before check-in.</small></span></label>
 <p className="small-text muted">Enable only after the rollout checks. VISIT_FLOW_READY must be configured on the server. Existing registrations retain their original controls.</p>
 <label className="check-label"><input type="checkbox" checked={!!form.visitWhatsappReady} onChange={e=>set('visitWhatsappReady',e.target.checked)}/> New visit-flow WhatsApp templates are approved and ready</label>
 <p>Booking requests, booking decisions and entry passes use WhatsApp when enabled. Hosts can also receive the actionable arrival approval request. Check-in confirmations, rescheduling and checkout updates use email. Exit codes are sent by email.</p>
 <div className="form-grid">{[['bookingRequestTemplate','Advance booking approval template'],['bookingAlertTemplate','Desk booking alert template'],['entryPassTemplate','15-day entry pass template'],['arrivalRequestTemplate','Host approval on actual arrival template'],['vipAlertTemplate','VIP visit information template']].map(([key,label])=><label className="field" key={key}><span>{label}</span><input value={form[key]||''} onChange={e=>set(key,e.target.value)}/></label>)}</div>
 </section>;
}
