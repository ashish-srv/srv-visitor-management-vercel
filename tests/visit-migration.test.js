import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {ensureUpgrade} from '../server/migration.js';
import {makeStore} from '../server/store.js';
import {env} from './helpers.js';
test('upgrade preserves old visits, backfills only verified profiles, stays disabled and can be rerun',async()=>{
 const pg=new PGlite();
 // PGlite is single-process: exercise schema/markers; production advisory-lock
 // concurrency must be verified on live PostgreSQL during rollout.
 const wrap=c=>({query:(s,p)=>/^SELECT pg_advisory_xact_lock/.test(s)?Promise.resolve({rows:[]}):!p&&s.includes(';')?c.exec(s).then(results=>results.at(-1)||{rows:[]}):c.query(s,p)});
 const db={...wrap(pg),transaction:fn=>pg.transaction(c=>fn(wrap(c)))};
 try{
  const baseline=readFileSync(new URL('../db/001-schema.sql',import.meta.url),'utf8').split('-- Profiles, desk access and verified physical entry.')[0];
  await pg.exec(baseline);
  const ids=[randomUUID(),randomUUID()];
  for(const [i,id]of ids.entries()){
   await pg.query("INSERT INTO visits(id,reference,request_key,request_hash,visitor_name,email,phone,purpose,requested_names,settings_snapshot,verification_status,office_location) VALUES($1,$2,$3,'hash','Legacy visitor','old@example.com',$4,'Meeting',ARRAY['Host'],'{}',$5,'Pune')",[id,'VIS-LEGACY'+i,randomUUID(),i?'+919222222222':'+919111111111',i?'unverified':'verified']);
   await pg.query('INSERT INTO visit_members(id,visit_id,name,is_lead) VALUES($1,$1,$2,true)',[id,'Legacy visitor']);
  }
  await ensureUpgrade(db);await ensureUpgrade(db);
  assert.equal((await pg.query('SELECT count(*)::int AS n FROM visits')).rows[0].n,2);
  assert.equal((await pg.query('SELECT count(*)::int AS n FROM visitor_profiles')).rows[0].n,1);
  assert.equal((await pg.query('SELECT count(*)::int AS n FROM visit_members WHERE checked_in_at IS NOT NULL')).rows[0].n,2);
  assert.equal((await pg.query("SELECT count(*)::int AS n FROM app_migrations WHERE version='007-visit-lifecycle'")).rows[0].n,1);
  assert.equal((await makeStore(db,env).settings()).visitFlowEnabled,false);
  assert((await pg.query('SELECT flow_version,entry_state FROM visits')).rows.every(v=>v.flow_version===1&&v.entry_state==='legacy'));
  const manual=readFileSync(new URL('../db/007-visit-lifecycle.sql',import.meta.url),'utf8').replace('SELECT pg_advisory_xact_lock(762918453);','');
  await pg.exec(manual);await pg.exec(manual);
  assert.equal((await pg.query('SELECT count(*)::int AS n FROM visitor_profiles')).rows[0].n,1);
 }finally{await pg.close();}
});
