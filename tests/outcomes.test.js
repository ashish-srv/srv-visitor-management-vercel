import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi } from '../server/api.js';
import { actionToken } from '../server/messages.js';
import { fixture, env } from './helpers.js';

const workflow = JSON.parse(readFileSync(new URL('../n8n/01-delivery.json', import.meta.url), 'utf8'));
function prepare(name, job) {
  const source = workflow.nodes.find(n => n.name === name).parameters.jsCode;
  return new Function('$json', source)(job).json;
}
async function post(app, path, body, worker = false) {
  const response = await app(new Request(env.APP_URL + path, {
    method: 'POST', headers: { origin: env.APP_URL, 'content-type': 'application/json',
      ...(worker ? { 'x-reception-secret': env.N8N_WEBHOOK_SECRET } : {}) },
    body: JSON.stringify(body)
  }));
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}
async function outcomes(f, visitId) {
  return (await f.db.query("SELECT * FROM jobs WHERE visit_id=$1 AND kind='outcome' ORDER BY channel,recipient", [visitId])).rows;
}
function checkOutcome(jobs, visit, expected, reason = '') {
  assert.equal(jobs.length, 4, 'Guest and fixed recipient each receive email and WhatsApp');
  assert(jobs.some(j => j.channel === 'email' && j.recipient === visit.email));
  assert(jobs.some(j => j.channel === 'whatsapp' && j.recipient === visit.phone));
  for (const job of jobs) {
    assert.equal(job.payload._decision.status, expected);
    assert.equal(job.payload._decision.isFinal, true);
    if (job.channel === 'email') {
      const { smtp } = prepare('Prepare email', job);
      assert.equal(smtp.subject, `Visit ${expected}: ${visit.reference}`);
      assert(smtp.html.includes(`<strong>${expected}</strong>`));
      if (reason) assert(smtp.html.includes(reason));
      assert(!smtp.html.includes(`<strong>${expected === 'approved' ? 'rejected' : 'approved'}</strong>`));
    } else {
      const outgoing = prepare('Prepare WhatsApp', job).payload.body;
      assert.equal(outgoing.template.name, `reception_visit_${expected}`);
      assert.equal(outgoing.to, job.recipient.replace(/^\+/, ''));
      const params = outgoing.template.components[0].parameters;
      assert.equal(params[2].text, visit.reference);
      if (reason) assert(params[3].text.includes(reason));
    }
  }
}

for (const [decision, expected] of [['reject', 'rejected'], ['approve', 'approved']]) {
  test(`host ${decision} link records ${expected} and sends the matching guest and fixed-recipient content`, async () => {
    const f = await fixture();
    try {
      const { visit, detail } = await f.created({ ...f.input(), pocIds: [f.people[0].id] });
      const host = detail.approvals.find(a => a.roles.includes('poc'));
      const app = createApi(f.store, env), token = actionToken(host, visit, env);
      const reason = 'Please reschedule this meeting';
      const result = await post(app, '/api/action/decide', { token, decision, reason });
      assert.equal(result.status, expected);
      const view = await post(app, '/api/action/view', { token });
      assert.equal(view.visit.status, expected);
      assert.equal(view.approval.decision, decision);
      checkOutcome(await outcomes(f, visit.id), visit, expected, decision === 'reject' ? reason : '');
      const late = await post(app, '/api/action/decide', { token, decision: decision === 'reject' ? 'approve' : 'reject', reason });
      assert(late.already);
      assert.equal(late.status, expected);
      assert.equal((await outcomes(f, visit.id)).length, 4, 'Repeated/opposite clicks cannot queue a second outcome');
    } finally { await f.close(); }
  });
}

test('partial host rejection sends no final outcome; all rejections send rejection reasons to guest and fixed recipients', async () => {
  const f = await fixture();
  try {
    const { visit, detail } = await f.created(), app = createApi(f.store, env);
    const hosts = detail.approvals.filter(a => a.roles.includes('poc'));
    for (const [index, host] of hosts.entries()) {
      const reason = index === 0 ? 'Not available today' : 'Please book another time';
      const result = await post(app, '/api/action/decide', { token: actionToken(host, visit, env), decision: 'reject', reason });
      assert.equal(result.status, index === 0 ? 'pending' : 'rejected');
      if (index === 0) assert.equal((await outcomes(f, visit.id)).length, 0);
    }
    const jobs = await outcomes(f, visit.id);
    checkOutcome(jobs, visit, 'rejected', 'Not available today');
    checkOutcome(jobs, visit, 'rejected', 'Please book another time');
    const claimed = (await f.store.claimJobs()).filter(j => j.kind === 'outcome');
    assert.equal(claimed.length, 4);
    for (const job of claimed) assert.equal((await f.store.preflightJob(job.id, job.claim_token)).send, true);
  } finally { await f.close(); }
});

test('WhatsApp Reject opens the rejection reason form and its submission queues rejected content', async () => {
  const f = await fixture();
  try {
    const { visit, detail } = await f.created({ ...f.input(), pocIds: [f.people[0].id] });
    const host = detail.approvals.find(a => a.roles.includes('poc'));
    const arrival = (await f.db.query("SELECT payload FROM jobs WHERE visit_id=$1 AND channel='whatsapp' AND recipient=$2 AND kind='arrival'", [visit.id, host.phones[0]])).rows[0].payload;
    const reject = arrival.body.template.components.find(c => c.type === 'button' && c.index === '1');
    assert(reject.parameters[0].payload.startsWith('rms|reject|'));
    const app = createApi(f.store, env);
    const reply = await post(app, '/api/automation/whatsapp', { from: host.phones[0].replace(/^\+/, ''), button: { payload: reject.parameters[0].payload, text: 'Reject' } }, true);
    assert.equal((await outcomes(f, visit.id)).length, 0, 'Reject needs a submitted reason before finalizing');
    const url = new URL(reply.followUp.text.match(/https:\/\/\S+$/)[0]), values = new URLSearchParams(url.hash.slice(1));
    assert.equal(values.get('action'), 'reject');
    const reason = 'Host is unavailable today';
    const result = await post(app, '/api/action/decide', { token: values.get('token'), decision: values.get('action'), reason });
    assert.equal(result.status, 'rejected');
    checkOutcome(await outcomes(f, visit.id), visit, 'rejected', reason);
  } finally { await f.close(); }
});
