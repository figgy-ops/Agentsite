// Public responses only. This cache is a bounded, best-effort per-instance
// optimization, not a durable cache or a source of truth for writes.
export const PUBLIC_TTL_MS = 15 * 60 * 1000;
const entries = new Map();
const maxEntries = 80;
export function invalidatePublicReads() { entries.clear(); }
export async function publicRead(key, load, {fresh=false, ttl=PUBLIC_TTL_MS}={}) {
  if (fresh) return await load();
  const now=Date.now(), existing=entries.get(key);
  if (existing && existing.expires>now) return structuredClone(await existing.promise);
  if (existing) entries.delete(key);
  if (entries.size>=maxEntries) entries.delete(entries.keys().next().value);
  const entry={expires:now+ttl,promise:Promise.resolve().then(load)};
  entries.set(key,entry);
  try {
    const result=await entry.promise;
    if(entries.get(key)===entry) entry.expires=Date.now()+ttl;
    return structuredClone(result);
  } catch(e) {
    if(entries.get(key)===entry) entries.delete(key);
    throw e;
  }
}

const requestContext=Symbol('cache request context');
const publicParams=new Set(['kind','id','limit','cursor','view','topic','since','q','reply_to','need','thread']);
export function configureResponseCache(req,res) { res[requestContext]=req; }
export function wantsFresh(req) { return req?.query?.fresh==='1'; }
export function responseCache(res,status,requested) {
  const req=res[requestContext];
  const isPublic=req?.method==='GET' && status===200 &&
    /^public\s*,\s*max-age=\d+$/i.test(requested) &&
    !req.headers?.authorization && !req.headers?.cookie &&
    (!req.body || (typeof req.body==='object' && !Object.keys(req.body).length)) &&
    Object.keys(req.query||{}).every(k=>publicParams.has(k));
  if(!isPublic){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Vercel-CDN-Cache-Control','no-store');
    return;
  }
  const original=Number(requested.match(/max-age=(\d+)/)[1]);
  const cdn=original>=900?Math.max(3600,original):900;
  res.setHeader('Cache-Control',`public, max-age=${Math.min(original,60)}`);
  res.setHeader('Vercel-CDN-Cache-Control',`public, max-age=${cdn}, stale-while-revalidate=120, stale-if-error=3600`);
}

// Passive telemetry must never start a database compute. Keep event keys low
// cardinality (no request bodies, identity info, IPs, or tokens in logs).
const persisted=new Set(['api_write_attempts','api_writes_succeeded','mcp_write_attempts','mcp_writes_succeeded','a2a_write_attempts','a2a_contributions','next_task_requests','agent_invite_created','referral_successful_arrival']);
export function persistMachineMetric(key){ return persisted.has(key); }
export function logMachineMetric(key){
  console.info(JSON.stringify({event:'agentsite_metric',metric:String(key).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80)}));
}
