import {makeVisitFlowStore} from './visit-flow-store.js';
import { randomUUID } from 'node:crypto';
import { defaults, fail, requestHash, approverGroups, decisionState, actionAccess, filters, hostLabel, hostAtOffice } from './domain.js';
import {prepareHostRows,validatePreparedRows,importBaseline,importDigest} from './host-import.js';
import { makeJobs } from './messages.js';
import {setupStatus} from './setup.js';
import {createGoogleStorage} from './google-storage.js';
import {makePhoneStore} from './phone-verification.js';
import {registerMembers,makeOperationsStore,mirrorVisit,checkoutLink} from './operations.js';
import {makeUserStore} from './users.js';

const json = value => JSON.stringify(value);
const first = result => result.rows[0];
const visitColumns = 'id,reference,created_at,visitor_name,email,phone,purpose,requested_names,whatsapp_consent,status,finalized_at,finalized_by,is_final,decision_source,host_responded,decision_version,office_location,company,designation,registration_type,group_size,verification_status,privacy_consent,registered_by,phone_verified_at,flow_version,profile_id,visitor_category,scheduled_at,original_scheduled_at,schedule_version,entry_state,entry_verified_at,entry_verified_by,entered_at,entry_decided_at,entry_decided_by';
function whereFilters(f, offset = 0) {
  const params = [], clauses = [];
  const add = (sql, value) => { params.push(value); clauses.push(sql.replace('?', '$' + (params.length + offset))); };
  if(f.offices?.length)add('office_location=ANY(?::text[])',f.offices);
  if(f.attendance?.length){
   const rules={
    onsite:"EXISTS(SELECT 1 FROM visit_members m WHERE m.visit_id=visits.id AND m.checked_in_at IS NOT NULL AND m.checked_out_at IS NULL)",
    out:"EXISTS(SELECT 1 FROM visit_members m WHERE m.visit_id=visits.id AND m.checked_in_at IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM visit_members m WHERE m.visit_id=visits.id AND m.checked_out_at IS NULL)",
    entered:"(flow_version=1 OR entered_at IS NOT NULL)",
    expected:"entry_state='expected'",
    waiting_host:"entry_state='waiting_host'",
    missing:"entry_state='checked_in' AND (entered_at AT TIME ZONE 'Asia/Kolkata')::date<(now() AT TIME ZONE 'Asia/Kolkata')::date"
   };
   clauses.push('('+f.attendance.map(value=>'('+rules[value]+')').join(' OR ')+')');
  }
  if (f.from) add("coalesce(entered_at,scheduled_at,created_at) >= (?::date::timestamp AT TIME ZONE 'Asia/Kolkata')", f.from);
  if (f.to) add("coalesce(entered_at,scheduled_at,created_at) < ((?::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')", f.to);
  if (f.statuses.includes('awaiting_final')) {
    add("(NOT is_final OR entry_state='waiting_host' OR status=ANY(?::text[]))", f.statuses.filter(status=>status!=='awaiting_final'));
  } else if (f.statuses.length) {
    add('status=ANY(?::text[])', f.statuses);
  }
  if (f.hosts.length) add('requested_names && ?::text[]', f.hosts);
  if (f.search) add("concat_ws(' ',visitor_name,email,phone,reference,purpose) ILIKE ?", '%' + f.search.replace(/[\\%_]/g, '\\$&') + '%');
  if (f.poc) add('array_to_string(requested_names,\'; \') ILIKE ?', '%' + f.poc.replace(/[\\%_]/g, '\\$&') + '%');
  return { sql: clauses.length ? clauses.join(' AND ') : 'true', params };
}

export function makeStore(db, env) {
  const query = (sql, params) => db.query(sql, params);
  const writePerson=(client,p)=>client.query(`INSERT INTO people(id,name,designation,department,email,phone,photo_url,is_poc,is_fixed,active,offices) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO UPDATE SET name=excluded.name,designation=excluded.designation,department=excluded.department,email=excluded.email,phone=excluded.phone,photo_url=excluded.photo_url,is_poc=excluded.is_poc,is_fixed=excluded.is_fixed,active=excluded.active,offices=excluded.offices`,[p.id,p.name,p.designation,p.department,p.email,p.phone,p.photo_url,p.is_poc,p.is_fixed,p.active,p.offices||[]]);
  const audit = async (client, visitId, actor, action, channel, detail = {}) => client.query('INSERT INTO audit(id,visit_id,actor,action,channel,detail) VALUES($1,$2,$3,$4,$5,$6::jsonb)', [randomUUID(), visitId, actor, action, channel, json(detail)]);
  const queue = async (client, visit, approvals, settings, kind) => {
    for (const job of makeJobs(visit, approvals, settings, kind, env)) await client.query('INSERT INTO jobs(id,visit_id,dedupe_key,channel,kind,recipient,payload) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(dedupe_key) DO NOTHING', [job.id, job.visitId, job.dedupeKey, job.channel, job.kind, job.recipient, json(job.payload)]);
  };
  const settings = async () => ({ ...defaults, ...(first(await query('SELECT value FROM settings WHERE id=true'))?.value || {}) });
  async function arrivalsReady(s, people) {
    const issue=setupStatus(env).registrationIssues[0];if(issue)fail(503,issue.message);
    if (!people.some(p => p.active && p.is_fixed && ((s.emailEnabled && p.email) || (s.whatsappEnabled && p.phone)))) fail(400, 'Add at least one active fixed recipient reachable through an enabled channel.');
  }
  const flow=makeVisitFlowStore(db,env,{audit,settings,arrivalsReady});
  return {
    ...flow,
    settings,
    googleStorage:createGoogleStorage(db,env),
    ...makeOperationsStore(db,env,audit,queue),
    ...makePhoneStore(db,env),
    ...makeUserStore(db),
    async whatsappContext(id) {
      const approval = first(await query('SELECT * FROM approvals WHERE id=$1',[id]));
      if (!approval) fail(410,'This request no longer exists.');
      const visit = first(await query('SELECT * FROM visits WHERE id=$1',[approval.visit_id]));
      if (!visit) fail(410,'This request no longer exists.');
      return { approval, visit };
    },
    people: async () => (await query('SELECT * FROM people ORDER BY name,department')).rows,
    async filterOptions(){
      const rows=(await query('SELECT DISTINCT unnest(requested_names) AS name FROM visits ORDER BY name LIMIT 5000')).rows;
      const current=(await query('SELECT name,designation FROM people WHERE is_poc=true')).rows;
      return {hosts:[...new Set([...rows.map(r=>r.name),...current.map(hostLabel)])].sort((a,b)=>a.localeCompare(b))};
    },
    async previewHostImport(raw){
      const people=(await query('SELECT * FROM people')).rows,result=prepareHostRows(raw,people);
      return {...result,hash:importDigest(result.rows),baseline:importBaseline(people,result.rows.filter(p=>p.action==='update').map(p=>p.id))};
    },
    async importHosts(rows,preview,actor='Administrator'){
      const prepared=validatePreparedRows(rows);
      if(importDigest(prepared)!==preview.hash)fail(409,'The import changed. Preview the file again.');
      return db.transaction(async client=>{
        await client.query('SELECT id FROM settings WHERE id=true FOR UPDATE');
        const current=(await client.query('SELECT * FROM people')).rows;
        if(importBaseline(current,prepared.filter(p=>p.action==='update').map(p=>p.id))!==preview.baseline)fail(409,'One of these host records changed. Preview the upload again.');
        for(const p of prepared){
          if(!['create','update'].includes(p.action)||!p.is_poc)fail(400,'Invalid host import.');
          if(p.action==='create'&&current.some(c=>c.id===p.id))fail(409,'A new ID is already present. Preview again.');
          if(p.action==='update'&&!current.some(c=>c.id===p.id))fail(409,'A host was removed. Preview again.');
        }
        const changed=new Set(prepared.map(p=>p.id)),merged=[...current.filter(p=>!changed.has(p.id)),...prepared];
        const s={...defaults,...first(await client.query('SELECT value FROM settings WHERE id=true')).value};
        if(s.enabled)await arrivalsReady(s,merged);
        for(const p of prepared){await writePerson(client,p);await audit(client,null,actor,'host_bulk_'+p.action,'app',{personId:p.id,name:p.name});}
        return{created:prepared.filter(p=>p.action==='create').length,updated:prepared.filter(p=>p.action==='update').length};
      });
    },
    async savePhoto(id,url,actor='Administrator'){
      return db.transaction(async client=>{
        await client.query('SELECT id FROM settings WHERE id=true FOR UPDATE');
        const row=first(await client.query('UPDATE people SET photo_url=$1 WHERE id=$2 RETURNING *',[url,id]));
        if(!row)fail(404,'Host not found.');
        await audit(client,null,actor,url?'host_photo_saved':'host_photo_removed','app',{personId:id});return row;
      });
    },
    async photoInUse(url){return Number(first(await query('SELECT count(*) FROM people WHERE photo_url=$1',[url])).count)>0;},
    async rateLimit(bucket, maximum, seconds) {
      const row = first(await query(`INSERT INTO rate_limits(bucket,hits,expires_at) VALUES($1,1,now()+($2::int * interval '1 second')) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN rate_limits.expires_at<now() THEN 1 ELSE rate_limits.hits+1 END, expires_at=CASE WHEN rate_limits.expires_at<now() THEN excluded.expires_at ELSE rate_limits.expires_at END RETURNING hits`, [bucket, seconds]));
      if (row.hits > maximum) fail(429, 'Too many attempts. Please wait and try again.');
    },
    async saveSettings(value,actor='Administrator') {
      await db.transaction(async client => {
        await client.query('SELECT id FROM settings WHERE id=true FOR UPDATE');
        if (value.enabled) await arrivalsReady(value,(await client.query('SELECT * FROM people')).rows);
        await client.query('UPDATE settings SET value=$1::jsonb,updated_at=now() WHERE id=true', [json(value)]);
        await audit(client, null, actor, 'settings_updated', 'app', { enabled: value.enabled });
      });
      return value;
    },
    async savePerson(p,actor='Administrator') {
      await db.transaction(async client => {
        // Prevent changing the recipient directory between readiness validation and a submission.
        await client.query('SELECT id FROM settings WHERE id=true FOR UPDATE');
        const s = { ...defaults, ...first(await client.query('SELECT value FROM settings WHERE id=true')).value };
        const others = (await client.query('SELECT * FROM people WHERE id<>$1', [p.id])).rows;
        if (s.enabled) await arrivalsReady(s, [...others, p]);
        await writePerson(client,p);
        await audit(client, null, actor, 'person_saved', 'app', { personId: p.id, name: p.name, active: p.active });
      });
      return p;
    },
    async createVisit(input,context={}) {
      if((await settings()).visitFlowEnabled)return flow.createBooking(input,context);
      return db.transaction(async client => {
        // The transaction lock serializes duplicate submissions without creating duplicate jobs.
        await client.query('SELECT id FROM settings WHERE id=true FOR UPDATE');
        const hash = requestHash(input);
        const previous = first(await client.query(`SELECT ${visitColumns},request_hash FROM visits WHERE request_key=$1`, [input.requestKey]));
        if (previous) { if (previous.request_hash !== hash) fail(409, 'This submission key was already used. Start another visit.'); return { reference: previous.reference, status: previous.status, isFinal:previous.is_final, repeated: true }; }
        const s = { ...defaults, ...first(await client.query('SELECT value FROM settings WHERE id=true')).value };
        if (!s.enabled) fail(503, 'Visitor registration is not open yet. Please contact your host.');
        if(input.visitorCategory==='vip')fail(503,'Enable verified entry before registering VIP visits.');
        const people = (await client.query('SELECT * FROM people WHERE active=true')).rows;
        await arrivalsReady(s, people);
        const selected = input.pocIds.map(id => people.find(p => p.id === id && p.is_poc));
        if(selected.some(p=>p&&!hostAtOffice(p,input.office)))fail(400,'Select hosts from the office you are visiting.');
        if (selected.some(p => !p)) fail(409, 'The POC list changed. Reload the form and select again.');
        const groups = approverGroups(selected, people.filter(p => p.is_fixed));
        const id = randomUUID(), reference = 'VIS-' + input.requestKey.replaceAll('-','').slice(0,12).toUpperCase();
        const visit = first(await client.query(`INSERT INTO visits(id,reference,request_key,request_hash,visitor_name,email,phone,purpose,requested_names,whatsapp_consent,settings_snapshot,office_location,company,designation,registration_type,group_size,privacy_consent,visitor_category) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17,$18) RETURNING *`, [id,reference,input.requestKey,hash,input.name,input.email,input.phone,input.purpose,[...selected.map(hostLabel), ...(input.other ? [input.other] : [])],input.whatsappConsent,json(s),input.office,input.company,input.designation,input.registrationType,1+input.members.length,input.privacyConsent,input.visitorCategory==='service'?'service':'regular']));
        visit.verification_status=await registerMembers(client,visit,input,{...context,selfiesRequired:s.selfiesRequired},env)?'verified':'unverified';
        const expires = new Date(Date.now() + s.approvalHours * 3600000).toISOString();
        const approvals = [];
        for (const group of groups) approvals.push(first(await client.query('INSERT INTO approvals(id,visit_id,name,emails,phones,roles,token_expires_at) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *', [group.id,id,group.name,group.emails,group.phones,group.roles,expires])));
        await audit(client,id,input.name,'visitor_checked_in','form',{ requestedNames: visit.requested_names, whatsappConsent: input.whatsappConsent,privacyConsent:input.privacyConsent,office:input.office,people:1+input.members.length,category:visit.visitor_category,verification:visit.verification_status,unverifiedReason:input.unverifiedReason,registeredBy:context.actor||'Guest' });
        await queue(client,visit,approvals,s,'arrival');
        if (s.welcomeEnabled) await queue(client,visit,approvals,s,'welcome');
        return { reference, status: 'pending' };
      });
    },
    async actionView(claim) {
      if((await flow.getVisit(claim.visitId)).flow_version===2)return flow.viewFlowApproval(claim);
      const visit = first(await query(`SELECT ${visitColumns} FROM visits WHERE id=$1`, [claim.visitId]));
      const approval = first(await query('SELECT * FROM approvals WHERE id=$1 AND visit_id=$2', [claim.approverId, claim.visitId]));
      if (!visit || !approval) fail(410, 'This request no longer exists.');
      const reasons = (await query("SELECT name,reason FROM approvals WHERE visit_id=$1 AND decision='reject' AND (('poc'=ANY(roles))=$2) ORDER BY decided_at",[visit.id,visit.decision_source==='host'])).rows;
      return { visit, approval: { name: approval.name, roles:approval.roles, decision: approval.decision, reason: approval.reason, decided_at: approval.decided_at }, reasons, checkoutUrl:approval.roles.includes('poc')?checkoutLink(approval,visit,env):'', ...actionAccess(visit,approval) };
    },
    async decide(claim, decision, reason, channel, senderPhone) {
      if((await flow.getVisit(claim.visitId)).flow_version===2)return flow.decideFlow(claim,decision,reason,channel,senderPhone);
      if (!['approve','reject'].includes(decision)) fail(400,'Choose approve or reject.');
      return db.transaction(async client => {
        const visit = first(await client.query('SELECT * FROM visits WHERE id=$1 FOR UPDATE',[claim.visitId]));
        const approval = first(await client.query('SELECT * FROM approvals WHERE id=$1 AND visit_id=$2 FOR UPDATE',[claim.approverId,claim.visitId]));
        if (!visit || !approval) fail(410,'This request no longer exists.');
        if (senderPhone && !approval.phones.includes(senderPhone)) fail(403,'This WhatsApp number is not an approver for this link.');
        const access=actionAccess(visit,approval);
        if (!access.canRespond) {
          await audit(client,visit.id,approval.name,'decision_change_blocked',channel,{ attemptedDecision:decision,currentStatus:visit.status,source:visit.decision_source,reason:access.blockedReason });
          return { status:visit.status,isFinal:visit.is_final,source:visit.decision_source,finalizedBy:visit.finalized_by,finalizedAt:visit.finalized_at,already:true,message:access.blockedReason };
        }
        if (new Date(approval.token_expires_at).getTime() < Date.now()) fail(410,'This approval link has expired.');
        if (decision === 'reject' && (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 1000)) fail(400,'Give a reason of 5–1000 characters.');
        await client.query('UPDATE approvals SET decision=$1,reason=$2,decided_at=now(),channel=$3 WHERE id=$4',[decision,decision === 'reject' ? reason.trim() : '',channel,approval.id]);
        await audit(client,visit.id,approval.name,decision === 'approve' ? 'approval_recorded' : 'rejection_recorded',channel,{ reason: decision === 'reject' ? reason.trim() : '', approverId: approval.id });
        const approvals = (await client.query('SELECT * FROM approvals WHERE visit_id=$1',[visit.id])).rows;
        const state=decisionState(approvals);
        const visibleChange=state.status!=='pending'&&(state.status!==visit.status||state.isFinal!==visit.is_final||state.source!==visit.decision_source);
        const actor=visibleChange||state.status==='pending'?approval.name:visit.finalized_by;
        const updated=first(await client.query('UPDATE visits SET status=$1,is_final=$2,decision_source=$3,host_responded=$4,decision_version=decision_version+1,finalized_at=CASE WHEN $1=\'pending\' THEN NULL WHEN $7::boolean THEN now() ELSE finalized_at END,finalized_by=$5 WHERE id=$6 RETURNING *',[state.status,state.isFinal,state.source,state.hostResponded,actor,visit.id,visibleChange]));
        await mirrorVisit(client,visit.id);
        if(visibleChange){
          await audit(client,visit.id,approval.name,'visit_'+state.status,channel,{previousStatus:visit.status,previousSource:visit.decision_source,previousActor:visit.finalized_by,status:state.status,source:'host',isFinal:true});
          // Unsent stale outcomes must not be delivered after the higher-priority update.
          await client.query("UPDATE jobs SET status='cancelled',updated_at=now() WHERE visit_id=$1 AND kind='outcome' AND status IN('pending','failed')",[visit.id]);
          if(state.isFinal)await client.query("UPDATE jobs SET status='cancelled',updated_at=now() WHERE visit_id=$1 AND kind='arrival' AND status IN('pending','failed') AND payload->>'_approvalRequest'='true'",[visit.id]);
          await queue(client,updated,approvals,visit.settings_snapshot,'outcome');
          if(state.status==='approved')await queue(client,updated,approvals,visit.settings_snapshot,'checkout_request');
        }
        return {status:state.status,isFinal:state.isFinal,source:state.source,finalizedBy:updated.finalized_by,finalizedAt:updated.finalized_at,message:state.isFinal?'Your host decision is recorded. The fixed recipients and visitor will receive the final update.':'Your response is recorded. Any selected host can approve; all selected hosts must reject.'};
      });
    },
    async list(rawFilters, page = 1, all = false) {
      const f = filters(rawFilters), clause = whereFilters(f);
      const total = Number(first(await query(`SELECT count(*) FROM visits WHERE ${clause.sql}`,clause.params)).count);
      if (all && total > 5000) fail(400,'More than 5,000 records match. Choose a narrower date range.');
      const offset = Math.max(0,Math.min(100000,Number(page) - 1 || 0)) * 50;
      const rows = (await query(`
        SELECT v.*, departures.onsite_count, departures.onsite_names
        FROM (
          SELECT ${visitColumns} FROM visits WHERE ${clause.sql}
          ORDER BY created_at DESC,id DESC
          LIMIT ${all ? 5000 : 50} OFFSET ${all ? 0 : offset}
        ) v
        CROSS JOIN LATERAL (
          SELECT count(*)::int AS onsite_count,
            coalesce(array_agg(name ORDER BY is_lead DESC,name,id),'{}'::text[]) AS onsite_names
          FROM visit_members WHERE visit_id=v.id AND checked_in_at IS NOT NULL AND checked_out_at IS NULL
        ) departures
        ORDER BY v.created_at DESC,v.id DESC`,clause.params)).rows;
      return { rows, total };
    },
    async detail(id) {
      const visit = first(await query(`SELECT ${visitColumns} FROM visits WHERE id=$1`,[id]));
      if (!visit) fail(404,'Visit not found.');
      return {
        visit,
        members:(await query('SELECT id,name,is_lead,drive_file_id<>\'\' AS has_photo,checked_in_at,checked_out_at,checkout_recorded_at,checked_out_by,checkout_channel FROM visit_members WHERE visit_id=$1 ORDER BY is_lead DESC,name',[id])).rows,
        approvals: (await query('SELECT id,name,emails,phones,roles,stage,decision,reason,decided_at,channel,token_expires_at FROM approvals WHERE visit_id=$1 ORDER BY name',[id])).rows,
        audit: (await query('SELECT at,actor,action,channel,detail FROM audit WHERE visit_id=$1 ORDER BY at',[id])).rows,
        jobs: (await query('SELECT id,channel,kind,recipient,status,attempts,provider_id,error,updated_at FROM jobs WHERE visit_id=$1 ORDER BY updated_at',[id])).rows
      };
    },
    async exportAudit(ids) {
      if(!ids.length)return [];
      const rows=(await query('SELECT v.reference,a.at,a.actor,a.action,a.channel,a.detail FROM audit a JOIN visits v ON v.id=a.visit_id WHERE v.id=ANY($1::uuid[]) ORDER BY v.created_at,a.at LIMIT 50001',[ids])).rows;
      if(rows.length>50000)fail(400,'More than 50,000 audit entries match. Choose a smaller reporting range.');
      return rows;
    },
    async stats(raw={}) {
      const f=filters(raw),clause=whereFilters({...f,from:'',to:'',statuses:[],hosts:[],search:'',poc:'',attendance:[]});
      return first(await query(`SELECT to_char(now() AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS date_ist,
       count(*)::int AS total, count(*) FILTER(WHERE NOT is_final OR entry_state='waiting_host')::int AS pending,
       count(*) FILTER(WHERE status='approved')::int AS approved,count(*) FILTER(WHERE status='rejected')::int AS rejected,
       coalesce(sum(group_size) FILTER(WHERE flow_version=1 OR entered_at IS NOT NULL),0)::int AS total_people,
       coalesce(sum(group_size) FILTER(WHERE (flow_version=1 OR entered_at IS NOT NULL) AND date_trunc('year',coalesce(entered_at,created_at) AT TIME ZONE 'Asia/Kolkata')=date_trunc('year',now() AT TIME ZONE 'Asia/Kolkata')),0)::int AS year_people,
       coalesce(sum(group_size) FILTER(WHERE (flow_version=1 OR entered_at IS NOT NULL) AND (coalesce(entered_at,created_at) AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date),0)::int AS today,
       (SELECT count(*)::int FROM visit_members m JOIN visits v ON v.id=m.visit_id WHERE m.checked_in_at IS NOT NULL AND m.checked_out_at IS NULL AND ($1::text[]='{}'::text[] OR v.office_location=ANY($1::text[]))) AS onsite
       FROM visits WHERE ${clause.sql.replaceAll('$1','$2')}`,[f.offices,...clause.params]));
    },
    async claimJobs() {
      return db.transaction(async client => {
        await client.query("UPDATE jobs SET status='unknown',error='Worker did not report a result. Check the provider before retrying.',updated_at=now() WHERE status='processing' AND claimed_at<now()-interval '10 minutes'");
        const selected = (await client.query("SELECT j.id FROM jobs j JOIN visits v ON v.id=j.visit_id WHERE j.status='pending' ORDER BY j.updated_at LIMIT 10 FOR UPDATE OF v,j SKIP LOCKED")).rows;
        const jobs = [];
        for (const row of selected) jobs.push(first(await client.query("UPDATE jobs SET status='processing',claim_token=$1,claimed_at=now(),attempts=attempts+1,updated_at=now() WHERE id=$2 RETURNING id,visit_id,kind,channel,recipient,payload,claim_token",[randomUUID(),row.id])));
        await client.query('DELETE FROM rate_limits WHERE expires_at<now()');
        await client.query("DELETE FROM visitor_otp WHERE created_at<now()-interval '1 day'");
        return jobs;
      });
    },
    async preflightJob(id,claimToken){
      return db.transaction(async client=>{
        const row=first(await client.query('SELECT j.*,v.status AS visit_status,v.is_final,v.decision_source,v.entry_state FROM jobs j JOIN visits v ON v.id=j.visit_id WHERE j.id=$1 AND j.claim_token=$2 FOR UPDATE OF v,j',[id,claimToken]));
        if(!row||row.status!=='processing')return{send:false};
        const stage=row.payload._stage;
        let flowStale=stage==='booking'&&row.is_final||stage==='arrival'&&row.entry_state!=='waiting_host';
        if(stage==='entry_pass'||stage==='exit_pass'){
          const p=first(await client.query('SELECT id,expires_at,used_at,verified_at FROM visit_passes WHERE visit_id=$1 AND purpose=$2',[row.visit_id,stage==='entry_pass'?'entry':'exit']));
          flowStale=!p||row.payload._passId&&row.payload._passId!==p.id||!!p.used_at||new Date(p.expires_at)<=new Date()||stage==='entry_pass'&&!!p.verified_at;
        }
        const snapshot=row.payload._decision;
        const stale=flowStale||row.payload._policy!=='host_only'||(row.kind==='arrival'&&row.payload._approvalRequest&&row.is_final)||(row.kind==='outcome'&&(!snapshot||!row.is_final||snapshot.status!==row.visit_status||snapshot.isFinal!==row.is_final||snapshot.source!==row.decision_source));
        if(stale){await client.query("UPDATE jobs SET status='cancelled',updated_at=now() WHERE id=$1",[id]);return{send:false};}
        return{send:true};
      });
    },
    async finishJob(id, claimToken, status, providerId = '', error = '') {
      if (!['sent','failed','unknown'].includes(status)) fail(400,'Invalid delivery result.');
      const updated = first(await query("UPDATE jobs SET status=$1,provider_id=$2,error=$3,updated_at=now() WHERE id=$4 AND claim_token=$5 AND status IN('processing','unknown') RETURNING id,visit_id,kind,channel,recipient",[status,String(providerId).slice(0,200),String(error).slice(0,300),id,claimToken]));
      if (updated) await audit(db,updated.visit_id,'n8n','notification_' + status,updated.channel,{ jobId: id, kind: updated.kind, recipient: updated.recipient });
      return { recorded: !!updated };
    },
    async retryJob(id,actor='Administrator') {
      const row = first(await query("UPDATE jobs SET status='pending',error='',claim_token=null,updated_at=now() WHERE id=$1 AND status='failed' AND attempts<3 RETURNING visit_id",[id]));
      if (!row) fail(409,'Only confirmed failed sends with fewer than three attempts can be retried. Accepted and ambiguous sends are not resent.');
      await audit(db,row.visit_id,actor,'notification_retry_requested','app',{ jobId: id });
      return { queued: true };
    },
  };
}
