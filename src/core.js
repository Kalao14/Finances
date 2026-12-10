/* Tirelire · logique partagée entre la page et le service worker.
   Aucune dépendance au DOM : ce fichier est aussi chargé par sw.js. */
(function (root) {
  'use strict';

  const PARITE = 655.957;            // 1 € = 655,957 FCFA (parité fixe BEAC / BCEAO)
  const JOUR = 864e5;
  const PALIERS = [25, 50, 75, 100];

  /* ---------- dates locales (jamais toISOString) ---------- */
  const pad = n => String(n).padStart(2, '0');
  const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const today = (d = new Date()) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  function parseDay(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }

  /* ---------- nombres ---------- */
  const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const nfE = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
  const nfE0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, minimumFractionDigits: 0 });
  const nfR = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });
  const num = n => nf0.format(Math.round(n) || 0).replace(/\u202f/g, '\u00a0');
  const fcfa = n => num(n) + ' FCFA';
  const eur = n => nfE.format(n || 0).replace(/\u202f/g, '\u00a0');
  const eur0 = n => nfE0.format(Math.ceil(n || 0)).replace(/\u202f/g, '\u00a0');
  const rateTxt = r => nfR.format(r);

  /* Typographie française : espaces insécables avant ! ? ; : et dans « ». */
  const fr = s => s.replace(/ ([!?;])/g, ' $1').replace(/ :/g, ' :').replace(/« /g, '« ').replace(/ »/g, ' »');
  const fill = (tpl, v) => fr(tpl.replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? '')));

  /* ---------- conversion et répartition ----------
     Calcul en entiers (centimes × taux en millièmes) pour un arrondi exact. */
  function convert(montantEur, rate, pctDep) {
    const cents = Math.round(montantEur * 100);
    const milli = Math.round(rate * 1000);
    const xaf = Math.round(cents * milli / 1e5);
    const dep = Math.round(xaf * pctDep / 100);
    return { xaf, dep, ep: xaf - dep };
  }

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /* ---------- état ---------- */
  function blank() {
    return {
      v: 1, rev: 0,
      settings: { rate: PARITE, pctDep: 20, name: '', sound: true, lastDaily: '', cheerHidden: '', lastBackup: 0, tipAt: 0, hideInstall: false, persisted: false },
      moves: [], goals: [], snooze: {}
    };
  }
  const str = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');
  const fin = (n, d = 0) => (typeof n === 'number' && isFinite(n) ? n : d);
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  /* Valide et nettoie un état (chargement, import de sauvegarde, service worker). */
  function normalize(raw) {
    const s = blank();
    if (!raw || typeof raw !== 'object') return s;
    s.rev = fin(raw.rev);
    const r = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    const rate = fin(r.rate, PARITE);
    s.settings.rate = rate > 0 && rate < 1e6 ? Math.round(rate * 1000) / 1000 : PARITE;
    s.settings.pctDep = clamp(Math.round(fin(r.pctDep, 20)), 0, 100);
    s.settings.name = str(r.name, 30);
    s.settings.sound = r.sound !== false;
    s.settings.lastDaily = isDay(r.lastDaily) ? r.lastDaily : '';
    s.settings.cheerHidden = isDay(r.cheerHidden) ? r.cheerHidden : '';
    s.settings.lastBackup = fin(r.lastBackup);
    s.settings.tipAt = fin(r.tipAt);
    s.settings.hideInstall = !!r.hideInstall;
    s.settings.persisted = !!r.persisted;

    const seen = new Set();
    for (const m of Array.isArray(raw.moves) ? raw.moves : []) {
      if (!m || typeof m !== 'object' || !isDay(m.date)) continue;
      let id = str(m.id, 40) || uid();
      if (seen.has(id)) id = uid();
      seen.add(id);
      const at = fin(m.at, Date.now()), note = str(m.note, 80);
      if (m.type === 'in') {
        const e = Math.round(fin(m.eur) * 100) / 100;
        if (!(e > 0) || e > 1e8) continue;
        const mr = fin(m.rate, 0) > 0 ? Math.round(m.rate * 1000) / 1000 : s.settings.rate;
        const pct = clamp(Math.round(fin(m.pct, s.settings.pctDep)), 0, 100);
        s.moves.push(Object.assign({ id, type: 'in', date: m.date, eur: e, rate: mr, pct }, convert(e, mr, pct), { note, at }));
      } else if (m.type === 'out') {
        const x = Math.round(fin(m.xaf));
        if (!(x > 0) || x > 1e11) continue;
        const e = fin(m.eur) > 0 ? Math.round(m.eur * 100) / 100 : 0;
        s.moves.push({ id, type: 'out', basket: m.basket === 'ep' ? 'ep' : 'dep', date: m.date, xaf: x, eur: e, note, at });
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
      s.goals.push({
        id, name, target,
        basis: ['ep', 'dep', 'in'].includes(g.basis) ? g.basis : 'ep',
        start: isDay(g.start) ? g.start : null,
        deadline: isDay(g.deadline) ? g.deadline : null,
        rem: {
          freq: ['none', 'daily', 'weekly', 'monthly', 'once'].includes(rm.freq) ? rm.freq : 'none',
          time: /^\d{2}:\d{2}$/.test(rm.time || '') ? rm.time : '09:00',
          wd: clamp(Math.round(fin(rm.wd, 1)), 0, 6),
          md: md === -1 ? -1 : clamp(md, 1, 28),
          date: isDay(rm.date) ? rm.date : null
        },
        why: str(g.why, 140),
        hits: Array.isArray(g.hits) ? PALIERS.filter(p => g.hits.includes(p)) : [],
        next: fin(g.next) || null,
        last: fin(g.last) || null,
        createdAt: fin(g.createdAt, Date.now())
      });
    }
    if (raw.snooze && typeof raw.snooze === 'object') {
      for (const [k, v] of Object.entries(raw.snooze)) if (gseen.has(k) && fin(v) > 0) s.snooze[k] = v;
    }
    return s;
  }

  /* ---------- calculs ---------- */
  function totals(s) {
    const t = { inX: 0, inE: 0, n: 0, dep: 0, ep: 0, outDep: 0, outEp: 0 };
    for (const m of s.moves) {
      if (m.type === 'in') { t.inX += m.xaf; t.inE += m.eur; t.n++; t.dep += m.dep; t.ep += m.ep; }
      else if (m.basket === 'dep') t.outDep += m.xaf;
      else t.outEp += m.xaf;
    }
    t.inE = Math.round(t.inE * 100) / 100;
    t.balDep = t.dep - t.outDep;
    t.balEp = t.ep - t.outEp;
    return t;
  }

  function goalValue(s, g) {
    let v = 0;
    for (const m of s.moves) {
      if (g.start && m.date < g.start) continue;
      if (m.type === 'in') v += g.basis === 'in' ? m.xaf : g.basis === 'ep' ? m.ep : m.dep;
      else if (g.basis !== 'in' && m.basket === g.basis) v -= m.xaf;
    }
    return v;
  }

  /* Part de chaque nouvelle entrée qui alimente l'objectif (pour estimer les € à recevoir). */
  const share = (s, g) => (g.basis === 'in' ? 1 : g.basis === 'ep' ? (100 - s.settings.pctDep) / 100 : s.settings.pctDep / 100);

  function goalInfo(s, g, now = Date.now()) {
    const val = goalValue(s, g);
    const pct = g.target > 0 ? Math.max(0, val) / g.target * 100 : 0;
    const remaining = Math.max(0, g.target - val);
    const sh = share(s, g);
    const eurNeeded = sh > 0 ? remaining / s.settings.rate / sh : null;
    let daysLeft = null, paceW = null, status = remaining <= 0 ? 'done' : null;
    if (g.deadline && status !== 'done') {
      const end = parseDay(g.deadline).getTime() + JOUR;
      daysLeft = Math.ceil((end - now) / JOUR);
      if (daysLeft <= 0) status = 'overdue';
      else {
        paceW = remaining / Math.max(daysLeft / 7, 1 / 7);
        const t0 = g.start ? parseDay(g.start).getTime() : g.createdAt;
        const span = end - t0;
        if (span > 0) {
          const expected = g.target * clamp((now - t0) / span, 0, 1);
          status = val >= expected ? 'ahead' : 'behind';
        }
      }
    }
    return { val, pct, remaining, eurNeeded, daysLeft, paceW, status };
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
    if (rem.freq === 'daily') {
      if (c.getTime() <= from) c.setDate(c.getDate() + 1);
      return c.getTime();
    }
    if (rem.freq === 'weekly') {
      c.setDate(c.getDate() + (rem.wd - c.getDay() + 7) % 7);
      if (c.getTime() <= from) c.setDate(c.getDate() + 7);
      return c.getTime();
    }
    if (rem.freq === 'monthly') {
      let y = c.getFullYear(), m = c.getMonth();
      for (let i = 0; i < 3; i++) {
        const dim = new Date(y, m + 1, 0).getDate();
        const day = rem.md === -1 ? dim : Math.min(rem.md, dim);
        const t = new Date(y, m, day, hh, mm, 0, 0).getTime();
        if (t > from) return t;
        if (++m > 11) { m = 0; y++; }
      }
    }
    return null;
  }

  /* ---------- messages d'encouragement ---------- */
  const MSG = {
    entree: [
      'Bien joué{n} ! {ep} rejoignent ton épargne.',
      'Encore une entrée bien rangée : {ep} de plus à l’abri.',
      'Bravo{n} ! {pe} % mis de côté, c’est le bon réflexe.',
      'Chaque euro compte : ton épargne atteint {tot}.',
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
      'Garde le cap : chaque euro mis de côté compte.',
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
    const t = totals(s);
    const tpl = MSG.entree[Math.floor(Math.random() * MSG.entree.length)];
    return fill(tpl, { n: who(s), ep: fcfa(m.ep), dep: fcfa(m.dep), pe: 100 - m.pct, tot: fcfa(t.balEp) });
  }
  const milestoneMsg = (s, g, p) => fill(MSG.palier[p], { g: g.name, n: who(s) });

  function statusMsg(s, g, i, k) {
    if (i.status === 'behind' && i.paceW) return fill(MSG.retard, { g: g.name, r: fcfa(i.paceW) });
    if (i.status === 'ahead') return fill(MSG.avance, { g: g.name, n: who(s) });
    if (i.status === 'overdue') return fill(MSG.passe, { g: g.name });
    return fr(MSG.rappel[k % MSG.rappel.length]);
  }

  function reminderText(s, g, i, now = Date.now()) {
    const k = Math.floor(now / 6e4);
    let body = fill('{p} % atteint · il reste {r}', { p: pctTxt(i.pct), r: fcfa(i.remaining) });
    if (i.eurNeeded) body += fill(' (≈ {e} d’entrées)', { e: eur0(i.eurNeeded) });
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
    PARITE, JOUR, PALIERS, pad, isDay, today, parseDay, num, fcfa, eur, eur0, rateTxt, fr, fill,
    convert, uid, blank, normalize, totals, goalValue, goalInfo, nextOcc, pctTxt,
    entryMsg, milestoneMsg, statusMsg, reminderText, dailyMsg, IDB
  };
})(self);
