/* Tirelire · logique partagée entre la page et le service worker (aucun accès au DOM). */
(function (root) {
  'use strict';

  const JOUR = 864e5;
  const PALIERS = [25, 50, 75, 100];
  const API = 'https://xbttbpwzsjdyjfuqmpxz.supabase.co/functions/v1/tirelire';
  const CURS = ['USD', 'EUR', 'XAF', 'RUB'];
  const SYM = { USD: '$', EUR: '€', XAF: 'FCFA', RUB: '₽' };
  const CATS = ['Logement', 'Nourriture', 'Transport', 'Famille', 'Santé', 'Études', 'Loisirs', 'Abonnements', 'Autre'];

  /* ---------- dates locales (jamais toISOString) ---------- */
  const pad = n => String(n).padStart(2, '0');
  const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const today = (d = new Date()) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const ym = (d = new Date()) => d.getFullYear() + '-' + pad(d.getMonth() + 1);
  function parseDay(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  const weekNo = s => { const [y, m, d] = s.split('-').map(Number); return Math.floor((Date.UTC(y, m - 1, d) / JOUR + 3) / 7); };

  /* ---------- nombres ---------- */
  const sp = s => s.replace(/\u202f/g, '\u00a0');
  const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const nfR = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });
  const nfC = {}, nfC0 = {};
  const cfmt = (c, zero) => {
    const box = zero ? nfC0 : nfC;
    return box[c] || (box[c] = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol', ...(zero ? { maximumFractionDigits: 0, minimumFractionDigits: 0 } : {}) }));
  };
  const num = n => sp(nf0.format(Math.round(n) || 0));
  const fcfa = n => num(n) + '\u00a0FCFA';
  const money = (n, c, zero) => (c === 'XAF' ? fcfa(n) : sp(cfmt(c, zero).format(zero ? Math.ceil(n || 0) : (n || 0))));
  const rateTxt = (r, d = 3) => sp(new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d }).format(r));
  const eur = n => money(n, 'EUR');

  /* Typographie française : espaces insécables avant ! ? ; : et dans « ». */
  const fr = s => s.replace(/ ([!?;])/g, '\u202f$1').replace(/ :/g, '\u00a0:').replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»');
  const fill = (tpl, v) => fr(tpl.replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? '')));

  /* ---------- devises ----------
     Taux exprimés en FCFA pour une unité, tous fournis par une API de change et mis à jour automatiquement :
     aucun taux n'est fixé dans l'application. */
  const FX_TTL = 3600e3;                  // les taux sont redemandés au bout d'une heure
  const posN = n => typeof n === 'number' && isFinite(n) && n > 0;
  const inR = (n, a, b) => posN(n) && n >= a && n <= b;
  /* Taux reçus du serveur → { xaf: { USD, EUR, RUB }, day, src, at } ; null s'ils sont absents ou absurdes. */
  function fxClean(o) {
    const x = o && o.xaf;
    if (!x || !inR(x.USD, 50, 5000) || !inR(x.EUR, 50, 5000)) return null;
    return { xaf: { USD: x.USD, EUR: x.EUR, RUB: inR(x.RUB, 0.05, 500) ? x.RUB : null }, day: isDay(o.day) ? o.day : today(), src: str(o.src, 60) || 'API', at: fin(o.at) };
  }
  /* Cours en base dollar (unités pour 1 $), tels que les donnent les API publiques de change. */
  function fxBase(r, day, src) {
    if (!r || typeof r !== 'object') return null;
    const xaf = r.XAF ?? r.xaf, eur = r.EUR ?? r.eur, rub = r.RUB ?? r.rub;
    if (!posN(xaf) || !posN(eur)) return null;
    return fxClean({ xaf: { USD: xaf, EUR: xaf / eur, RUB: posN(rub) ? xaf / rub : null }, day, src });
  }
  function xrOf(s, c) {
    if (c === 'XAF') return 1;
    const fx = s.local.fx, v = fx && fx.xaf ? fx.xaf[c] : 0;
    return v > 0 ? v : null;
  }
  const conv = (amt, xr) => Math.round(Math.round(amt * 100) * xr / 100);
  function split(xaf, pctDep) { const dep = Math.round(xaf * pctDep / 100); return { xaf, dep, ep: xaf - dep }; }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /* ---------- état ---------- */
  function blank() {
    return {
      v: 2, rev: 0,
      settings: { pctDep: 20, name: '', sound: true, entryCur: 'USD', showCur: 'USD', budget: 0, recurring: [], up: 0 },
      moves: [], goals: [], deleted: {}, badges: {}, snooze: {},
      local: {
        lastDaily: '', cheerHidden: '', lastBackup: 0, tipAt: 0, hideInstall: false, persisted: false, masked: false, budgetWarn: '',
        outCur: 'XAF', lastSvc: '', payNote: {},
        fx: null, lock: null, sync: { on: false, key: '', ver: 0, at: 0, err: '', hash: '' }, push: { on: false, dev: '', secret: '', at: 0, err: '', hash: '' }
      }
    };
  }
  const str = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
  const fin = (n, d = 0) => (typeof n === 'number' && isFinite(n) ? n : d);
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const cur = (c, d) => (CURS.includes(c) ? c : d);
  const r2 = n => Math.round(n * 100) / 100;

  /* Valide et nettoie un état ; convertit aussi les sauvegardes de la version 1 (entrées en euros). */
  function normalize(raw) {
    const s = blank();
    if (!raw || typeof raw !== 'object') return s;
    s.rev = fin(raw.rev);
    const r = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    const L = raw.local && typeof raw.local === 'object' ? raw.local : {};
    // v1 : taux de l'euro réglé à la main, servant seulement à relire d'anciennes entrées sans taux enregistré.
    const legacy = fin(r.rate) > 0 && r.rate < 1e6 ? r.rate : 0;
    Object.assign(s.settings, {
      pctDep: clamp(Math.round(fin(r.pctDep, 20)), 0, 100),
      name: str(r.name, 30), sound: r.sound !== false,
      entryCur: cur(r.entryCur, 'USD'), showCur: cur(r.showCur, 'USD') === 'XAF' ? 'USD' : cur(r.showCur, 'USD'),
      budget: Math.max(0, Math.round(fin(r.budget))), up: fin(r.up)
    });
    s.settings.recurring = (Array.isArray(r.recurring) ? r.recurring : []).slice(0, 20).map(x => ({
      id: str(x && x.id, 40) || uid(), name: str(x && x.name, 40) || 'Salaire', cur: cur(x && x.cur, 'USD'),
      amt: r2(Math.max(0, fin(x && x.amt))), day: fin(x && x.day) === -1 ? -1 : clamp(Math.round(fin(x && x.day, 1)), 1, 28),
      time: /^\d{2}:\d{2}$/.test((x && x.time) || '') ? x.time : '09:00', last: /^\d{4}-\d{2}$/.test((x && x.last) || '') ? x.last : '', up: fin(x && x.up)
    })).filter(x => x.amt > 0);
    // champs « locaux » (v1 : rangés dans settings)
    const lo = { ...r, ...L };
    Object.assign(s.local, {
      lastDaily: isDay(lo.lastDaily) ? lo.lastDaily : '', cheerHidden: isDay(lo.cheerHidden) ? lo.cheerHidden : '',
      lastBackup: fin(lo.lastBackup), tipAt: fin(lo.tipAt), hideInstall: !!lo.hideInstall, persisted: !!lo.persisted,
      masked: !!L.masked, budgetWarn: str(L.budgetWarn, 20), outCur: cur(L.outCur, 'XAF'), lastSvc: str(L.lastSvc, 40)
    });
    if (L.payNote && typeof L.payNote === 'object') for (const [k, v] of Object.entries(L.payNote)) if (typeof v === 'string' && k.length <= 40) s.local.payNote[k] = v.slice(0, 7);
    s.local.fx = fxClean(L.fx);  // l'ancien format (unités pour 1 €, calculé avec une parité fixe) est abandonné
    if (L.lock && typeof L.lock.pin === 'string' && /^[0-9a-f]{64}$/.test(L.lock.pin)) {
      s.local.lock = { pin: L.lock.pin, salt: str(L.lock.salt, 64), it: clamp(fin(L.lock.it, 150000), 10000, 2e6), len: clamp(Math.round(fin(L.lock.len, 4)), 4, 8), cred: str(L.lock.cred, 400) || null, after: clamp(fin(L.lock.after), 0, 60) };
    }
    if (L.sync && typeof L.sync === 'object') s.local.sync = { on: !!L.sync.on, key: str(L.sync.key, 64), ver: Math.max(0, Math.round(fin(L.sync.ver))), at: fin(L.sync.at), err: str(L.sync.err, 160), hash: str(L.sync.hash, 64) };
    if (L.push && typeof L.push === 'object') s.local.push = { on: !!L.push.on, dev: /^[0-9a-f]{32}$/.test(L.push.dev || '') ? L.push.dev : '', secret: str(L.push.secret, 64), at: fin(L.push.at), err: str(L.push.err, 160), hash: str(L.push.hash, 64) };

    const seen = new Set();
    for (const m of Array.isArray(raw.moves) ? raw.moves : []) {
      if (!m || typeof m !== 'object' || !isDay(m.date)) continue;
      let id = str(m.id, 40) || uid();
      if (seen.has(id)) id = uid();
      seen.add(id);
      const at = fin(m.at, Date.now()), up = fin(m.up, at), note = str(m.note, 80);
      if (m.type === 'in') {
        const c = m.cur ? cur(m.cur, 'USD') : 'EUR';
        const amt = r2(fin(m.cur ? m.amt : m.eur));
        const xr = fin(m.xr, fin(m.rate, 0)) > 0 ? fin(m.xr, fin(m.rate, 0)) : (c === 'XAF' ? 1 : fin(m.xaf) > 0 && amt > 0 ? m.xaf / amt : c === 'EUR' ? legacy : 0);
        if (!(amt > 0) || amt > 1e9 || !(xr > 0)) continue;
        const pct = clamp(Math.round(fin(m.pct, s.settings.pctDep)), 0, 100);
        s.moves.push(Object.assign({ id, type: 'in', date: m.date, cur: c, amt, xr, pct }, split(conv(amt, xr), pct), { note, rid: str(m.rid, 40), at, up }));
      } else if (m.type === 'out') {
        const c = m.cur ? cur(m.cur, 'XAF') : (fin(m.eur) > 0 ? 'EUR' : 'XAF');
        const amt = r2(fin(m.cur ? m.amt : (c === 'EUR' ? m.eur : m.xaf)));
        let xr = fin(m.xr), xaf = Math.round(fin(m.xaf));
        if (!(xr > 0)) xr = c === 'XAF' ? 1 : (xaf > 0 && amt > 0 ? xaf / amt : c === 'EUR' ? legacy : 0);
        if (!(xaf > 0)) xaf = conv(amt, xr);
        if (!(xaf > 0) || xaf > 1e11) continue;
        s.moves.push({ id, type: 'out', basket: m.basket === 'ep' ? 'ep' : 'dep', date: m.date, cur: c, amt: amt > 0 ? amt : xaf, xr, xaf, cat: CATS.includes(m.cat) ? m.cat : '', note, at, up });
      } else if (m.type === 'tx') {
        const c = cur(m.cur, 'USD'), amt = r2(fin(m.amt)), fee = r2(Math.max(0, fin(m.fee))), xr = fin(m.xr), recv = Math.max(0, Math.round(fin(m.recv)));
        if (!(amt > 0) || !(xr > 0) || amt > 1e9) continue;
        const basket = m.basket === 'dep' ? 'dep' : 'ep', xaf = conv(amt + fee, xr);
        s.moves.push({ id, type: 'tx', basket, date: m.date, cur: c, amt, fee, xr, recv, xaf, cost: basket === 'dep' ? xaf : xaf - recv, svc: str(m.svc, 40), note, at, up });
      }
    }

    const gseen = new Set();
    for (const g of Array.isArray(raw.goals) ? raw.goals : []) {
      if (!g || typeof g !== 'object') continue;
      const name = str(g.name, 60), target = Math.round(fin(g.target));
      if (!name || !(target > 0) || target > 1e12) continue;
      let id = str(g.id, 40) || uid();
      if (gseen.has(id)) id = uid();
      gseen.add(id);
      const rm = g.rem && typeof g.rem === 'object' ? g.rem : {};
      const md = Math.round(fin(rm.md, 1));
      const createdAt = fin(g.createdAt, Date.now());
      s.goals.push({
        id, name, target,
        basis: ['ep', 'dep', 'in'].includes(g.basis) ? g.basis : 'ep',
        share: clamp(Math.round(fin(g.share, 100)), 1, 100),
        start: isDay(g.start) ? g.start : null,
        deadline: isDay(g.deadline) ? g.deadline : null,
        rem: {
          freq: ['none', 'daily', 'weekly', 'monthly', 'once'].includes(rm.freq) ? rm.freq : 'none',
          time: /^\d{2}:\d{2}$/.test(rm.time || '') ? rm.time : '09:00',
          wd: clamp(Math.round(fin(rm.wd, 1)), 0, 6), md: md === -1 ? -1 : clamp(md, 1, 28), date: isDay(rm.date) ? rm.date : null
        },
        why: str(g.why, 140),
        hits: Array.isArray(g.hits) ? PALIERS.filter(p => g.hits.includes(p)) : [],
        next: fin(g.next) || null, last: fin(g.last) || null, createdAt, up: fin(g.up, createdAt)
      });
    }
    if (raw.deleted && typeof raw.deleted === 'object') {
      const lim = Date.now() - 200 * JOUR;
      for (const [k, v] of Object.entries(raw.deleted)) if (typeof k === 'string' && k.length <= 40 && fin(v) > lim) s.deleted[k] = v;
    }
    if (raw.badges && typeof raw.badges === 'object') {
      for (const [k, v] of Object.entries(raw.badges)) if (BADGES.some(b => b[0] === k) && fin(v) > 0) s.badges[k] = v;
    }
    if (raw.snooze && typeof raw.snooze === 'object') {
      for (const [k, v] of Object.entries(raw.snooze)) if (gseen.has(k) && fin(v) > 0) s.snooze[k] = v;
    }
    return s;
  }

  /* ---------- calculs ---------- */
  function totals(s) {
    const t = { inX: 0, n: 0, dep: 0, ep: 0, outDep: 0, outEp: 0, txSent: 0, txFees: 0, txCost: 0, txN: 0 };
    for (const m of s.moves) {
      if (m.type === 'in') { t.inX += m.xaf; t.n++; t.dep += m.dep; t.ep += m.ep; }
      else if (m.type === 'out') { if (m.basket === 'dep') t.outDep += m.xaf; else t.outEp += m.xaf; }
      else if (m.type === 'tx') {
        if (m.basket === 'dep') t.outDep += m.cost; else t.outEp += m.cost;
        t.txN++; t.txSent += conv(m.amt, m.xr); t.txFees += conv(m.fee, m.xr); t.txCost += m.xaf - m.recv;
      }
    }
    t.balDep = t.dep - t.outDep;
    t.balEp = t.ep - t.outEp;
    return t;
  }

  /* Dépenses d'un mois (panier dépenses) : total et répartition par catégorie. */
  function monthSpend(s, month = ym()) {
    const by = {};
    let total = 0;
    for (const m of s.moves) {
      if (!m.date.startsWith(month) || m.basket !== 'dep') continue;
      const v = m.type === 'out' ? m.xaf : m.type === 'tx' ? m.cost : 0;
      if (!v) continue;
      const c = m.type === 'tx' ? 'Famille' : (m.cat || 'Autre');
      by[c] = (by[c] || 0) + v;
      total += v;
    }
    return { total, by };
  }
  function monthIn(s, month = ym()) {
    let x = 0, dep = 0;
    for (const m of s.moves) if (m.type === 'in' && m.date.startsWith(month)) { x += m.xaf; dep += m.dep; }
    return { xaf: x, dep };
  }

  /* Contribution d'un mouvement à un objectif (avant application de la part). */
  function effect(m, basis) {
    if (m.type === 'in') return basis === 'in' ? m.xaf : basis === 'ep' ? m.ep : m.dep;
    if (basis === 'in' || m.basket !== basis) return 0;
    return m.type === 'out' ? -m.xaf : m.type === 'tx' ? -m.cost : 0;
  }
  function goalValue(s, g, since) {
    let v = 0;
    for (const m of s.moves) {
      if (g.start && m.date < g.start) continue;
      if (since && m.date < since) continue;
      v += effect(m, g.basis);
    }
    return g.basis === 'in' ? v : v * g.share / 100;
  }
  /* Part de chaque nouvelle entrée qui revient à l'objectif. */
  const shareOf = (s, g) => (g.basis === 'in' ? 1 : (g.basis === 'ep' ? (100 - s.settings.pctDep) : s.settings.pctDep) / 100 * g.share / 100);

  function goalInfo(s, g, now = Date.now()) {
    const val = goalValue(s, g);
    const pct = g.target > 0 ? Math.max(0, val) / g.target * 100 : 0;
    const remaining = Math.max(0, g.target - val);
    const sh = shareOf(s, g), xr = xrOf(s, s.settings.entryCur);
    const curNeeded = sh > 0 && xr ? remaining / xr / sh : null;
    let daysLeft = null, paceW = null, status = remaining <= 0 ? 'done' : null, eta = null;
    if (g.deadline && status !== 'done') {
      const end = parseDay(g.deadline).getTime() + JOUR;
      daysLeft = Math.ceil((end - now) / JOUR);
      if (daysLeft <= 0) status = 'overdue';
      else {
        paceW = remaining / Math.max(daysLeft / 7, 1 / 7);
        const t0 = g.start ? parseDay(g.start).getTime() : g.createdAt;
        const span = end - t0;
        if (span > 0) status = val >= g.target * clamp((now - t0) / span, 0, 1) ? 'ahead' : 'behind';
      }
    }
    if (status !== 'done' && s.moves.length) {
      // Projection : rythme moyen des 90 derniers jours (au moins 14 jours de recul).
      const first = s.moves.reduce((a, m) => (m.date < a ? m.date : a), today(new Date(now)));
      const from0 = Math.max(parseDay(first).getTime(), now - 90 * JOUR, g.start ? parseDay(g.start).getTime() : 0);
      const days = Math.max(14, (now - from0) / JOUR);
      const rate = goalValue(s, g, today(new Date(from0))) / days;
      if (rate > 0) eta = now + remaining / rate * JOUR;
    }
    return { val, pct, remaining, curNeeded, daysLeft, paceW, status, eta };
  }

  /* Prochaine alarme d'un rappel, strictement après `from` (ms). */
  function nextOcc(rem, from) {
    if (!rem || rem.freq === 'none') return null;
    const [hh, mm] = rem.time.split(':').map(Number);
    if (rem.freq === 'once') {
      if (!rem.date) return null;
      const t = parseDay(rem.date);
      t.setHours(hh, mm, 0, 0);
      return t.getTime() > from ? t.getTime() : null;
    }
    const c = new Date(from);
    c.setHours(hh, mm, 0, 0);
    if (rem.freq === 'daily') { if (c.getTime() <= from) c.setDate(c.getDate() + 1); return c.getTime(); }
    if (rem.freq === 'weekly') {
      c.setDate(c.getDate() + (rem.wd - c.getDay() + 7) % 7);
      if (c.getTime() <= from) c.setDate(c.getDate() + 7);
      return c.getTime();
    }
    if (rem.freq === 'monthly') {
      let y = c.getFullYear(), m = c.getMonth();
      for (let i = 0; i < 3; i++) {
        const dim = new Date(y, m + 1, 0).getDate();
        const t = new Date(y, m, rem.md === -1 ? dim : Math.min(rem.md, dim), hh, mm, 0, 0).getTime();
        if (t > from) return t;
        if (++m > 11) { m = 0; y++; }
      }
    }
    return null;
  }
  /* Jour de paie d'un mois donné pour une entrée récurrente. */
  function payday(r, y, m) {
    const dim = new Date(y, m + 1, 0).getDate();
    const [hh, mm] = r.time.split(':').map(Number);
    return new Date(y, m, r.day === -1 ? dim : Math.min(r.day, dim), hh, mm, 0, 0);
  }
  /* Entrées récurrentes attendues aujourd'hui ou en retard ce mois-ci. */
  function duePays(s, now = Date.now()) {
    const d = new Date(now), month = ym(d);
    return s.settings.recurring.filter(r => r.last !== month && payday(r, d.getFullYear(), d.getMonth()).getTime() <= now);
  }

  /* ---------- séries et badges ---------- */
  function streak(s, now = Date.now()) {
    const weeks = new Set(s.moves.filter(m => m.type === 'in').map(m => weekNo(m.date)));
    if (!weeks.size) return { cur: 0, best: 0 };
    let w = weekNo(today(new Date(now)));
    if (!weeks.has(w)) w--;
    let c = 0;
    while (weeks.has(w)) { c++; w--; }
    const sorted = [...weeks].sort((a, b) => a - b);
    let best = 1, run = 1;
    for (let i = 1; i < sorted.length; i++) { run = sorted[i] === sorted[i - 1] + 1 ? run + 1 : 1; best = Math.max(best, run); }
    return { cur: c, best: Math.max(best, c) };
  }
  const BADGES = [
    ['first', 'Première entrée', 'Tu as enregistré ta première entrée.'],
    ['ten', '10 entrées', 'Dix entrées enregistrées : la régularité paie.'],
    ['ep100k', '100 000 FCFA', 'Ton épargne a dépassé 100 000 FCFA.'],
    ['ep500k', '500 000 FCFA', 'Ton épargne a dépassé 500 000 FCFA.'],
    ['ep1m', 'Premier million', 'Ton épargne a dépassé 1 000 000 FCFA.'],
    ['ep5m', '5 millions', 'Ton épargne a dépassé 5 000 000 FCFA.'],
    ['goal', 'Objectif atteint', 'Tu as atteint un de tes objectifs.'],
    ['s4', '4 semaines d’affilée', 'Une entrée chaque semaine pendant 4 semaines.'],
    ['s12', '12 semaines d’affilée', 'Une entrée chaque semaine pendant 12 semaines.'],
    ['budget', 'Budget tenu', 'Un mois complet sous ton budget dépenses.'],
    ['tx', 'Envoi suivi', 'Premier envoi au pays enregistré, frais compris.'],
    ['vault', 'Coffre chiffré', 'Synchronisation chiffrée activée.']
  ];
  function earned(s, now = Date.now()) {
    const t = totals(s), sk = streak(s, now), ids = [];
    if (t.n >= 1) ids.push('first');
    if (t.n >= 10) ids.push('ten');
    if (t.balEp >= 1e5) ids.push('ep100k');
    if (t.balEp >= 5e5) ids.push('ep500k');
    if (t.balEp >= 1e6) ids.push('ep1m');
    if (t.balEp >= 5e6) ids.push('ep5m');
    if (s.goals.some(g => g.hits.includes(100))) ids.push('goal');
    if (sk.best >= 4) ids.push('s4');
    if (sk.best >= 12) ids.push('s12');
    if (s.settings.budget > 0) {
      const d = new Date(now), prev = ym(new Date(d.getFullYear(), d.getMonth() - 1, 1));
      if (monthIn(s, prev).xaf > 0 && monthSpend(s, prev).total <= s.settings.budget) ids.push('budget');
    }
    if (t.txN >= 1) ids.push('tx');
    if (s.local.sync.on) ids.push('vault');
    return ids;
  }

  /* ---------- messages d'encouragement ---------- */
  const MSG = {
    entree: [
      'Bien joué{n} ! {ep} rejoignent ton épargne.',
      'Encore une entrée bien rangée : {ep} de plus à l’abri.',
      'Bravo{n} ! {pe} % mis de côté, c’est le bon réflexe.',
      'Chaque dollar compte : ton épargne atteint {tot}.',
      'Tu construis ton avenir, une entrée après l’autre. Continue{n} !',
      'Belle entrée ! {dep} pour vivre, {ep} pour bâtir.'
    ],
    palier: {
      25: 'Un quart du chemin pour « {g} » ! Le plus dur, c’était de commencer.',
      50: 'Mi-parcours pour « {g} » ! Tu es sur la bonne voie{n}.',
      75: 'Plus que 25 % pour « {g} ». La ligne d’arrivée est en vue !',
      100: 'Objectif « {g} » atteint ! Bravo{n}, tu l’as fait.'
    },
    rappel: [
      'Une petite entrée et tu te rapproches encore.',
      'Garde le cap : chaque dollar mis de côté compte.',
      'Tu es plus près du but que tu ne le crois.',
      'Ta régularité fait toute la différence.',
      'Pense à enregistrer tes dernières entrées.',
      'Un pas aujourd’hui, et l’objectif se rapproche.'
    ],
    retard: '« {g} » prend un peu de retard : vise {r} par semaine pour rattraper.',
    avance: 'Tu es en avance sur « {g} ». Garde ce rythme{n} !',
    passe: 'La date de « {g} » est passée, mais rien n’est perdu : fixe une nouvelle échéance et continue.',
    jour: [
      'La discipline d’aujourd’hui, c’est la liberté de demain.',
      'Petit à petit, l’oiseau fait son nid.',
      'Ce que tu mets de côté aujourd’hui travaille pour toi demain.',
      'Pas besoin d’aller vite : il suffit de ne pas s’arrêter.',
      'Ton futur toi te remerciera pour chaque franc épargné.',
      'Les gros montants naissent de petites habitudes répétées.',
      'Tu as déjà fait le plus dur : commencer.',
      'Un objectif clair, un rythme régulier : c’est toute la méthode.',
      'Chaque entrée enregistrée est une décision prise pour toi{n}.',
      'Garde le cap : {pd} % pour vivre, {pe} % pour bâtir.',
      'Ce n’est pas le montant qui compte, c’est la régularité.',
      'Aujourd’hui est un bon jour pour te rapprocher de tes objectifs.',
      'Épargner, c’est se faire une promesse et la tenir.',
      'Tu bâtis quelque chose de solide, une entrée à la fois.'
    ]
  };
  const who = s => (s.settings.name ? ', ' + s.settings.name : '');
  const pctTxt = p => (p > 0 && p < 1 ? '<1' : String(Math.floor(Math.min(p, 999))));
  const dayKey = d => Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / JOUR);

  function entryMsg(s, m) {
    const tpl = MSG.entree[Math.floor(Math.random() * MSG.entree.length)];
    return fill(tpl, { n: who(s), ep: fcfa(m.ep), dep: fcfa(m.dep), pe: 100 - m.pct, tot: fcfa(totals(s).balEp) });
  }
  const milestoneMsg = (s, g, p) => fill(MSG.palier[p], { g: g.name, n: who(s) });
  function statusMsg(s, g, i, k) {
    if (i.status === 'behind' && i.paceW) return fill(MSG.retard, { g: g.name, r: fcfa(i.paceW) });
    if (i.status === 'ahead') return fill(MSG.avance, { g: g.name, n: who(s) });
    if (i.status === 'overdue') return fill(MSG.passe, { g: g.name });
    return fr(MSG.rappel[k % MSG.rappel.length]);
  }
  /* Texte d'alarme affiché sur l'appareil (peut contenir des montants : il ne quitte pas le téléphone). */
  function reminderText(s, g, i, now = Date.now()) {
    const k = Math.floor(now / 6e4);
    let body = fill('{p} % atteint · il reste {r}', { p: pctTxt(i.pct), r: fcfa(i.remaining) });
    if (i.curNeeded) body += fill(' (≈ {e} d’entrées)', { e: money(i.curNeeded, s.settings.entryCur, true) });
    body += '. ' + statusMsg(s, g, i, k);
    if (g.why) body += fill(' Rappelle-toi : {w}', { w: g.why });
    return { title: 'Tirelire · ' + g.name, body };
  }
  function dailyMsg(s, d = new Date()) {
    const k = dayKey(d);
    const act = s.goals.map(g => [g, goalInfo(s, g, d.getTime())]).filter(([, i]) => i.status !== 'done');
    if (act.length && k % 2) {
      const [g, i] = act[k % act.length];
      if (i.status === 'behind' || i.status === 'ahead' || i.status === 'overdue') return statusMsg(s, g, i, k);
      return fill('Tu en es à {p} % pour « {g} ». ', { p: pctTxt(i.pct), g: g.name }) + fr(MSG.rappel[k % MSG.rappel.length]);
    }
    return fill(MSG.jour[k % MSG.jour.length], { n: who(s), pd: s.settings.pctDep, pe: 100 - s.settings.pctDep });
  }

  /* Alarmes à confier au serveur de notifications : titres et heures seulement, jamais de montants. */
  function pushItems(s, now = Date.now(), days = 120) {
    const items = [], lim = now + days * JOUR;
    for (const g of s.goals) {
      if (g.rem.freq === 'none' || goalInfo(s, g, now).status === 'done') continue;
      let t = now;
      for (let k = 0; k < 150; k++) {
        const n = nextOcc(g.rem, t);
        if (!n || n > lim) break;
        items.push({ at: n, title: 'Tirelire · ' + g.name, body: fr(MSG.rappel[(k + g.id.length) % MSG.rappel.length]) + ' Ouvre Tirelire pour voir où tu en es.', tag: 'goal-' + g.id, view: 'objectifs' });
        t = n + 1000;
      }
    }
    const d = new Date(now);
    for (const r of s.settings.recurring) {
      for (let k = 0; k < 4; k++) {
        const p = payday(r, d.getFullYear(), d.getMonth() + k);
        if (p.getTime() <= now || p.getTime() > lim || (k === 0 && r.last === ym(d))) continue;
        items.push({ at: p.getTime(), title: 'Tirelire · Jour de paie', body: fill('As-tu reçu « {n} » ? Touche pour l’enregistrer en un geste.', { n: r.name }), tag: 'pay-' + r.id, view: 'accueil' });
      }
    }
    return items.sort((a, b) => a.at - b.at).slice(0, 600);
  }

  /* ---------- synchronisation : contenu partagé et fusion ---------- */
  const syncPayload = s => ({ v: 2, settings: s.settings, moves: s.moves, goals: s.goals, deleted: s.deleted, badges: s.badges });
  function merge(local, remote) {
    const del = { ...remote.deleted };
    for (const [k, v] of Object.entries(local.deleted)) del[k] = Math.max(del[k] || 0, v);
    const pick = (xs, ys) => {
      const m = new Map();
      for (const x of [...ys, ...xs]) { const o = m.get(x.id); if (!o || (x.up || 0) > (o.up || 0)) m.set(x.id, x); }
      return [...m.values()].filter(x => !(del[x.id] >= (x.up || 0)));
    };
    const badges = { ...remote.badges };
    for (const [k, v] of Object.entries(local.badges)) badges[k] = badges[k] ? Math.min(badges[k], v) : v;
    return normalize({
      v: 2, rev: local.rev,
      settings: (local.settings.up || 0) >= (remote.settings.up || 0) ? local.settings : remote.settings,
      moves: pick(local.moves, remote.moves), goals: pick(local.goals, remote.goals),
      deleted: del, badges, snooze: local.snooze, local: local.local
    });
  }

  /* ---------- stockage IndexedDB partagé (page + service worker) ---------- */
  let dbp = null;
  function openDB() {
    if (!dbp) {
      dbp = new Promise((res, rej) => {
        const r = indexedDB.open('tirelire', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => res(r.result);
        r.onerror = () => { dbp = null; rej(r.error); };
      });
    }
    return dbp;
  }
  const IDB = {
    async get(k) {
      const db = await openDB();
      return new Promise((res, rej) => {
        const q = db.transaction('kv', 'readonly').objectStore('kv').get(k);
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
    },
    async set(k, v) {
      const db = await openDB();
      return new Promise((res, rej) => {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(v, k);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
        tx.onabort = () => rej(tx.error);
      });
    }
  };

  root.TL = {
    FX_TTL, fxClean, fxBase, JOUR, PALIERS, API, CURS, SYM, CATS, BADGES, pad, isDay, today, ym, parseDay, num, fcfa, money, eur, rateTxt, fr, fill,
    xrOf, conv, split, uid, blank, normalize, totals, monthSpend, monthIn, goalValue, goalInfo, shareOf, nextOcc, payday, duePays,
    streak, earned, pctTxt, entryMsg, milestoneMsg, statusMsg, reminderText, dailyMsg, pushItems, syncPayload, merge, IDB
  };
})(self);
