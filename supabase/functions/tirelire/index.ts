// Tirelire · fonction serveur unique : taux du jour, coffre chiffré de bout en bout, notifications push.
// Toutes les données sont dans le schéma privé « tirelire », lu par connexion Postgres directe.
import postgres from 'https://deno.land/x/postgresjs@v3.4.5/mod.js';
import { generateVapid, sendPush } from './webpush.js';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3, idle_timeout: 20 });
const ORIGINS = ['https://kalao14.github.io', 'https://tirelire.groupe-kalao.com', 'http://127.0.0.1:8765', 'http://localhost:8765'];
const SUBJECT = 'https://kalao14.github.io/Finances/';
// Services de notification acceptés (évite que le serveur appelle n'importe quelle adresse).
// jmt17.google.com : second point d'entrée FCM, donné par Chrome hors version stable et par certains navigateurs Chromium.
const PUSH_HOSTS = ['fcm.googleapis.com', 'jmt17.google.com', 'web.push.apple.com', 'push.services.mozilla.com', 'notify.windows.com'];

type Body = Record<string, any>;

function cors(req: Request): Record<string, string> {
  const o = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}
const json = (req: Request, status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256hex = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const isHex = (s: unknown, n: number): s is string => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s);
const isB64u = (s: unknown, max: number): s is string => typeof s === 'string' && s.length > 0 && s.length <= max && /^[A-Za-z0-9_-]+$/.test(s);

/* ---------------- taux du jour : FCFA pour 1 unité, fournis par une API de change ---------------- */
async function getJSON(u: string, ms = 4000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(u, { signal: c.signal, headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`${u} → ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}
type Rates = { day: string; src: string; usd: number; eur: number; rub: number | null };
const pos = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
/* Cours en base dollar (unités pour 1 $) → FCFA pour 1 $, 1 € et 1 ₽. Les valeurs absurdes sont rejetées. */
function fromUsd(r: Record<string, unknown>, day: unknown, src: string): Rates | null {
  const xaf = r.XAF ?? r.xaf, eur = r.EUR ?? r.eur, rub = r.RUB ?? r.rub;
  if (!pos(xaf) || !pos(eur)) return null;
  const out = { day: isDay(day) ? day : new Date().toISOString().slice(0, 10), src, usd: xaf, eur: xaf / eur, rub: pos(rub) ? xaf / rub : null };
  if (out.usd < 50 || out.usd > 5000 || out.eur < 50 || out.eur > 5000 || (out.rub != null && (out.rub < 0.05 || out.rub > 500))) return null;
  return out;
}
const SOURCES: [string, (j: any) => Rates | null][] = [
  ['https://open.er-api.com/v6/latest/USD', j => (j?.result === 'success' && j.rates ? fromUsd(j.rates, new Date(j.time_last_update_unix * 1000).toISOString().slice(0, 10), 'ExchangeRate-API') : null)],
  ['https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json', j => (j?.usd ? fromUsd(j.usd, j.date, 'currency-api') : null)],
  ['https://latest.currency-api.pages.dev/v1/currencies/usd.min.json', j => (j?.usd ? fromUsd(j.usd, j.date, 'currency-api') : null)]
];
async function fetchRates() {
  for (const [u, parse] of SOURCES) {
    try { const r = parse(await getJSON(u)); if (r) return r; } catch (e) { console.error('taux', String(e)); }
  }
  throw new Error('aucune API de change disponible');
}
const rateOut = (r: any, stale = false) => {
  const usd = Number(r.usd), eur = Number(r.eur), rub = r.rub == null ? null : Number(r.rub);
  return {
    day: r.day instanceof Date ? r.day.toISOString().slice(0, 10) : String(r.day),
    src: r.src, at: new Date(r.fetched_at).toISOString(), stale,
    xaf: { USD: usd, EUR: eur, RUB: rub },
    usd: eur / usd, rub: rub ? eur / rub : null // anciennes versions de l'app : unités pour 1 €
  };
};
async function rates() {
  const [row] = await sql`select day, usd, eur, rub, src, fetched_at from tirelire.rates order by fetched_at desc limit 1`;
  if (row && Date.now() - new Date(row.fetched_at).getTime() < 3600e3) return rateOut(row);
  try {
    const r = await fetchRates();
    const [s] = await sql`
      insert into tirelire.rates (day, src, usd, eur, rub) values (${r.day}, ${r.src}, ${r.usd}, ${r.eur}, ${r.rub})
      on conflict (day, src) do update set usd = excluded.usd, eur = excluded.eur, rub = excluded.rub, fetched_at = now()
      returning day, usd, eur, rub, src, fetched_at`;
    await sql`delete from tirelire.rates where fetched_at < now() - interval '60 days'`;
    return rateOut(s);
  } catch (e) {
    console.error('rates', String(e));
    if (row) return rateOut(row, true);
    throw e;
  }
}

/* ---------------- coffre chiffré (le serveur ne voit que du texte chiffré) ---------------- */
async function vaultAuth(b: Body) {
  if (!isHex(b.id, 64) || !isB64u(b.auth, 64)) return { code: 400 } as const;
  const [v] = await sql`select auth_hash, ver, iv, data, updated_at from tirelire.vaults where id = ${b.id}`;
  if (!v) return { code: 404 } as const;
  if (!safeEq(v.auth_hash, await sha256hex(b.auth))) return { code: 403 } as const;
  return { code: 200, v } as const;
}
async function vaultGet(req: Request, b: Body) {
  const a = await vaultAuth(b);
  if (a.code !== 200) return json(req, a.code, { error: a.code === 404 ? 'introuvable' : a.code === 403 ? 'clé incorrecte' : 'paramètres' });
  return json(req, 200, { ver: a.v.ver, iv: a.v.iv, data: a.v.data, at: a.v.updated_at });
}
async function vaultPut(req: Request, b: Body) {
  if (!isHex(b.id, 64) || !isB64u(b.auth, 64) || !isB64u(b.iv, 32) || !isB64u(b.data, 3_000_000) || !Number.isInteger(b.ver) || b.ver < 0) {
    return json(req, 400, { error: 'paramètres' });
  }
  const h = await sha256hex(b.auth);
  const [v] = await sql`select auth_hash, ver from tirelire.vaults where id = ${b.id}`;
  if (!v) {
    if (b.ver !== 0) return json(req, 409, { ver: 0 });
    const r = await sql`insert into tirelire.vaults (id, auth_hash, ver, iv, data) values (${b.id}, ${h}, 1, ${b.iv}, ${b.data}) on conflict (id) do nothing returning ver`;
    return r.length ? json(req, 200, { ver: 1 }) : json(req, 409, { ver: -1 });
  }
  if (!safeEq(v.auth_hash, h)) return json(req, 403, { error: 'clé incorrecte' });
  const r = await sql`update tirelire.vaults set ver = ver + 1, iv = ${b.iv}, data = ${b.data}, updated_at = now() where id = ${b.id} and ver = ${b.ver} returning ver`;
  return r.length ? json(req, 200, { ver: r[0].ver }) : json(req, 409, { ver: v.ver });
}
async function vaultDel(req: Request, b: Body) {
  const a = await vaultAuth(b);
  if (a.code !== 200) return json(req, a.code, { error: 'refusé' });
  await sql`delete from tirelire.vaults where id = ${b.id}`;
  return json(req, 200, { ok: true });
}

/* ---------------- notifications push ---------------- */
let VAPID: { privateJwk: string; publicKey: string; subject: string } | null = null;
async function vapid() {
  if (VAPID) return VAPID;
  let [row] = await sql`select v from tirelire.config where k = 'vapid'`;
  if (!row) {
    const g = await generateVapid();
    await sql`insert into tirelire.config (k, v) values ('vapid', ${JSON.stringify(g)}) on conflict (k) do nothing`;
    [row] = await sql`select v from tirelire.config where k = 'vapid'`;
  }
  const g = JSON.parse(row.v);
  return (VAPID = { privateJwk: g.privateJwk, publicKey: g.publicKey, subject: SUBJECT });
}
async function devAuth(b: Body) {
  if (!isHex(b.dev, 32) || !isB64u(b.secret, 64)) return 'bad';
  const [d] = await sql`select secret_hash from tirelire.push_devices where id = ${b.dev}`;
  if (!d) return 'none';
  return safeEq(d.secret_hash, await sha256hex(b.secret)) ? 'ok' : 'forbidden';
}
function validSub(s: any) {
  if (!s || typeof s.endpoint !== 'string' || s.endpoint.length > 1000 || !isB64u(s.p256dh, 200) || !isB64u(s.auth, 100)) return false;
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.some(h => u.hostname === h || u.hostname.endsWith('.' + h));
  } catch { return false; }
}
async function pushRegister(req: Request, b: Body) {
  const s = b.sub;
  if (!validSub(s)) return json(req, 400, { error: 'abonnement invalide' });
  const a = await devAuth(b);
  if (a === 'bad') return json(req, 400, { error: 'paramètres' });
  if (a === 'forbidden') return json(req, 403, { error: 'refusé' });
  const now = Date.now();
  const rows = (Array.isArray(b.items) ? b.items : []).slice(0, 600)
    .filter((i: any) => i && Number.isFinite(i.at) && i.at > now - 3600e3 && i.at < now + 400 * 864e5 && typeof i.title === 'string' && typeof i.body === 'string')
    .map((i: any) => ({
      device_id: b.dev, at: new Date(i.at).toISOString(), title: i.title.slice(0, 120), body: i.body.slice(0, 400),
      tag: typeof i.tag === 'string' ? i.tag.slice(0, 80) : null, view: typeof i.view === 'string' ? i.view.slice(0, 20) : null
    }));
  const h = await sha256hex(b.secret);
  await sql.begin(async (t: any) => {
    await t`insert into tirelire.push_devices (id, secret_hash, endpoint, p256dh, auth) values (${b.dev}, ${h}, ${s.endpoint}, ${s.p256dh}, ${s.auth})
            on conflict (id) do update set endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now()`;
    await t`delete from tirelire.push_items where device_id = ${b.dev}`;
    if (rows.length) await t`insert into tirelire.push_items ${t(rows, 'device_id', 'at', 'title', 'body', 'tag', 'view')}`;
  });
  return json(req, 200, { ok: true, items: rows.length });
}
async function pushTest(req: Request, b: Body) {
  if ((await devAuth(b)) !== 'ok') return json(req, 403, { error: 'refusé' });
  const [d] = await sql`select endpoint, p256dh, auth from tirelire.push_devices where id = ${b.dev}`;
  const payload = { title: 'Tirelire', body: 'Les notifications fonctionnent ! Tes alarmes sonneront même quand l’app est fermée.', tag: 'tirelire-test', view: 'objectifs' };
  const r = await sendPush(d, JSON.stringify(payload), await vapid(), 600);
  if (r.status === 404 || r.status === 410) await sql`delete from tirelire.push_devices where id = ${b.dev}`;
  return json(req, 200, { status: r.status, ok: r.status < 300 });
}
async function pushUnregister(req: Request, b: Body) {
  if ((await devAuth(b)) !== 'ok') return json(req, 403, { error: 'refusé' });
  await sql`delete from tirelire.push_devices where id = ${b.dev}`;
  return json(req, 200, { ok: true });
}
async function cron(req: Request) {
  const [c] = await sql`select v from tirelire.config where k = 'cron_key'`;
  if (!c || !safeEq(c.v, req.headers.get('x-cron-key') || '')) return json(req, 403, { error: 'interdit' });
  const due = await sql`
    select i.id, i.title, i.body, i.tag, i.view, i.at, d.id as dev, d.endpoint, d.p256dh, d.auth
    from tirelire.push_items i join tirelire.push_devices d on d.id = i.device_id
    where i.at <= now() order by i.at limit 100`;
  const v = await vapid(), done: number[] = [], dead = new Set<string>();
  let sent = 0;
  for (const it of due) {
    if (dead.has(it.dev)) { done.push(it.id); continue; }
    if (Date.now() - new Date(it.at).getTime() > 3 * 3600e3) { done.push(it.id); continue; } // trop tard : abandon
    try {
      const r = await sendPush(it, JSON.stringify({ title: it.title, body: it.body, tag: it.tag, view: it.view, at: new Date(it.at).getTime() }), v);
      if (r.status === 404 || r.status === 410) { dead.add(it.dev); done.push(it.id); }
      else if (r.status < 300) { sent++; done.push(it.id); }
      else if (r.status !== 429 && r.status < 500) { console.error('push refusé', r.status, r.text); done.push(it.id); }
      else console.error('push à réessayer', r.status);
    } catch (e) { console.error('push', String(e)); }
  }
  if (done.length) await sql`delete from tirelire.push_items where id in ${sql(done)}`;
  if (dead.size) await sql`delete from tirelire.push_devices where id in ${sql([...dead])}`;
  return json(req, 200, { due: due.length, sent, gone: dead.size });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  let b: Body = {};
  if (req.method === 'POST') {
    const t = await req.text();
    if (t.length > 3_500_000) return json(req, 413, { error: 'trop volumineux' });
    try { b = t ? JSON.parse(t) : {}; } catch { return json(req, 400, { error: 'JSON invalide' }); }
    if (!b || typeof b !== 'object') b = {};
  }
  const op = String(b.op || new URL(req.url).searchParams.get('op') || '');
  try {
    switch (op) {
      case 'rates': return json(req, 200, await rates());
      case 'vault-get': return await vaultGet(req, b);
      case 'vault-put': return await vaultPut(req, b);
      case 'vault-del': return await vaultDel(req, b);
      case 'push-key': return json(req, 200, { key: (await vapid()).publicKey });
      case 'push-register': return await pushRegister(req, b);
      case 'push-test': return await pushTest(req, b);
      case 'push-unregister': return await pushUnregister(req, b);
      case 'cron': return await cron(req);
      default: return json(req, 404, { error: 'opération inconnue' });
    }
  } catch (e) {
    console.error(op, String(e));
    return json(req, 500, { error: 'erreur serveur' });
  }
});
