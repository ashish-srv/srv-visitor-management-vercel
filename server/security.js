import { createHmac, timingSafeEqual, scryptSync, randomBytes } from 'node:crypto';
import { fail } from './domain.js';
export function same(a, b) { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length > 0 && x.length === y.length && timingSafeEqual(x, y); }
export function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + scryptSync(password, salt, 64).toString('hex');
}
export function passwordMatches(password, hash) {
  const [algorithm, salt, digest] = String(hash || '').split('$');
  return algorithm === 'scrypt' && !!salt && !!digest && same(scryptSync(String(password || ''), salt, 64).toString('hex'), digest);
}
export function adminPasswordMatches(password, env) {
  if (env.ADMIN_PASSWORD_HASH) return passwordMatches(password,env.ADMIN_PASSWORD_HASH);
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12) fail(503,'Set a management password of at least 12 characters in Vercel.');
  return same(password,env.ADMIN_PASSWORD);
}
export function managePasswordMatches(password,env,user){
  if(env.MANAGE_PASSWORD){if(env.MANAGE_PASSWORD.length<12)fail(503,'MANAGE_PASSWORD must have at least 12 characters.');return same(password,env.MANAGE_PASSWORD);}
  if(user.role!=='super_admin')fail(503,'Set a separate MANAGE_PASSWORD in Vercel Production before delegating deletion to Admin. Keep the recovery login password private.');
  return adminPasswordMatches(password,env);
}
export function sign(payload, secret) {
  if (!secret || secret.length < 32) fail(503, 'Configure the application session secret.');
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return data + '.' + createHmac('sha256', secret).update(data).digest('base64url');
}
export function verify(token, secret, purpose) {
  if (!secret || secret.length < 32) fail(503, 'Configure the application session secret.');
  const [data, signature, extra] = String(token || '').split('.');
  if (extra || !data || !same(signature, createHmac('sha256', secret).update(data).digest('base64url'))) fail(401, 'This link or session is invalid.');
  let payload; try { payload = JSON.parse(Buffer.from(data, 'base64url').toString()); } catch { fail(401, 'Invalid link.'); }
  if (payload.purpose !== purpose || !Number.isFinite(payload.exp) || payload.exp < Date.now()) fail(401, 'This link or session has expired.');
  return payload;
}
export function requireOrigin(request, origin) {
  if (request.headers.get('origin') !== origin) fail(403, 'This request must come from the application.');
}
export const ipKey = (request, secret) => createHmac('sha256', secret).update((request.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim()).digest('hex').slice(0, 32);
export const waSignature = (id, secret) => createHmac('sha256', secret).update('visitor-whatsapp:' + id).digest('base64url').slice(0, 24);
