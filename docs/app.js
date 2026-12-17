/* Tirelire · interface de la page (v2) */
{
'use strict';
const T = self.TL, C = self.TLC;
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VIEWS = ['accueil', 'objectifs', 'historique', 'reglages'];
const BASIS = { ep: 'Panier épargne', dep: 'Panier dépenses', in: 'Toutes les entrées' };
const WD = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const UNIT = { USD: '$', EUR: '€', XAF: 'FCFA', RUB: '₽' };
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const coarse = matchMedia('(pointer: coarse)').matches;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const fLong = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const fMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const fMonthOnly = new Intl.DateTimeFormat('fr-FR', { month: 'long' });
const fMon = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
const fNext = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fTime = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const PRESETS = [
  { name: 'Fonds d’urgence', target: 500000, basis: 'ep', label: '500 000 F' },
  { name: 'Premier million', target: 1000000, basis: 'ep', label: '1 000 000 F' },
  { name: 'Entrées du mois', usd: 1500, basis: 'in', month: true, label: '1 500 $' },
  { name: 'Grand projet', target: 5000000, basis: 'ep', year: true, label: '5 000 000 F' }
];

let st = T.blank();
let store = 'idb', dirty = false, saveTimer = 0, swReg = null, installEvt = null, view = 'accueil';
let editEntry = null, entryRid = '', editOut = null, editTx = null, editGoal = null, editRec = null;
let histF = 'all', actx = null, warned = false, locked = false, hiddenAt = 0, pinBuf = '', fails = 0, waitUntil = 0;
let syncBusy = false, syncAgain = false, syncTimer = 0, derived = null, pushTimer = 0;
const alarmQ = [];

/* ================= stockage ================= */
async function load() {
  let raw = null;
  try { raw = await T.IDB.get('state'); } catch { store = 'ls'; }
  if (!raw) { try { const s = localStorage.getItem('tirelire'); if (s) raw = JSON.parse(s); } catch { if (store === 'ls') store = 'mem'; } }
  st = T.normalize(raw);
}
function save(o = {}) {
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 150);
  if (o.sync !== false) { syncSoon(); pushSoon(); }
}
async function flush() {
  clearTimeout(saveTimer); saveTimer = 0;
  if (!dirty) return;
  dirty = false;
  st.rev = (st.rev || 0) + 1;
  if (store === 'idb') { try { await T.IDB.set('state', st); return; } catch { store = 'ls'; } }
  if (store === 'ls') { try { localStorage.setItem('tirelire', JSON.stringify(st)); return; } catch { store = 'mem'; } }
  if (!warned) { warned = true; toast('Stockage indisponible : tes données ne seront pas gardées après fermeture.', { ms: 8000 }); }
}
async function refresh() {
  if (store !== 'idb' || dirty) return;
  try { const raw = await T.IDB.get('state'); if (raw && (raw.rev || 0) > (st.rev || 0)) { st = T.normalize(raw); render(); } } catch { /* rien */ }
}
function persist() {
  if (st.local.persisted || !navigator.storage || !navigator.storage.persist) return;
  navigator.storage.persist().then(ok => { if (ok) { st.local.persisted = true; save({ sync: false }); } }).catch(() => {});
}

/* ================= outils ================= */
const short = d => fShort.format(T.parseDay(d));
const long = d => fLong.format(T.parseDay(d));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const byDate = (a, b) => b.date.localeCompare(a.date) || b.at - a.at;
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'objectif';
const radio = n => (document.querySelector(`input[name="${n}"]:checked`) || {}).value;
function setRadio(n, v) { for (const r of $$(`input[name="${n}"]`)) r.checked = r.value === v; }
const fmtIn = n => String(n).replace('.', ',');
const now = () => Date.now();
/* Équivalent d'un montant en FCFA dans la devise d'affichage (dollar par défaut). */
function equiv(xaf) {
  const c = st.settings.showCur, xr = T.xrOf(st, c);
  return xr ? '≈ ' + T.money(xaf / xr, c) : '';
}
/* Accepte 1500 · 1 500,50 · 1.500,50 · 1,500.50 · 1500.5 */
function parseAmount(v) {
  let s = String(v || '').replace(/[\s\u00a0\u202f€$₽]/g, '').replace(/f(cfa)?$/i, '');
  if (!s) return NaN;
  const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
  if (c > -1 && d > -1) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (c > -1) s = (s.match(/,/g).length > 1) ? s.replace(/,/g, '') : s.replace(',', '.');
  else if (d > -1 && s.match(/\./g).length > 1) s = s.replace(/\./g, '');
  return /^\d+(\.\d+)?$|^\.\d+$/.test(s) ? parseFloat(s) : NaN;
}
function greet() {
  const h = new Date().getHours(), w = h >= 5 && h < 18 ? 'Bonjour' : 'Bonsoir';
  return st.settings.name ? `${w}, ${st.settings.name}` : w;
}
function widths(root) {
  const els = root.querySelectorAll('[data-w]'), hs = root.querySelectorAll('[data-h]');
  requestAnimationFrame(() => {
    for (const el of els) el.style.width = el.dataset.w + '%';
    for (const el of hs) el.style.height = el.dataset.h + '%';
  });
}
function err(sel, msg) { const p = $(sel); p.textContent = T.fr(msg); p.hidden = false; }
const fxSrc = () => (st.local.fx ? `taux du ${short(st.local.fx.day)}` : '');

/* ================= rendu ================= */
function render() {
  document.body.classList.toggle('masked', !!st.local.masked);
  $('#maskBtn').setAttribute('aria-pressed', String(!!st.local.masked));
  $('#maskBtn use').setAttribute('href', st.local.masked ? '#i-eye-off' : '#i-eye');
  renderHome(); renderGoals(); renderHistory(); renderSettings();
}

function renderHome() {
  const s = st.settings, t = T.totals(st), sk = T.streak(st);
  $('#hello').textContent = greet();
  $('#totX').textContent = T.num(t.inX);
  $('#totE').textContent = equiv(t.inX);
  $('#totN').textContent = t.n + (t.n > 1 ? ' entrées' : ' entrée');
  const stk = $('#streak');
  stk.hidden = sk.cur < 2;
  stk.innerHTML = `<svg class="i"><use href="#i-flame"/></svg>${sk.cur} semaines`;
  const last = st.moves.filter(m => m.type === 'in').sort(byDate)[0];
  $('#lastIn').textContent = last ? T.fr(`Dernière : +${T.money(last.amt, last.cur)} le ${short(last.date)}`) : 'Aucune entrée pour l’instant';
  const xr = T.xrOf(st, s.entryCur);
  $('#rateTxt').textContent = s.entryCur === 'XAF' ? '' : xr ? `1 ${UNIT[s.entryCur]} = ${T.rateTxt(xr, 2)} FCFA` : 'taux du jour indisponible';
  $('#pD').textContent = s.pctDep;
  $('#pE').textContent = 100 - s.pctDep;

  const d = Math.max(0, t.balDep), e = Math.max(0, t.balEp), sum = d + e;
  const wd = sum ? d / sum * 100 : s.pctDep;
  $('#barD').style.width = wd + '%';
  $('#barE').style.width = (100 - wd) + '%';
  $('#barD').hidden = sum > 0 && d === 0;
  $('#barE').hidden = sum > 0 && e === 0;
  $('#bar').classList.toggle('idle', !sum);
  $('#bar').setAttribute('aria-label', `Disponible : dépenses ${T.fcfa(t.balDep)}, épargne ${T.fcfa(t.balEp)}`);
  $('#bD').textContent = T.num(t.balDep);
  $('#bD').parentElement.classList.toggle('neg', t.balDep < 0);
  $('#bDe').textContent = equiv(t.balDep);
  $('#bDs').textContent = t.balDep < 0 ? T.fr(`Dépassé de ${T.fcfa(-t.balDep)} !`) : `Reçu ${T.num(t.dep)} · sorti ${T.num(t.outDep)}`;
  $('#bDs').classList.toggle('neg', t.balDep < 0);
  $('#bE').textContent = T.num(t.balEp);
  $('#bE').parentElement.classList.toggle('neg', t.balEp < 0);
  $('#bEe').textContent = equiv(t.balEp);
  $('#bEs').textContent = `Reçu ${T.num(t.ep)} · sorti ${T.num(t.outEp)}`;
  renderPay(); renderBudget(); renderCheer(); renderInstallCard(); renderTip(); renderFocus(); renderRecent();
}

function renderPay() {
  $('#payCard').innerHTML = T.duePays(st).map(r => {
    const xr = T.xrOf(st, r.cur);
    return `<article class="pay"><p class="k2">Jour de paie</p><p><b>${esc(r.name)}</b> : <span class="m">${esc(T.money(r.amt, r.cur))}${xr ? ' ≈ ' + esc(T.fcfa(T.conv(r.amt, xr))) : ''}</span>. ${esc(T.fr('Tu l’as reçu ?'))}</p>` +
      `<div class="btns"><button class="btn primary" type="button" data-pay="${esc(r.id)}">Enregistrer</button><button class="btn ghost" type="button" data-pay-edit="${esc(r.id)}">Autre montant</button><button class="btn ghost" type="button" data-pay-skip="${esc(r.id)}">Pas ce mois-ci</button></div></article>`;
  }).join('');
}

function renderBudget() {
  const el = $('#budgetCard'), b = st.settings.budget, ms = T.monthSpend(st), mi = T.monthIn(st);
  if (!b && !ms.total) { el.innerHTML = ''; return; }
  const pct = b ? ms.total / b * 100 : 0;
  const cats = Object.entries(ms.by).sort((a, z) => z[1] - a[1]).slice(0, 4), max = cats.length ? cats[0][1] : 1;
  const line = b
    ? `<div class="meter ${pct >= 100 ? 'over' : pct >= 80 ? 'warn' : ''}"><i data-w="${Math.min(100, pct).toFixed(1)}"></i></div><p class="g-s m">${esc(T.fr(pct >= 100 ? `Budget dépassé de ${T.fcfa(ms.total - b)}` : `Il reste ${T.fcfa(b - ms.total)} ce mois-ci`))} · ${Math.round(pct)} %</p>`
    : `<p class="g-s m">${esc(T.fr(`Ton panier dépenses a reçu ${T.fcfa(mi.dep)} ce mois-ci.`))}</p>`;
  el.innerHTML = `<article class="card"><div class="bud-h"><h2>Dépenses de ${esc(fMonthOnly.format(new Date()))}</h2><a class="more" href="#reglages">${b ? 'Budget' : 'Fixer un budget'}</a></div>` +
    `<p class="bud-v m">${esc(T.num(ms.total))} <small>${b ? 'FCFA sur ' + esc(T.fcfa(b)) : 'FCFA'}</small></p>${line}` +
    (cats.length ? `<div class="rows">${cats.map(([c, v]) => `<div class="rw"><span>${esc(c)}</span><span class="tr"><i data-w="${(v / max * 100).toFixed(1)}"></i></span><b class="m">${esc(T.num(v))}</b></div>`).join('')}</div>` : '') + '</article>';
  widths(el);
}

function renderCheer() {
  $('#cheerTxt').textContent = T.dailyMsg(st);
  $('#cheer').hidden = st.local.cheerHidden === T.today();
}

function renderInstallCard() {
  const el = $('#installCard');
  if (standalone() || st.local.hideInstall || (!installEvt && !isIOS)) { el.innerHTML = ''; return; }
  const txt = installEvt ? 'Installe Tirelire sur ton téléphone : une icône sur l’écran d’accueil, en plein écran, même hors connexion.'
    : 'Pour installer Tirelire sur ton iPhone : dans Safari, touche Partager puis « Sur l’écran d’accueil ».';
  el.innerHTML = `<article class="tip green"><p>${esc(T.fr(txt))}</p><div class="btns">` +
    (installEvt ? '<button class="btn primary" type="button" data-install><svg class="i"><use href="#i-phone"/></svg>Installer</button>' : '') +
    `<button class="btn ghost" type="button" data-hide-install>${installEvt ? 'Plus tard' : 'OK'}</button></div></article>`;
}

function renderTip() {
  const L = st.local;
  const due = !L.sync.on && st.moves.length >= 3 && now() - Math.max(L.lastBackup, L.tipAt) > 30 * T.JOUR;
  $('#tipCard').innerHTML = due
    ? `<article class="tip"><p>${esc(T.fr('Tes données ne sont que sur ce téléphone. Active la synchronisation chiffrée ou exporte une sauvegarde pour ne rien perdre.'))}</p>` +
      '<div class="btns"><button class="btn dark" type="button" data-sync-on>Synchroniser</button><button class="btn ghost" type="button" data-backup>Exporter</button><button class="btn ghost" type="button" data-tip-later>Plus tard</button></div></article>'
    : '';
}

function renderFocus() {
  const el = $('#focus');
  if (!st.goals.length) {
    el.innerHTML = `<article class="tip green"><p><b>${esc(T.fr('Fixe ton premier objectif.'))}</b> ${esc(T.fr('Tirelire suit ta progression et t’envoie des alarmes avec des messages d’encouragement.'))}</p>` +
      '<div class="btns"><button class="btn primary" type="button" data-new-goal>Créer un objectif</button></div></article>';
    return;
  }
  const act = st.goals.map(g => [g, T.goalInfo(st, g)]).filter(([, i]) => i.status !== 'done');
  if (!act.length) {
    el.innerHTML = `<article class="tip green"><p><b>${esc(T.fr('Tous tes objectifs sont atteints. Bravo !'))}</b> ${esc(T.fr('Fixe le prochain pour garder l’élan.'))}</p>` +
      '<div class="btns"><button class="btn primary" type="button" data-new-goal>Nouvel objectif</button></div></article>';
    return;
  }
  act.sort(([, a], [, b]) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || b.pct - a.pct);
  el.innerHTML = goalCard(act[0][0], true);
  widths(el);
}

function moveRow(m) {
  const d = T.parseDay(m.date);
  const day = `<span class="mv-d">${d.getDate()}<small>${esc(fMon.format(d).replace('.', ''))}</small></span>`;
  if (m.type === 'in') {
    return `<li><button class="mv in" type="button" data-move="${esc(m.id)}">${day}<span class="mv-n"><span>${esc(m.note || 'Entrée')}</span>` +
      `<small class="m">${esc(T.fcfa(m.xaf))}${m.cur !== 'XAF' ? ' · 1 ' + UNIT[m.cur] + ' = ' + esc(T.rateTxt(m.xr, 2)) : ''}</small></span><span class="mv-a m">+${esc(T.money(m.amt, m.cur))}</span></button></li>`;
  }
  if (m.type === 'tx') {
    return `<li><button class="mv tx" type="button" data-move="${esc(m.id)}">${day}<span class="mv-n"><span>${esc(m.note || 'Envoi · ' + (m.svc || 'au pays'))}</span>` +
      `<small class="m">${esc(T.fr(`reçu ${T.fcfa(m.recv)} · coût ${T.num(m.xaf - m.recv)}`))}</small></span><span class="mv-a m">−${esc(T.money(m.amt + m.fee, m.cur))}</span></button></li>`;
  }
  const lbl = m.basket === 'dep' ? (m.cat || 'Dépense') : 'Retrait d’épargne';
  return `<li><button class="mv out" type="button" data-move="${esc(m.id)}">${day}<span class="mv-n"><span>${esc(m.note || lbl)}</span>` +
    `<small class="m">${esc(m.basket === 'dep' ? (m.note && m.cat ? m.cat : 'Panier dépenses') : 'Panier épargne')}${m.cur !== 'XAF' ? ' · ' + esc(T.money(m.amt, m.cur)) : ''}</small></span><span class="mv-a m">−${esc(T.fcfa(m.xaf))}</span></button></li>`;
}

function renderRecent() {
  const list = [...st.moves].sort(byDate).slice(0, 5);
  $('#recent').innerHTML = list.length ? list.map(moveRow).join('')
    : `<li class="empty"><b>Aucune entrée</b>${esc(T.fr('Touche + pour enregistrer ton premier montant en dollars : il sera converti en FCFA et réparti tout seul.'))}</li>`;
}

function remText(g, withNext = true) {
  const r = g.rem, h = r.time;
  let t = r.freq === 'daily' ? `Chaque jour à ${h}` : r.freq === 'weekly' ? `Chaque ${WD[r.wd]} à ${h}`
    : r.freq === 'monthly' ? (r.md === -1 ? `Le dernier jour du mois à ${h}` : `Le ${r.md === 1 ? '1er' : r.md} de chaque mois à ${h}`)
    : r.freq === 'once' && r.date ? `Le ${long(r.date)} à ${h}` : '';
  if (withNext) { if (g.next) t += ' · prochaine : ' + fNext.format(g.next); else if (r.freq === 'once') t += ' · passée'; }
  return T.fr(t);
}

function goalCard(g, focus) {
  const i = T.goalInfo(st, g), done = i.status === 'done', w = Math.min(100, i.pct);
  let lines;
  if (done) {
    const extra = Math.max(0, i.val) - g.target;
    lines = `<p class="g-s"><span class="chip">Atteint</span> <span class="m">${extra > 0 ? esc(T.fr(`avec ${T.fcfa(extra)} de plus. Bravo !`)) : 'Bravo !'}</span></p>`;
  } else {
    lines = `<p class="g-s m">Reste <b>${esc(T.fcfa(i.remaining))}</b>${i.curNeeded ? ` · ≈ <b>${esc(T.money(i.curNeeded, st.settings.entryCur, true))}</b> d’entrées` : ''}</p>`;
    if (g.deadline) {
      const chip = i.status === 'overdue' ? '<span class="chip warn">Date passée</span>' : i.status === 'behind' ? '<span class="chip warn">En retard</span>' : '<span class="chip">Dans les temps</span>';
      lines += `<p class="g-s">${chip}${i.daysLeft > 0 ? ` ${i.daysLeft} j restants · vise <b class="m">${esc(T.fcfa(i.paceW))}</b> par semaine` : ''}</p>`;
    }
    if (st.moves.length) lines += `<p class="g-s">${i.eta ? esc(T.fr(`À ce rythme : atteint vers le ${fLong.format(i.eta)}`)) : esc('Pas encore de rythme mesurable : chaque entrée compte.')}</p>`;
  }
  const rem = g.rem.freq !== 'none' && !done ? `<p class="g-r"><svg class="i"><use href="#i-bell"/></svg><span>${esc(remText(g))}</span></p>` : '';
  const meta = [BASIS[g.basis] + (g.basis !== 'in' && g.share < 100 ? ` (${g.share} %)` : ''), g.start ? 'depuis le ' + short(g.start) : '', g.deadline ? 'avant le ' + long(g.deadline) : ''].filter(Boolean).join(' · ');
  const actions = focus ? '' : `<div class="btns"><button class="btn sm ghost" type="button" data-edit-goal="${esc(g.id)}">Modifier</button>` +
    (g.rem.freq !== 'none' && !done ? `<button class="btn sm ghost" type="button" data-cal="${esc(g.id)}"><svg class="i"><use href="#i-cal"/></svg>Alarme dans l’agenda</button>` : '') + '</div>';
  return `<article class="card goal${done ? ' done' : ''}${focus ? ' focus' : ''}">` +
    (focus ? '<div class="card-h"><h2>Objectif en cours</h2><a class="more" href="#objectifs">Tous les objectifs</a></div>' : '') +
    `<div class="g-h"><div><h3>${esc(g.name)}</h3><p class="g-m">${esc(meta)}</p></div><p class="g-p">${esc(T.pctTxt(i.pct))}<small>&nbsp;%</small></p></div>` +
    `<div class="meter" role="progressbar" aria-label="Progression" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(w)}"><i data-w="${w.toFixed(2)}"></i><b class="tick" data-l="25"></b><b class="tick" data-l="50"></b><b class="tick" data-l="75"></b></div>` +
    `<p class="g-v m"><b>${esc(T.num(Math.max(0, i.val)))}</b> sur ${esc(T.fcfa(g.target))}</p>${lines}${rem}${actions}</article>`;
}

const presetBtns = () => PRESETS.map((p, i) => `<button type="button" data-preset="${i}">${esc(p.name)}<small>${esc(p.label)}</small></button>`).join('');

function renderGoals() {
  const el = $('#goals');
  if (!st.goals.length) {
    el.innerHTML = `<article class="card empty"><b>Aucun objectif pour l’instant</b>${esc(T.fr('Choisis un modèle ou crée le tien : montant à atteindre, date limite et alarme de rappel.'))}` +
      `<div class="presets">${presetBtns()}</div><div class="btns"><button class="btn primary" type="button" data-new-goal>Créer un objectif</button></div></article>`;
  } else {
    const rows = st.goals.map(g => [g, T.goalInfo(st, g)]);
    const act = rows.filter(([, i]) => i.status !== 'done'), done = rows.filter(([, i]) => i.status === 'done');
    el.innerHTML = act.map(([g]) => goalCard(g)).join('') + (done.length ? '<p class="sec-t">Atteints</p>' + done.map(([g]) => goalCard(g)).join('') : '');
  }
  widths(el);
  renderNotifCard();
  const sk = T.streak(st), n = Object.keys(st.badges).length;
  $('#badges').innerHTML = `<article class="card"><div class="card-h"><h2>Badges</h2><span class="muted sm">${n} sur ${T.BADGES.length} · série ${sk.cur} sem. (record ${sk.best})</span></div>` +
    `<div class="badges">${T.BADGES.map(([id, t, d]) => `<div class="badge${st.badges[id] ? '' : ' off'}" title="${esc(d)}"><svg class="i"><use href="#i-star"/></svg>${esc(t)}</div>`).join('')}</div></article>`;
}

function notifState() {
  if (!('Notification' in window)) return isIOS && !standalone() ? 'ios-install' : 'unsupported';
  return Notification.permission;
}
const pushOK = () => 'serviceWorker' in navigator && 'PushManager' in window && window.isSecureContext;

function renderNotifCard() {
  const el = $('#notifCard'), ns = notifState();
  if (!st.goals.some(g => g.rem.freq !== 'none') || (ns === 'granted' && st.local.push.on)) { el.innerHTML = ''; return; }
  const txt = ns === 'granted' ? 'Pour que tes alarmes sonnent même quand l’app est fermée, active-les dans Réglages → Alarmes.' : {
    'ios-install': 'Sur iPhone, installe d’abord Tirelire sur l’écran d’accueil (Partager puis « Sur l’écran d’accueil »), puis active les notifications.',
    denied: 'Les notifications sont bloquées pour Tirelire. Autorise-les dans les réglages du navigateur pour voir tes alarmes.',
    unsupported: 'Ce navigateur n’affiche pas les notifications : tes alarmes apparaîtront dans l’app. Ajoute-les aussi à ton agenda.',
    default: 'Active les notifications pour que tes alarmes sonnent sur ton téléphone, même app fermée.'
  }[ns];
  el.innerHTML = `<article class="tip"><p>${esc(T.fr(txt))}</p>` +
    (ns === 'default' || (ns === 'granted' && pushOK()) ? '<div class="btns"><button class="btn primary" type="button" data-push-on><svg class="i"><use href="#i-bell"/></svg>Activer les alarmes</button></div>' : '') + '</article>';
}

function effEp(m) { return m.type === 'in' ? m.ep : m.basket === 'ep' ? -(m.type === 'out' ? m.xaf : m.cost) : 0; }
function renderOverview() {
  const el = $('#overview');
  if (!st.moves.length) { el.innerHTML = ''; return; }
  const d = new Date(), months = [];
  for (let k = 11; k >= 0; k--) months.push(T.ym(new Date(d.getFullYear(), d.getMonth() - k, 1)));
  const ins = months.map(m => T.monthIn(st, m).xaf), max = Math.max(...ins, 1);
  const bal = months.map(m => st.moves.reduce((a, x) => a + (x.date.slice(0, 7) <= m ? effEp(x) : 0), 0));
  const lo = Math.min(0, ...bal), hi = Math.max(...bal, 1);
  const pts = bal.map((v, i) => `${(i / 11 * 100).toFixed(2)},${(39 - (v - lo) / (hi - lo) * 37).toFixed(2)}`).join(' ');
  const active = ins.filter(v => v > 0), avg = active.length ? active.reduce((a, b) => a + b, 0) / active.length : 0;
  const t = T.totals(st);
  el.innerHTML = '<article class="card"><h2>Vue d’ensemble</h2>' +
    `<div class="kpis"><div class="kpi"><small>Ce mois-ci</small><b class="m">${esc(T.num(ins[11]))}</b></div><div class="kpi"><small>Moyenne / mois</small><b class="m">${esc(T.num(avg))}</b></div><div class="kpi"><small>Épargne</small><b class="m">${esc(T.num(t.balEp))}</b></div></div>` +
    '<div class="ov-h"><h3>Entrées par mois</h3><p>12 derniers mois, en FCFA</p></div>' +
    `<div class="bars">${months.map((m, i) => `<div class="bcol${i === 11 ? ' now' : ''}" title="${esc(cap(fMonth.format(T.parseDay(m + '-01'))) + ' : ' + T.fcfa(ins[i]))}"><span data-h="${(ins[i] / max * 100).toFixed(1)}"></span><small>${esc(fMon.format(T.parseDay(m + '-01')).charAt(0).toUpperCase())}</small></div>`).join('')}</div>` +
    `<div class="ov-h"><h3>Épargne disponible</h3><p class="m">${esc(T.fcfa(bal[11]))}</p></div>` +
    `<div class="line"><svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,40 ${pts} 100,40"/><polyline points="${pts}"/></svg></div>` +
    (t.txN ? `<div class="ov-h"><h3>Envois au pays</h3><p>${t.txN} envoi${t.txN > 1 ? 's' : ''}</p></div><div class="kpis"><div class="kpi"><small>Envoyé</small><b class="m">${esc(T.num(t.txSent))}</b></div><div class="kpi"><small>Frais</small><b class="m">${esc(T.num(t.txFees))}</b></div><div class="kpi"><small>Coût total</small><b class="m">${t.txSent ? (t.txCost / (t.txSent + t.txFees) * 100).toFixed(1).replace('.', ',') : 0} %</b></div></div>` : '') +
    '</article>';
  widths(el);
}

function renderHistory() {
  renderOverview();
  const q = norm($('#hSearch').value.trim());
  const list = st.moves.filter(m => (histF === 'all' || m.type === histF) &&
    (!q || norm(`${m.note} ${m.cat || ''} ${m.svc || ''} ${m.type === 'in' ? 'entree' : m.type === 'tx' ? 'envoi' : m.basket === 'dep' ? 'depense' : 'retrait epargne'}`).includes(q))).sort(byDate);
  if (!list.length) {
    $('#hist').innerHTML = st.moves.length ? '<p class="card empty"><b>Aucun résultat</b>Essaie un autre mot ou un autre filtre.</p>'
      : `<p class="card empty"><b>Rien pour l’instant</b>${esc(T.fr('Tes entrées, sorties et envois apparaîtront ici, mois par mois.'))}</p>`;
    return;
  }
  const groups = new Map();
  for (const m of list) { const k = m.date.slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
  let html = '';
  for (const [k, ms] of groups) {
    const ins = ms.filter(m => m.type === 'in').reduce((a, m) => a + m.xaf, 0), outs = ms.filter(m => m.type !== 'in').reduce((a, m) => a + (m.type === 'tx' ? m.xaf : m.xaf), 0);
    const parts = [];
    if (ins) parts.push('+' + T.fcfa(ins));
    if (outs) parts.push('−' + T.fcfa(outs));
    html += `<section class="card month"><header class="month-h"><h3>${esc(cap(fMonth.format(T.parseDay(k + '-01'))))}</h3><p class="m">${esc(parts.join(' · '))}</p></header><ul class="moves">${ms.map(moveRow).join('')}</ul></section>`;
  }
  $('#hist').innerHTML = html;
}

function renderSettings() {
  const s = st.settings, L = st.local, a = document.activeElement;
  if (a !== $('#sName')) $('#sName').value = s.name;
  if (a !== $('#sPct')) $('#sPct').value = s.pctDep;
  if (a !== $('#sBudget')) $('#sBudget').value = s.budget ? String(s.budget) : '';
  $('#sEntryCur').value = s.entryCur;
  $('#sShowCur').value = s.showCur;
  $('#sPctHint').textContent = T.fr(`Épargne : ${100 - s.pctDep} %. Les entrées déjà enregistrées gardent leur répartition.`);
  $('#sSound').checked = s.sound;
  const fx = L.fx, X = fx && fx.xaf;
  // ExchangeRate-API demande ce lien sur les pages qui affichent ses taux.
  const srcHtml = !fx ? '' : fx.src === 'ExchangeRate-API' ? '<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">Rates By Exchange Rate API</a>' : esc(fx.src);
  $('#fxBox').innerHTML = X
    ? `<p><span class="nw">1 $ = <b>${esc(T.rateTxt(X.USD, 2))} FCFA</b></span> · <span class="nw">1 € = <b>${esc(T.rateTxt(X.EUR, 3))} FCFA</b></span> · <span class="nw">1 ₽ = <b>${X.RUB ? esc(T.rateTxt(X.RUB, 3)) : '—'} FCFA</b></span></p>` +
      `<small>${esc(T.fr(`Taux du ${long(fx.day)}, mis à jour automatiquement (vérifiés le ${fTime.format(fx.at)}).`))} Source : ${srcHtml}.</small>` +
      `<div class="btns"><button class="btn sm ghost" type="button" data-fx><svg class="i"><use href="#i-refresh"/></svg>Actualiser</button></div>`
    : `<p>${esc(T.fr('Taux du jour pas encore récupérés.'))}</p><small>${esc(T.fr('Connecte-toi à internet : Tirelire les obtient tout seul auprès d’une API de change.'))}</small><div class="btns"><button class="btn sm ghost" type="button" data-fx>Récupérer les taux</button></div>`;
  $('#recList').innerHTML = s.recurring.map(r => `<li><span><b>${esc(r.name)}</b><small class="m">${esc(T.money(r.amt, r.cur))} · ${esc(r.day === -1 ? 'le dernier jour' : 'le ' + (r.day === 1 ? '1er' : r.day))} à ${esc(r.time)}</small></span><button class="btn sm ghost" type="button" data-rec="${esc(r.id)}">Modifier</button></li>`).join('');
  const ns = notifState();
  $('#nState').textContent = { granted: 'Notifications autorisées sur cet appareil.', default: 'Notifications pas encore activées.', denied: 'Notifications bloquées dans le navigateur.', unsupported: 'Ce navigateur ne gère pas les notifications.', 'ios-install': 'Sur iPhone, installe d’abord l’app pour activer les notifications.' }[ns];
  $('#nOn').hidden = ns !== 'default';
  const P = L.push;
  $('#pushBox').innerHTML = !pushOK() ? `<p>${esc(T.fr(isIOS && !standalone() ? 'Alarmes app fermée : installe d’abord Tirelire sur l’écran d’accueil.' : 'Ce navigateur ne peut pas recevoir d’alarmes quand l’app est fermée. Ajoute-les à ton agenda depuis chaque objectif.'))}</p>`
    : P.on ? `<p><b>Alarmes même app fermée : activées.</b> ${esc(T.fr(P.at ? `Programme envoyé le ${fTime.format(P.at)}.` : 'Envoi du programme…'))}${P.err ? ' <span class="neg">' + esc(P.err) + '</span>' : ''}</p><p class="hint">${esc(T.fr('Le serveur ne connaît que le nom de tes objectifs et l’heure des rappels, jamais tes montants.'))}</p><div class="btns"><button class="btn sm" type="button" data-push-test>Envoyer un test</button><button class="btn sm ghost" type="button" data-push-off>Désactiver</button></div>`
    : `<p>${esc(T.fr('Reçois tes alarmes et le rappel du jour de paie même quand Tirelire est fermée.'))}</p><div class="btns"><button class="btn primary" type="button" data-push-on><svg class="i"><use href="#i-bell"/></svg>Activer les alarmes app fermée</button></div>`;
  const lk = L.lock;
  $('#lockBox').innerHTML = lk
    ? `<p><b>Verrou actif</b> · ${esc(lk.after ? `après ${lk.after} min en arrière-plan` : 'à chaque ouverture')}${lk.cred ? ' · empreinte ou Face ID activé' : ''}.</p><div class="btns">` +
      (!lk.cred && window.PublicKeyCredential ? '<button class="btn sm" type="button" data-bio-on><svg class="i"><use href="#i-finger"/></svg>Empreinte ou Face ID</button>' : '') +
      '<button class="btn sm ghost" type="button" data-lock-now>Verrouiller maintenant</button><button class="btn sm ghost danger" type="button" data-lock-off>Désactiver</button></div><p class="hint">Ce verrou protège l’accès à l’app ; garde aussi le verrouillage de ton téléphone.</p>'
    : `<p>${esc(T.fr('Protège l’ouverture de Tirelire par un code, et si tu veux par ton empreinte ou Face ID.'))}</p><div class="btns"><button class="btn primary" type="button" data-lock-set><svg class="i"><use href="#i-lock"/></svg>Créer un code</button></div>`;
  const S = L.sync;
  $('#syncBox').innerHTML = S.on
    ? `<p><b>Activée.</b> ${esc(T.fr(S.at ? `Dernière synchronisation : ${fTime.format(S.at)}.` : 'Première synchronisation en cours…'))}${S.err ? ' <span class="neg">' + esc(S.err) + '</span>' : ''}</p><p class="hint">${esc(T.fr('Tes données sont chiffrées sur ce téléphone avant l’envoi : le serveur ne garde qu’un bloc illisible.'))}</p>` +
      '<div class="btns"><button class="btn sm" type="button" data-sync-now><svg class="i"><use href="#i-refresh"/></svg>Synchroniser</button><button class="btn sm ghost" type="button" data-sync-key>Voir la clé</button><button class="btn sm ghost danger" type="button" data-sync-off>Désactiver</button></div>'
    : `<p>${esc(T.fr('Une copie chiffrée de bout en bout sur le serveur : tu ne perds rien si tu changes de téléphone, et tu peux utiliser Tirelire sur plusieurs appareils.'))}</p><div class="btns"><button class="btn primary" type="button" data-sync-on><svg class="i"><use href="#i-cloud"/></svg>Activer</button><button class="btn ghost" type="button" data-sync-join>J’ai déjà une clé</button></div>`;
  $('#instTxt').textContent = T.fr(standalone() ? 'Tirelire est installée sur cet appareil.' : installEvt ? 'Ajoute Tirelire à ton écran d’accueil : plein écran, utilisable hors connexion.'
    : isIOS ? 'Dans Safari, touche Partager puis « Sur l’écran d’accueil ».' : 'Dans le menu du navigateur, choisis « Installer l’application » ou « Ajouter à l’écran d’accueil ».');
  $('#instBtn').hidden = !installEvt;
  $('#bkTxt').textContent = T.fr((L.lastBackup ? `Dernière sauvegarde : ${fLong.format(L.lastBackup)}. ` : 'Aucune sauvegarde pour l’instant. ') + 'Le fichier contient tes données en clair : garde-le en lieu sûr.');
}

/* ================= navigation ================= */
function route() {
  let h = decodeURIComponent(location.hash.slice(1));
  const add = h === 'ajouter';
  if (add) { h = view; history.replaceState(null, '', '#' + view); }
  if (!VIEWS.includes(h)) h = 'accueil';
  const changed = h !== view;
  view = h;
  for (const v of VIEWS) $('#v-' + v).hidden = v !== h;
  for (const a of $$('[data-tab]')) a.setAttribute('aria-current', a.dataset.tab === h ? 'page' : 'false');
  if (changed) window.scrollTo(0, 0);
  if (h === 'objectifs') widths($('#goals'));
  if (h === 'historique') widths($('#overview'));
  if (add) openEntry();
}

/* ================= feuilles ================= */
function showSheet(sel, focusSel) {
  if (locked) return;
  const d = $(sel);
  if (!d.open) d.showModal();
  if (focusSel) $(focusSel).focus();
}
function fillNotes() {
  const seen = new Set(), out = [];
  for (const m of [...st.moves].sort(byDate)) if (m.type === 'in' && m.note && !seen.has(m.note)) { seen.add(m.note); out.push(m.note); if (out.length >= 12) break; }
  $('#notes').innerHTML = out.map(n => `<option value="${esc(n)}"></option>`).join('');
}

/* --- entrée --- */
function openEntry(id, preset) {
  fetchRates(false);
  const m = id ? st.moves.find(x => x.id === id && x.type === 'in') : null;
  editEntry = m ? m.id : null;
  entryRid = (preset && preset.rid) || (m && m.rid) || '';
  $('#dEntryT').textContent = m ? 'Modifier l’entrée' : preset ? 'Jour de paie' : 'Nouvelle entrée';
  setRadio('ec', m ? m.cur : preset ? preset.cur : st.settings.entryCur);
  $('#eAmt').value = m ? fmtIn(m.amt) : preset ? fmtIn(preset.amt) : '';
  $('#eDate').value = m ? m.date : T.today();
  $('#eNote').value = m ? m.note : preset ? preset.name : '';
  $('#eXrWrap').hidden = true;
  $('#eXr').value = '';
  $('#eDel').hidden = !m;
  $('#eErr').hidden = true;
  fillNotes();
  updEntry();
  showSheet('#dEntry', m ? null : '#eAmt');
}
function entryXr() {
  const c = radio('ec');
  if (c === 'XAF') return 1;
  if (!$('#eXrWrap').hidden) { const v = parseAmount($('#eXr').value); return v > 0 ? v : null; }
  const m = editEntry && st.moves.find(x => x.id === editEntry);
  if (m && m.cur === c) return m.xr;
  return T.xrOf(st, c);
}
function updEntry() {
  const c = radio('ec'), v = parseAmount($('#eAmt').value), m = editEntry && st.moves.find(x => x.id === editEntry);
  const pct = m ? m.pct : st.settings.pctDep, xr = entryXr();
  $('#eUnit').textContent = UNIT[c];
  $('#eAmt').placeholder = c === 'XAF' ? '0' : '0,00';
  $('#eXrL').textContent = `Taux obtenu : FCFA pour 1 ${UNIT[c]}`;
  // La ligne de taux n'est jamais redessinée en entier : son bouton reste stable pendant la saisie.
  const line = $('#eRate'), lt = $('#eRateT'), lb = $('#eRateB');
  if (c === 'XAF') line.hidden = true;
  else if (!xr && $('#eXrWrap').hidden) { $('#eXrWrap').hidden = false; line.hidden = false; lb.hidden = true; lt.textContent = T.fr('Taux du jour indisponible hors connexion : saisis le taux obtenu.'); }
  else if ($('#eXrWrap').hidden) {
    const src = m && m.cur === c ? `taux du ${short(m.date)}` : fxSrc();
    line.hidden = false; lb.hidden = false;
    lt.innerHTML = `1 ${UNIT[c]} = <b>${esc(T.rateTxt(xr, 2))} FCFA</b> · ${esc(src)}`;
  } else if (xr) { line.hidden = false; lb.hidden = true; lt.textContent = T.fr(`Taux saisi : 1 ${UNIT[c]} = ${T.rateTxt(xr, 2)} FCFA`); }
  const c2 = v > 0 && v < 1e8 && xr ? T.split(T.conv(v, xr), pct) : { xaf: 0, dep: 0, ep: 0 };
  $('#eX').textContent = T.num(c2.xaf);
  $('#eD').textContent = T.num(c2.dep);
  $('#eE').textContent = T.num(c2.ep);
  $('#ePD').textContent = pct;
  $('#ePE').textContent = 100 - pct;
}
function saveEntry(e) {
  e.preventDefault();
  const c = radio('ec'), v = parseAmount($('#eAmt').value), xr = entryXr();
  if (!(v > 0)) return err('#eErr', `Indique le montant reçu, par exemple ${c === 'XAF' ? '150 000' : '1 500,50'}.`);
  if (v >= 1e8) return err('#eErr', 'Ce montant semble trop élevé.');
  if (!xr) return err('#eErr', 'Indique le taux obtenu (FCFA pour 1 unité).');
  const date = T.isDay($('#eDate').value) ? $('#eDate').value : T.today(), note = $('#eNote').value.trim().slice(0, 80), amt = Math.round(v * 100) / 100;
  const wasEdit = !!editEntry;
  let m;
  if (wasEdit) {
    m = st.moves.find(x => x.id === editEntry);
    if (!m) { $('#dEntry').close(); return; }
    Object.assign(m, { cur: c, amt, xr, date, note, up: now() }, T.split(T.conv(amt, xr), m.pct));
  } else {
    m = Object.assign({ id: T.uid(), type: 'in', date, cur: c, amt, xr, pct: st.settings.pctDep }, T.split(T.conv(amt, xr), st.settings.pctDep), { note, rid: entryRid, at: now(), up: now() });
    st.moves.push(m);
  }
  if (entryRid) markPaid(entryRid);
  $('#dEntry').close();
  const ev = commit(!wasEdit);
  if (ev.length) celebrate(ev);
  else if (wasEdit) toast('Entrée modifiée.');
  else { toast(T.entryMsg(st, m), { kind: 'win-t', ms: 6000 }); ring(true, true); }
  if (!wasEdit) persist();
}
function markPaid(rid) {
  const r = st.settings.recurring.find(x => x.id === rid);
  if (r) { r.last = T.ym(); r.up = now(); st.settings.up = now(); }
}
function payNow(rid) {
  const r = st.settings.recurring.find(x => x.id === rid);
  if (!r) return;
  const xr = T.xrOf(st, r.cur);
  if (!xr) { openEntry(null, { cur: r.cur, amt: r.amt, name: r.name, rid: r.id }); return; }
  const m = Object.assign({ id: T.uid(), type: 'in', date: T.today(), cur: r.cur, amt: r.amt, xr, pct: st.settings.pctDep }, T.split(T.conv(r.amt, xr), st.settings.pctDep), { note: r.name, rid: r.id, at: now(), up: now() });
  st.moves.push(m);
  markPaid(r.id);
  const ev = commit(true);
  if (ev.length) celebrate(ev); else { toast(T.entryMsg(st, m), { kind: 'win-t', ms: 6000 }); ring(true, true); }
}

function delMove(id, dlg) {
  const i = st.moves.findIndex(x => x.id === id);
  if (i < 0) return;
  const [m] = st.moves.splice(i, 1);
  st.deleted[m.id] = now();
  $(dlg).close();
  commit(false);
  toast(m.type === 'in' ? 'Entrée supprimée.' : m.type === 'tx' ? 'Envoi supprimé.' : 'Sortie supprimée.', {
    action: 'Annuler', ms: 7000,
    onAction: () => { delete st.deleted[m.id]; m.up = now(); st.moves.splice(Math.min(i, st.moves.length), 0, m); commit(false); toast('C’est rétabli.'); }
  });
}

/* --- dépense / retrait --- */
function openOut(basket, id) {
  fetchRates(false);
  const m = id ? st.moves.find(x => x.id === id && x.type === 'out') : null;
  editOut = m ? m.id : null;
  setRadio('ob', m ? m.basket : basket === 'ep' ? 'ep' : 'dep');
  setRadio('oc', m ? m.cur : (st.local.outCur || 'XAF'));
  $('#oCat').innerHTML = T.CATS.map(c => `<option>${esc(c)}</option>`).join('');
  $('#oCat').value = m && m.cat ? m.cat : 'Nourriture';
  $('#oAmt').value = m ? fmtIn(m.amt) : '';
  $('#oDate').value = m ? m.date : T.today();
  $('#oNote').value = m ? m.note : '';
  $('#oDel').hidden = !m;
  $('#oErr').hidden = true;
  updOut();
  showSheet('#dOut', m ? null : '#oAmt');
}
function outXr() {
  const c = radio('oc'), m = editOut && st.moves.find(x => x.id === editOut);
  return m && m.cur === c ? m.xr : T.xrOf(st, c);
}
function updOut() {
  const c = radio('oc'), b = radio('ob'), v = parseAmount($('#oAmt').value), xr = outXr(), t = T.totals(st);
  const x = v > 0 && xr ? T.conv(v, xr) : 0;
  $('#oUnit').textContent = UNIT[c];
  $('#oAmt').placeholder = c === 'XAF' ? '0' : '0,00';
  $('#dOutT').textContent = editOut ? 'Modifier la sortie' : b === 'ep' ? 'Retrait d’épargne' : 'Nouvelle dépense';
  $('#oCatWrap').hidden = b !== 'dep';
  let bal = b === 'dep' ? t.balDep : t.balEp;
  const m = editOut && st.moves.find(z => z.id === editOut);
  if (m && m.basket === b) bal += m.xaf;
  const left = bal - x;
  $('#oConv').innerHTML = (!xr ? esc(T.fr('Taux du jour indisponible hors connexion : saisis le montant en FCFA. ')) : x && c !== 'XAF' ? `= <b>${esc(T.fcfa(x))}</b> · ` : '') +
    `Restera dans le panier : <b class="${left < 0 ? 'neg' : ''}">${esc(T.fcfa(left))}</b>`;
}
function saveOut(e) {
  e.preventDefault();
  const c = radio('oc'), v = parseAmount($('#oAmt').value), xr = outXr(), basket = radio('ob') === 'ep' ? 'ep' : 'dep';
  if (!(v > 0)) return err('#oErr', 'Indique le montant de la sortie.');
  if (!xr) return err('#oErr', 'Taux du jour indisponible hors connexion : saisis le montant en FCFA.');
  const amt = Math.round(v * 100) / 100, xaf = T.conv(amt, xr);
  if (xaf > 1e11) return err('#oErr', 'Ce montant semble trop élevé.');
  const rec = { basket, cur: c, amt, xr, xaf, cat: basket === 'dep' ? $('#oCat').value : '', date: T.isDay($('#oDate').value) ? $('#oDate').value : T.today(), note: $('#oNote').value.trim().slice(0, 80), up: now() };
  const wasEdit = !!editOut;
  if (wasEdit) { const m = st.moves.find(z => z.id === editOut); if (m) Object.assign(m, rec); }
  else st.moves.push(Object.assign({ id: T.uid(), type: 'out' }, rec, { at: now() }));
  st.local.outCur = c;
  $('#dOut').close();
  commit(false);
  const t = T.totals(st), bal = basket === 'dep' ? t.balDep : t.balEp, nom = basket === 'dep' ? 'dépenses' : 'épargne';
  toast(T.fr(bal < 0 ? `${wasEdit ? 'Sortie modifiée' : 'Sortie enregistrée'}. Attention : panier ${nom} dépassé de ${T.fcfa(-bal)}.`
    : `${wasEdit ? 'Sortie modifiée' : 'Sortie enregistrée'}. Il reste ${T.fcfa(bal)} dans le panier ${nom}.`), { ms: 5000 });
  budgetWarn();
}

/* --- envoi au pays --- */
function openTx(id) {
  fetchRates(false);
  const m = id ? st.moves.find(x => x.id === id && x.type === 'tx') : null;
  editTx = m ? m.id : null;
  setRadio('tb', m ? m.basket : 'ep');
  setRadio('tc', m ? m.cur : (st.settings.entryCur === 'XAF' ? 'USD' : st.settings.entryCur));
  $('#tAmt').value = m ? fmtIn(m.amt) : '';
  $('#tFee').value = m ? fmtIn(m.fee) : '';
  $('#tRecv').value = m ? String(m.recv) : '';
  $('#tSvc').value = m && m.svc ? m.svc : (st.local.lastSvc || 'Wave');
  $('#tDate').value = m ? m.date : T.today();
  $('#tNote').value = m ? m.note : '';
  $('#tDel').hidden = !m;
  $('#tErr').hidden = true;
  updTx();
  showSheet('#dTx', m ? null : '#tAmt');
}
function txXr() {
  const c = radio('tc'), m = editTx && st.moves.find(x => x.id === editTx);
  return m && m.cur === c ? m.xr : T.xrOf(st, c);
}
function updTx() {
  const c = radio('tc'), a = parseAmount($('#tAmt').value), f = parseAmount($('#tFee').value) || 0, recv = Math.round(parseAmount($('#tRecv').value)) || 0, xr = txXr(), b = radio('tb');
  if (!(a > 0)) { $('#tSum').textContent = T.fr(b === 'ep' ? 'Seul le coût de l’envoi (frais et change) sort de ton épargne.' : 'Le montant envoyé et les frais sortent du panier dépenses.'); return; }
  const ref = xr || (recv ? recv / a : 0), val = T.conv(a + f, ref), cost = val - recv;
  let html = `Valeur au taux du jour : <b>${esc(T.fcfa(val))}</b>`;
  if (recv) html += ` · coût total (frais + change) : <b>${esc(T.fcfa(cost))}</b> (${(cost / val * 100).toFixed(1).replace('.', ',')} %) · taux obtenu : 1 ${UNIT[c]} = <b>${esc(T.rateTxt(recv / a, 2))} FCFA</b>`;
  html += ` · sortira du panier ${b === 'ep' ? 'épargne' : 'dépenses'} : <b>${esc(T.fcfa(b === 'ep' ? cost : val))}</b>`;
  $('#tSum').innerHTML = html;
}
function saveTx(e) {
  e.preventDefault();
  const c = radio('tc'), a = parseAmount($('#tAmt').value), f = parseAmount($('#tFee').value) || 0, recv = Math.round(parseAmount($('#tRecv').value)) || 0, basket = radio('tb') === 'dep' ? 'dep' : 'ep';
  if (!(a > 0)) return err('#tErr', 'Indique le montant envoyé.');
  if (!(recv > 0)) return err('#tErr', 'Indique le montant reçu au Cameroun, en FCFA.');
  const xr = txXr() || recv / a, amt = Math.round(a * 100) / 100, fee = Math.round(f * 100) / 100, xaf = T.conv(amt + fee, xr);
  const rec = { basket, cur: c, amt, fee, xr, recv, xaf, cost: basket === 'dep' ? xaf : xaf - recv, svc: $('#tSvc').value, note: $('#tNote').value.trim().slice(0, 80), date: T.isDay($('#tDate').value) ? $('#tDate').value : T.today(), up: now() };
  if (editTx) { const m = st.moves.find(z => z.id === editTx); if (m) Object.assign(m, rec); }
  else st.moves.push(Object.assign({ id: T.uid(), type: 'tx' }, rec, { at: now() }));
  st.local.lastSvc = rec.svc;
  $('#dTx').close();
  commit(false);
  toast(T.fr(`Envoi enregistré : ${T.fcfa(recv)} reçus, ${T.fcfa(xaf - recv)} de coût (${((xaf - recv) / xaf * 100).toFixed(1).replace('.', ',')} %).`), { ms: 6000 });
  if (basket === 'dep') budgetWarn();
}

/* --- objectif --- */
function openGoal(id, preset) {
  fetchRates(false);
  const g = id ? st.goals.find(x => x.id === id) : null;
  editGoal = g ? g.id : null;
  $('#dGoalT').textContent = g ? 'Modifier l’objectif' : 'Nouvel objectif';
  $('#gPresets').innerHTML = g ? '' : presetBtns();
  $('#gPresets').hidden = !!g;
  const src = g || {};
  $('#gName').value = src.name || '';
  setRadio('gc', 'XAF');
  $('#gAmt').value = src.target ? String(src.target) : '';
  $('#gBasis').value = src.basis || 'ep';
  $('#gShare').value = String(src.share || defaultShare(src.basis || 'ep', null));
  $('#gFrom').value = !src.start ? 'all' : 'date';
  $('#gStart').value = src.start || T.today();
  $('#gDeadline').value = src.deadline || '';
  const r = src.rem || { freq: 'weekly', time: '09:00', wd: 1, md: 1, date: null };
  $('#gFreq').value = r.freq;
  $('#gWd').value = String(r.wd);
  $('#gMd').value = String(r.md);
  $('#gDate').value = r.date || T.today();
  $('#gTime').value = r.time;
  $('#gWhy').value = src.why || '';
  $('#gDel').hidden = !g;
  $('#gErr').hidden = true;
  if (preset) applyPreset(preset); else updGoal();
  showSheet('#dGoal', g ? null : '#gName');
}
const usedShare = (basis, except) => st.goals.filter(g => g.id !== except && g.basis === basis && basis !== 'in' && T.goalInfo(st, g).status !== 'done').reduce((a, g) => a + g.share, 0);
const defaultShare = (basis, except) => Math.max(5, Math.min(100, 100 - usedShare(basis, except))) || 100;
function applyPreset(p) {
  const d = new Date();
  $('#gName').value = p.name;
  $('#gBasis').value = p.basis;
  if (p.usd) { setRadio('gc', 'USD'); $('#gAmt').value = String(p.usd); } else { setRadio('gc', 'XAF'); $('#gAmt').value = String(p.target); }
  if (p.month) { $('#gFrom').value = 'date'; $('#gStart').value = T.today(new Date(d.getFullYear(), d.getMonth(), 1)); $('#gDeadline').value = T.today(new Date(d.getFullYear(), d.getMonth() + 1, 0)); }
  else { $('#gFrom').value = 'all'; $('#gDeadline').value = p.year ? T.today(new Date(d.getFullYear() + 1, d.getMonth(), d.getDate())) : ''; }
  $('#gShare').value = String(defaultShare(p.basis, editGoal));
  if ($('#gFreq').value === 'none') $('#gFreq').value = 'weekly';
  $('#gErr').hidden = true;
  updGoal();
}
function goalTarget() {
  const v = parseAmount($('#gAmt').value), c = radio('gc'), xr = T.xrOf(st, c);
  return v > 0 && xr ? Math.round(v * xr) : 0;
}
function updGoal() {
  const c = radio('gc'), x = goalTarget(), basis = $('#gBasis').value, share = +$('#gShare').value;
  $('#gUnit').textContent = UNIT[c];
  $('#gAmt').placeholder = c === 'XAF' ? '0' : '0,00';
  let html = '';
  if (x) {
    const ec = st.settings.entryCur, xr = T.xrOf(st, ec === 'XAF' ? 'USD' : ec);
    if (c !== 'XAF') html = `= <b>${esc(T.fcfa(x))}</b>`;
    else if (xr) html = `≈ <b>${esc(T.money(x / xr, ec === 'XAF' ? 'USD' : ec))}</b>`;
    const sh = basis === 'in' ? 1 : (basis === 'ep' ? 100 - st.settings.pctDep : st.settings.pctDep) / 100 * share / 100;
    if (basis !== 'in' && sh > 0 && xr) html += ` · soit ≈ <b>${esc(T.money(x / xr / sh, ec === 'XAF' ? 'USD' : ec, true))}</b> d’entrées`;
  } else if (parseAmount($('#gAmt').value) > 0) html = esc(T.fr('Taux du jour indisponible : saisis le montant en FCFA.'));
  $('#gConv').innerHTML = html;
  $('#gShareWrap').hidden = basis === 'in';
  $('#gShareV').textContent = share + ' %';
  const used = usedShare(basis, editGoal);
  $('#gShareHint').textContent = T.fr(used ? `Déjà réservé par tes autres objectifs : ${used} %${used + share > 100 ? ' (le total dépasse 100 %)' : ''}.` : 'Aucun autre objectif sur ce panier.');
  $('#gStartWrap').hidden = $('#gFrom').value !== 'date';
  const f = $('#gFreq').value;
  $('#gWhen').hidden = f === 'none';
  $('#gWhyWrap').hidden = f === 'none';
  $('#gWdWrap').hidden = f !== 'weekly';
  $('#gMdWrap').hidden = f !== 'monthly';
  $('#gDateWrap').hidden = f !== 'once';
}
function saveGoal(e) {
  e.preventDefault();
  const name = $('#gName').value.trim().slice(0, 60);
  if (!name) return err('#gErr', 'Donne un nom à ton objectif.');
  const target = goalTarget();
  if (!(target > 0)) return err('#gErr', parseAmount($('#gAmt').value) > 0 ? 'Taux du jour indisponible : saisis le montant en FCFA.' : 'Indique le montant à atteindre.');
  if (target > 1e12) return err('#gErr', 'Ce montant semble trop élevé.');
  const from = $('#gFrom').value, basis = $('#gBasis').value;
  const start = from === 'all' ? null : from === 'today' ? T.today() : (T.isDay($('#gStart').value) ? $('#gStart').value : T.today());
  const deadline = T.isDay($('#gDeadline').value) ? $('#gDeadline').value : null;
  if (deadline && start && deadline < start) return err('#gErr', 'La date limite doit venir après la date de départ.');
  if (deadline && !editGoal && deadline < T.today()) return err('#gErr', 'La date limite est déjà passée.');
  const freq = $('#gFreq').value;
  const rem = { freq, time: /^\d{2}:\d{2}$/.test($('#gTime').value) ? $('#gTime').value : '09:00', wd: +$('#gWd').value, md: +$('#gMd').value, date: freq === 'once' && T.isDay($('#gDate').value) ? $('#gDate').value : null };
  if (freq === 'once' && !T.nextOcc(rem, now())) return err('#gErr', 'Choisis une date et une heure d’alarme à venir.');
  const fields = { name, target, basis, share: basis === 'in' ? 100 : Math.max(5, Math.min(100, +$('#gShare').value || 100)), start, deadline, rem, why: $('#gWhy').value.trim().slice(0, 140), up: now() };
  const wasEdit = !!editGoal;
  let g;
  if (wasEdit) { g = st.goals.find(x => x.id === editGoal); if (!g) { $('#dGoal').close(); return; } Object.assign(g, fields); }
  else { g = Object.assign({ id: T.uid() }, fields, { hits: [], next: null, last: null, createdAt: now() }); st.goals.push(g); }
  g.next = T.nextOcc(g.rem, now());
  delete st.snooze[g.id];
  $('#dGoal').close();
  commit(false);
  const i = T.goalInfo(st, g);
  toast(wasEdit ? 'Objectif mis à jour.' : T.fr(i.pct >= 1 ? `Objectif créé : tu en es déjà à ${T.pctTxt(i.pct)} % !` : 'Objectif créé. C’est parti !'), { kind: 'win-t' });
  if (g.rem.freq !== 'none' && !st.local.push.on && pushOK() && notifState() !== 'denied') {
    setTimeout(() => toast('Active les alarmes pour qu’elles sonnent même app fermée.', { action: 'Activer', onAction: pushEnable, ms: 10000 }), 700);
  }
  if (view !== 'objectifs') location.hash = '#objectifs';
}
function delGoal() {
  const i = st.goals.findIndex(x => x.id === editGoal);
  if (i < 0) return;
  const [g] = st.goals.splice(i, 1);
  st.deleted[g.id] = now();
  delete st.snooze[g.id];
  $('#dGoal').close();
  commit(false);
  toast(T.fr(`Objectif « ${g.name} » supprimé.`), { action: 'Annuler', ms: 7000, onAction: () => { delete st.deleted[g.id]; g.up = now(); st.goals.splice(Math.min(i, st.goals.length), 0, g); commit(false); } });
}

/* --- entrée récurrente --- */
function openRec(id) {
  const r = id ? st.settings.recurring.find(x => x.id === id) : null;
  editRec = r ? r.id : null;
  $('#rName').value = r ? r.name : 'Salaire';
  setRadio('rc', r ? r.cur : (st.settings.entryCur || 'USD'));
  $('#rAmt').value = r ? fmtIn(r.amt) : '';
  $('#rDay').value = String(r ? r.day : 28);
  $('#rTime').value = r ? r.time : '09:00';
  $('#rDel').hidden = !r;
  $('#rErr').hidden = true;
  $('#rUnit').textContent = UNIT[radio('rc')];
  showSheet('#dRec', '#rAmt');
}
function saveRec(e) {
  e.preventDefault();
  const v = parseAmount($('#rAmt').value), name = $('#rName').value.trim().slice(0, 40) || 'Salaire';
  if (!(v > 0)) return err('#rErr', 'Indique le montant habituel.');
  const rec = { name, cur: radio('rc'), amt: Math.round(v * 100) / 100, day: +$('#rDay').value, time: /^\d{2}:\d{2}$/.test($('#rTime').value) ? $('#rTime').value : '09:00', up: now() };
  if (editRec) Object.assign(st.settings.recurring.find(x => x.id === editRec) || {}, rec);
  else {
    // Si le jour de paie de ce mois est déjà passé, on ne le redemande pas : le prochain rappel sera le mois prochain.
    const d = new Date(), passed = T.payday(rec, d.getFullYear(), d.getMonth()).getTime() <= now();
    st.settings.recurring.push(Object.assign({ id: T.uid(), last: passed ? T.ym() : '' }, rec));
  }
  st.settings.up = now();
  $('#dRec').close();
  commit(false);
  toast(T.fr(`Entrée récurrente enregistrée : rappel ${rec.day === -1 ? 'le dernier jour' : 'le ' + rec.day} de chaque mois à ${rec.time}.`));
}
function delRec() {
  st.settings.recurring = st.settings.recurring.filter(x => x.id !== editRec);
  st.settings.up = now();
  $('#dRec').close();
  commit(false);
  toast('Entrée récurrente supprimée.');
}

/* ================= paliers, badges, budget ================= */
function syncHits(celebrateNew) {
  const ev = [];
  for (const g of st.goals) {
    const p = T.goalInfo(st, g).pct, reached = T.PALIERS.filter(m => p >= m), fresh = reached.filter(m => !g.hits.includes(m));
    g.hits = reached;
    if (celebrateNew && fresh.length) ev.push({ g, m: Math.max(...fresh) });
  }
  return ev;
}
function checkBadges(announce) {
  const fresh = T.earned(st).filter(id => !st.badges[id]);
  for (const id of fresh) st.badges[id] = now();
  if (announce) for (const id of fresh) { const b = T.BADGES.find(x => x[0] === id); toast(T.fr(`Nouveau badge : ${b[1]} ! ${b[2]}`), { kind: 'win-t', ms: 6500 }); }
  return fresh.length;
}
function commit(celebrateNew) {
  const ev = syncHits(celebrateNew);
  const nb = checkBadges(true);
  save();
  render();
  if (nb && !ev.length) ring(true, true);
  return ev;
}
function budgetWarn() {
  const b = st.settings.budget;
  if (!b) return;
  const spent = T.monthSpend(st).total, pct = spent / b * 100, m = T.ym();
  const level = pct >= 100 ? '100' : pct >= 80 ? '80' : '';
  if (!level || st.local.budgetWarn === m + ':' + level || (level === '80' && st.local.budgetWarn === m + ':100')) return;
  st.local.budgetWarn = m + ':' + level;
  save({ sync: false });
  setTimeout(() => toast(T.fr(level === '100' ? `Budget du mois dépassé : ${T.fcfa(spent)} dépensés sur ${T.fcfa(b)}.` : `Attention : 80 % du budget du mois atteint (${T.fcfa(spent)} sur ${T.fcfa(b)}).`), { ms: 7000 }), 600);
}
function celebrate(ev) {
  const top = ev.find(e => e.m === 100);
  for (const e of ev) if (e !== top) toast(T.milestoneMsg(st, e.g, e.m), { kind: 'win-t', ms: 7000 });
  if (top && !locked) {
    $('#wK').textContent = 'Objectif atteint';
    $('#wT').textContent = top.g.name;
    $('#wM').textContent = T.milestoneMsg(st, top.g, 100);
    $('#dWin').showModal();
    confetti();
  }
  ring(true);
}
function confetti() {
  const c = $('#wCanvas');
  if (reduceMotion() || !c.getContext) return;
  const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = r.width * dpr; c.height = r.height * dpr;
  const x = c.getContext('2d');
  x.scale(dpr, dpr);
  const cols = ['#00a862', '#ff6a2b', '#ffc93c', '#0b0b10', '#7be0b3'];
  const P = Array.from({ length: 110 }, () => ({ x: r.width / 2 + (Math.random() - 0.5) * 80, y: r.height * 0.3, vx: (Math.random() - 0.5) * 10, vy: -Math.random() * 10 - 3, s: 5 + Math.random() * 7, a: Math.random() * 6.3, va: (Math.random() - 0.5) * 0.35, c: cols[(Math.random() * cols.length) | 0] }));
  const t0 = performance.now();
  const frame = t => {
    const k = (t - t0) / 1000;
    x.clearRect(0, 0, r.width, r.height);
    for (const p of P) {
      p.vy += 0.3; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.globalAlpha = Math.max(0, 1 - k / 2.8); x.fillStyle = p.c; x.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); x.restore();
    }
    if (k < 2.8 && $('#dWin').open) requestAnimationFrame(frame); else x.clearRect(0, 0, r.width, r.height);
  };
  requestAnimationFrame(frame);
}

/* ================= son et vibration ================= */
function unlockAudio() {
  try {
    if (!actx) { const A = window.AudioContext || window.webkitAudioContext; if (A) actx = new A(); }
    if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
  } catch { actx = null; }
}
function ring(win, soft) {
  if (!st.settings.sound) return;
  try { if (navigator.vibrate && !soft) navigator.vibrate(win ? [80, 60, 80, 60, 180] : [220, 110, 220, 110, 320]); } catch { /* rien */ }
  if (!actx || actx.state !== 'running') return;
  const t0 = actx.currentTime + 0.02, notes = soft ? [659.25, 987.77] : win ? [523.25, 659.25, 783.99, 1046.5] : [880, 1174.66, 880, 1174.66, 1318.51];
  notes.forEach((f, i) => {
    const o = actx.createOscillator(), g = actx.createGain(), t = t0 + i * 0.16;
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(soft ? 0.12 : 0.24, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.45);
  });
}

/* ================= alarmes ================= */
function checkAlarms() {
  const t = now(), due = [];
  let changed = false;
  for (const g of st.goals) {
    const active = g.rem.freq !== 'none' && T.goalInfo(st, g, t).status !== 'done';
    if (!active) { if (g.next) { g.next = null; changed = true; } continue; }
    if (!g.next) { const n = T.nextOcc(g.rem, t); if (n) { g.next = n; changed = true; } continue; }
    if (g.next <= t) { due.push({ g, at: g.next }); g.last = t; g.next = T.nextOcc(g.rem, t + 1000); changed = true; }
  }
  for (const [id, v] of Object.entries(st.snooze)) {
    if (v > t) continue;
    delete st.snooze[id]; changed = true;
    const g = st.goals.find(x => x.id === id);
    if (g && !due.some(d => d.g === g)) due.push({ g, at: v });
  }
  const pays = T.duePays(st, t), seen = st.local.payNote || (st.local.payNote = {});
  for (const r of pays) {
    if (seen[r.id] === T.ym()) continue;
    seen[r.id] = T.ym(); changed = true;
    if (document.visibilityState === 'visible') { toast(T.fr(`Jour de paie : as-tu reçu « ${r.name} » ?`), { action: 'Enregistrer', onAction: () => payNow(r.id), ms: 12000 }); ring(false); }
    else if (!st.local.push.on) notify('Tirelire · Jour de paie', T.fr(`As-tu reçu « ${r.name} » ? Touche pour l’enregistrer.`), 'pay-' + r.id);
  }
  if (changed) { save({ sync: false }); if (view === 'objectifs') renderGoals(); renderFocus(); renderPay(); }
  for (const d of due) fireAlarm(d.g, d.at);
}
function fireAlarm(g, at) {
  if (document.visibilityState === 'visible') { alarmQ.push({ g, at }); drainAlarms(); return; }
  if (st.local.push.on) return; // le serveur s'en charge déjà
  const { title, body } = T.reminderText(st, g, T.goalInfo(st, g));
  notify(title, body, 'goal-' + g.id);
}
function drainAlarms() {
  if (locked || !alarmQ.length || document.querySelector('dialog[open]')) return;
  const { g: q, at } = alarmQ.shift();
  const g = st.goals.find(x => x.id === q.id) || q, i = T.goalInfo(st, g);
  $('#aK').textContent = (now() - at > 120000 ? 'Alarme manquée · ' : 'Alarme · ') + fNext.format(at);
  $('#aT').textContent = g.name;
  $('#aP').textContent = T.fr(`${T.pctTxt(i.pct)} % atteint · reste ${T.fcfa(i.remaining)}`);
  $('#aM').textContent = T.statusMsg(st, g, i, Math.floor(now() / 6e4)) + (g.why ? T.fr(` Rappelle-toi : ${g.why}`) : '');
  $('#aBar').style.width = '0%';
  $('#dAlarm').dataset.goal = g.id;
  $('#dAlarm').showModal();
  requestAnimationFrame(() => requestAnimationFrame(() => { $('#aBar').style.width = Math.min(100, i.pct) + '%'; }));
  ring(false);
}
async function notify(title, body, tag) {
  if (notifState() !== 'granted') return false;
  const opts = { body, tag: tag || 'tirelire', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { view: 'objectifs' } };
  try { const reg = swReg || (navigator.serviceWorker && await navigator.serviceWorker.getRegistration()); if (reg) { await reg.showNotification(title, opts); return true; } } catch { /* autre voie */ }
  try { new Notification(title, opts); return true; } catch { return false; }
}
async function enableNotif() {
  const s = notifState();
  if (s === 'ios-install') return toast('Sur iPhone, installe d’abord Tirelire sur l’écran d’accueil, puis active les notifications.', { ms: 7000 });
  if (s === 'unsupported') return toast('Ce navigateur ne gère pas les notifications. Ajoute tes alarmes à ton agenda.', { ms: 7000 });
  if (s === 'denied') return toast('Notifications bloquées : autorise-les dans les réglages du navigateur pour ce site.', { ms: 7000 });
  let p = 'default';
  try { p = await Notification.requestPermission(); } catch { /* ancien Safari */ }
  if (p === 'granted') { toast('Notifications activées.', { kind: 'win-t' }); regPeriodic(); }
  renderSettings(); renderNotifCard();
  return p === 'granted';
}
async function regPeriodic() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!('periodicSync' in reg)) return;
    const p = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (p.state !== 'granted') return;
    const tags = await reg.periodicSync.getTags();
    if (!tags.includes('tirelire-rappels')) await reg.periodicSync.register('tirelire-rappels', { minInterval: 36e5 });
  } catch { /* non pris en charge */ }
}
function testAlarm() {
  const g = st.goals.find(x => T.goalInfo(st, x).status !== 'done') ||
    { id: '_test', name: 'Exemple d’objectif', target: 1000000, basis: 'ep', share: 100, start: null, deadline: null, rem: { freq: 'none', time: '09:00', wd: 1, md: 1, date: null }, why: '', hits: [], createdAt: now() };
  const { title, body } = T.reminderText(st, g, T.goalInfo(st, g));
  notify(title, body, 'tirelire-test');
  alarmQ.push({ g, at: now() });
  drainAlarms();
}

/* ================= notifications push (app fermée) ================= */
async function pushEnable() {
  if (!pushOK()) { toast(T.fr(isIOS && !standalone() ? 'Sur iPhone, installe d’abord Tirelire sur l’écran d’accueil.' : 'Ce navigateur ne gère pas les alarmes app fermée.'), { ms: 7000 }); return; }
  if (notifState() !== 'granted' && !(await enableNotif())) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const k = await C.call({ op: 'push-key' });
    if (!k.key) throw new Error('Serveur injoignable : réessaie avec une connexion internet.');
    const appKey = C.b64u.dec(k.key);
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options && sub.options.applicationServerKey && C.b64u.enc(sub.options.applicationServerKey) !== k.key) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
    const P = st.local.push;
    if (!P.dev) { P.dev = C.hex(C.rand(16)); P.secret = C.b64u.enc(C.rand(24)); }
    P.on = true; P.err = ''; P.hash = '';
    save({ sync: false });
    await pushSync(true);
    if (!st.local.push.err) toast('Alarmes activées : elles sonneront même quand Tirelire est fermée.', { kind: 'win-t', ms: 6000 });
  } catch (e) {
    st.local.push.err = (e && e.message) || 'Activation impossible.';
    toast(T.fr('Activation impossible : ' + st.local.push.err), { ms: 7000 });
  }
  renderSettings(); renderNotifCard();
}
function pushSoon() { if (!st.local.push.on) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => pushSync(false), 4000); }
async function pushSync(force) {
  const P = st.local.push;
  if (!P.on || !pushOK()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) { P.err = 'Abonnement perdu : réactive les alarmes.'; P.on = false; save({ sync: false }); renderSettings(); return; }
    const items = T.pushItems(st), j = sub.toJSON();
    const hash = await C.digest(JSON.stringify([j.endpoint, items.map(i => [i.at, i.title])]));
    if (!force && hash === P.hash && now() - P.at < 12 * 3600e3) return;
    const r = await C.call({ op: 'push-register', dev: P.dev, secret: P.secret, sub: { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, items });
    if (r.status === 200) { P.at = now(); P.err = ''; P.hash = hash; }
    else P.err = r.status === 0 ? 'Hors connexion : programme envoyé plus tard.' : 'Le serveur a refusé le programme (' + r.status + ').';
  } catch (e) { P.err = 'Programme non envoyé.'; }
  save({ sync: false });
  if (view === 'reglages') renderSettings();
}
async function pushTest() {
  const P = st.local.push;
  await pushSync(true);
  const r = await C.call({ op: 'push-test', dev: P.dev, secret: P.secret });
  toast(r.ok ? 'Notification de test envoyée : elle doit arriver dans quelques secondes.' : T.fr('Le test a échoué' + (r.status ? ` (code ${r.status})` : ' : hors connexion') + '.'), { ms: 6000 });
}
async function pushOff() {
  const P = st.local.push;
  if (P.dev) await C.call({ op: 'push-unregister', dev: P.dev, secret: P.secret });
  try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch { /* rien */ }
  st.local.push = { on: false, dev: '', secret: '', at: 0, err: '', hash: '' };
  save({ sync: false }); renderSettings(); renderNotifCard();
  toast('Alarmes app fermée désactivées.');
}

/* ================= synchronisation chiffrée ================= */
async function keyD() {
  const k = st.local.sync.key;
  if (!derived || derived.k !== k) derived = Object.assign({ k }, await C.derive(k));
  return derived;
}
function syncSoon(ms = 2500) { if (!st.local.sync.on) return; clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms); }
async function syncNow(manual) {
  if (!st.local.sync.on) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true;
  try {
    const d = await keyD();
    const g = await C.call({ op: 'vault-get', id: d.id, auth: d.auth });
    if (g.status === 0) throw new Error('Hors connexion : synchronisation plus tard.');
    if (g.status === 403) throw new Error('Clé refusée par le serveur.');
    if (g.status !== 200 && g.status !== 404) throw new Error('Serveur indisponible (' + g.status + ').');
    if (g.status === 200 && g.ver !== st.local.sync.ver) {
      let remote;
      try { remote = T.normalize(await C.open(d, g)); } catch { throw new Error('Impossible de déchiffrer le coffre avec cette clé.'); }
      const before = JSON.stringify(T.syncPayload(st));
      st = T.merge(st, remote);
      st.local.sync.ver = g.ver;
      syncHits(false); checkBadges(false);
      if (JSON.stringify(T.syncPayload(st)) !== before) { render(); if (manual) toast('Données mises à jour depuis ton autre appareil.'); }
    }
    const payload = T.syncPayload(st), hash = await C.digest(JSON.stringify(payload));
    if (g.status === 404 || hash !== st.local.sync.hash) {
      const sealed = await C.seal(d, payload);
      const p = await C.call({ op: 'vault-put', id: d.id, auth: d.auth, ver: g.status === 404 ? 0 : st.local.sync.ver, iv: sealed.iv, data: sealed.data });
      if (p.status === 200) { st.local.sync.ver = p.ver; st.local.sync.hash = hash; }
      else if (p.status === 409) syncAgain = true;
      else throw new Error('Envoi refusé (' + p.status + ').');
    }
    st.local.sync.at = now(); st.local.sync.err = '';
    if (manual) toast('Synchronisation terminée.');
  } catch (e) {
    st.local.sync.err = T.fr((e && e.message) || 'Échec de la synchronisation.');
    if (manual) toast(st.local.sync.err, { ms: 6000 });
  } finally {
    syncBusy = false;
    save({ sync: false });
    if (view === 'reglages') renderSettings();
    if (syncAgain) { syncAgain = false; setTimeout(() => syncNow(false), 1500); }
  }
}
function syncEnable() {
  const key = C.newKey();
  st.local.sync = { on: true, key, ver: 0, at: 0, err: '', hash: '' };
  checkBadges(true);
  save({ sync: false });
  showKey(true);
  syncNow(false);
}
function showKey(first) {
  $('#dSyncT').textContent = first ? 'Ta clé de coffre' : 'Clé de coffre';
  $('#syncShow').hidden = false; $('#syncJoin').hidden = true;
  /* Deux moitiés insécables : la clé ne se coupe jamais au milieu d'un groupe. */
  const kg = st.local.sync.key.split('-'), half = s => { const e = document.createElement('span'); e.textContent = s; return e; };
  $('#syncKey').replaceChildren(half(kg.slice(0, 4).join('-') + '-'), half(kg.slice(4).join('-')));
  $('#syncGo').textContent = 'C’est noté';
  $('#fSync').dataset.mode = 'show';
  showSheet('#dSync');
}
function syncJoinOpen() {
  $('#dSyncT').textContent = 'Retrouver mes données';
  $('#syncShow').hidden = true; $('#syncJoin').hidden = false;
  $('#syncIn').value = ''; $('#syncErr').hidden = true;
  $('#syncGo').textContent = 'Se connecter au coffre';
  $('#fSync').dataset.mode = 'join';
  showSheet('#dSync', '#syncIn');
}
async function syncSubmit(e) {
  e.preventDefault();
  if ($('#fSync').dataset.mode !== 'join') { $('#dSync').close(); return; }
  const key = C.cleanKey($('#syncIn').value);
  if (!key) return err('#syncErr', 'Clé invalide : 32 caractères, lettres A à Z et chiffres 2 à 7.');
  $('#syncGo').disabled = true;
  try {
    const d = await C.derive(key);
    const g = await C.call({ op: 'vault-get', id: d.id, auth: d.auth });
    if (g.status === 0) return err('#syncErr', 'Hors connexion : connecte-toi à internet et réessaie.');
    if (g.status === 404) return err('#syncErr', 'Aucun coffre trouvé avec cette clé.');
    if (g.status !== 200) return err('#syncErr', 'Clé refusée par le serveur.');
    let remote;
    try { remote = T.normalize(await C.open(d, g)); } catch { return err('#syncErr', 'Clé incorrecte : impossible de déchiffrer.'); }
    st = T.merge(st, remote);
    st.local.sync = { on: true, key, ver: g.ver, at: now(), err: '', hash: '' };
    derived = null;
    $('#dSync').close();
    commit(false);
    toast(T.fr(`Coffre connecté : ${st.moves.length} mouvements et ${st.goals.length} objectifs.`), { kind: 'win-t', ms: 6000 });
  } finally { $('#syncGo').disabled = false; }
}
async function syncOff() {
  const del = await ask('Désactiver la synchronisation ?', 'Tes données restent sur ce téléphone. Tu peux aussi effacer la copie chiffrée du serveur : tes autres appareils ne pourront plus se synchroniser.', 'Désactiver et effacer la copie');
  if (!del) return;
  try { const d = await keyD(); await C.call({ op: 'vault-del', id: d.id, auth: d.auth }); } catch { /* hors ligne */ }
  st.local.sync = { on: false, key: '', ver: 0, at: 0, err: '', hash: '' };
  derived = null;
  save({ sync: false }); renderSettings();
  toast('Synchronisation désactivée et copie serveur effacée.');
}

/* ================= taux du jour : API de change, aucun taux fixe ================= */
const dayUTC = t => (t > 0 ? new Date(t * 1000).toISOString().slice(0, 10) : '');
const DIRECT = [
  ['https://open.er-api.com/v6/latest/USD', j => (j && j.result === 'success' ? T.fxBase(j.rates, dayUTC(j.time_last_update_unix), 'ExchangeRate-API') : null)],
  ['https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json', j => (j ? T.fxBase(j.usd, j.date, 'currency-api') : null)]
];
/* Repli : si le serveur ne répond pas, le téléphone interroge lui-même l'API de change. */
async function directRates() {
  for (const [u, parse] of DIRECT) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(u, { signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (r.ok) { const fx = parse(await r.json()); if (fx) return fx; }
    } catch { /* source suivante */ } finally { clearTimeout(t); }
  }
  return null;
}
let fxBusy = null;
function fetchRates(force) {
  const fx = st.local.fx;
  if (!force && fx && now() - fx.at < T.FX_TTL) return Promise.resolve();
  if (fxBusy) return fxBusy;
  fxBusy = (async () => {
    const r = await C.call({ op: 'rates' }, 10000);
    const got = (r.status === 200 && T.fxClean(r)) || await directRates();
    if (got) {
      st.local.fx = Object.assign(got, { at: now() });
      save({ sync: false });
      render();
      if ($('#dEntry').open) updEntry();
      if ($('#dOut').open) updOut();
      if ($('#dTx').open) updTx();
      if ($('#dGoal').open) updGoal();
      if (force) toast('Taux du jour mis à jour.');
    } else if (force) toast('Impossible de récupérer les taux : vérifie ta connexion.');
  })().finally(() => { fxBusy = null; });
  return fxBusy;
}

/* ================= verrouillage ================= */
async function pinHash(pin, salt, it) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return C.hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: C.b64u.dec(salt), iterations: it }, key, 256));
}
function openPin() { $('#pinA').value = ''; $('#pinB').value = ''; $('#pinErr').hidden = true; $('#pinAfter').value = '0'; showSheet('#dPin', '#pinA'); }
async function savePin(e) {
  e.preventDefault();
  const a = $('#pinA').value, b = $('#pinB').value;
  if (!/^\d{4,8}$/.test(a)) return err('#pinErr', 'Le code doit faire 4 à 8 chiffres.');
  if (a !== b) return err('#pinErr', 'Les deux codes ne correspondent pas.');
  const salt = C.b64u.enc(C.rand(16)), it = 150000;
  st.local.lock = { pin: await pinHash(a, salt, it), salt, it, len: a.length, cred: null, after: +$('#pinAfter').value };
  save({ sync: false });
  $('#dPin').close();
  renderSettings();
  toast('Verrou activé.', { kind: 'win-t' });
}
function drawDots() {
  const n = (st.local.lock && st.local.lock.len) || 4;
  $('#pinDots').innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i < pinBuf.length ? 'on' : ''}"></i>`).join('');
}
function lockNow() {
  if (!st.local.lock) return;
  for (const d of $$('dialog[open]')) d.close();
  locked = true; pinBuf = '';
  document.body.classList.add('locked');
  $('#lock').hidden = false;
  $('#padBio').hidden = !st.local.lock.cred;
  $('#lockMsg').textContent = 'Saisis ton code';
  drawDots();
}
function unlock() {
  locked = false; pinBuf = ''; fails = 0;
  $('#lock').hidden = true;
  document.body.classList.remove('locked');
  setTimeout(drainAlarms, 200);
}
async function padKey(k) {
  const L = st.local.lock;
  if (!L) return;
  if (k === 'bio') return bioUnlock();
  if (now() < waitUntil) { $('#lockMsg').textContent = T.fr(`Trop d’essais : patiente ${Math.ceil((waitUntil - now()) / 1000)} s.`); return; }
  if (k === 'del') pinBuf = pinBuf.slice(0, -1);
  else if (pinBuf.length < L.len) pinBuf += k;
  drawDots();
  if (pinBuf.length === L.len) {
    const ok = (await pinHash(pinBuf, L.salt, L.it)) === L.pin;
    if (ok) return unlock();
    fails++; pinBuf = '';
    $('#pinDots').classList.remove('shake'); void $('#pinDots').offsetWidth; $('#pinDots').classList.add('shake');
    if (fails >= 5) { waitUntil = now() + 30000; fails = 0; $('#lockMsg').textContent = T.fr('Trop d’essais : patiente 30 s.'); }
    else $('#lockMsg').textContent = 'Code incorrect';
    setTimeout(drawDots, 400);
  }
}
async function bioEnable() {
  try {
    if (!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) { toast('Aucune empreinte ni Face ID disponible pour ce navigateur.'); return; }
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: C.rand(32), rp: { name: 'Tirelire', id: location.hostname }, user: { id: C.rand(16), name: 'tirelire', displayName: 'Tirelire' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000, attestation: 'none'
    } });
    st.local.lock.cred = C.b64u.enc(cred.rawId);
    save({ sync: false }); renderSettings();
    toast('Empreinte ou Face ID activé pour déverrouiller.', { kind: 'win-t' });
  } catch { toast('Activation annulée.'); }
}
async function bioUnlock() {
  const c = st.local.lock && st.local.lock.cred;
  if (!c) return;
  try {
    await navigator.credentials.get({ publicKey: { challenge: C.rand(32), allowCredentials: [{ type: 'public-key', id: C.b64u.dec(c) }], userVerification: 'required', timeout: 60000, rpId: location.hostname } });
    unlock();
  } catch { $('#lockMsg').textContent = 'Échec : saisis ton code.'; }
}
async function lockOff() {
  if (!(await ask('Désactiver le verrou ?', 'Tirelire s’ouvrira sans code sur ce téléphone.', 'Désactiver'))) return;
  st.local.lock = null;
  save({ sync: false }); renderSettings();
  toast('Verrou désactivé.');
}

/* ================= agenda (.ics et Google Agenda) ================= */
function calParts(g) {
  const r = g.rem, first = (g.next && g.next > now()) ? g.next : T.nextOcc(r, now());
  if (!first) return null;
  const p = T.pad, loc = d => `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}00`;
  let rule = r.freq === 'daily' ? 'FREQ=DAILY' : r.freq === 'weekly' ? 'FREQ=WEEKLY;BYDAY=' + BYDAY[r.wd] : r.freq === 'monthly' ? 'FREQ=MONTHLY;BYMONTHDAY=' + r.md : '';
  if (rule && g.deadline) rule += ';UNTIL=' + g.deadline.replace(/-/g, '') + 'T235959';
  const url = location.origin + location.pathname, title = 'Tirelire · ' + g.name;
  const desc = 'Ouvre Tirelire pour voir où tu en es et enregistrer tes entrées.\n' + url;
  return { g, first, start: loc(new Date(first)), end: loc(new Date(first + 15 * 6e4)), rule, url, title, desc };
}
function fold(line) {
  const enc = new TextEncoder();
  let out = '', cur = '', n = 0;
  for (const ch of line) { const b = enc.encode(ch).length; if (n + b > 74) { out += cur + '\r\n '; cur = ''; n = 1; } cur += ch; n += b; }
  return out + cur;
}
function icsText(c) {
  const p = T.pad, u = new Date();
  const stamp = `${u.getUTCFullYear()}${p(u.getUTCMonth() + 1)}${p(u.getUTCDate())}T${p(u.getUTCHours())}${p(u.getUTCMinutes())}${p(u.getUTCSeconds())}Z`;
  const e = s => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tirelire//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:tirelire-${c.g.id}@tirelire.app`, `DTSTAMP:${stamp}`, `DTSTART:${c.start}`, 'DURATION:PT15M', c.rule && `RRULE:${c.rule}`,
    `SUMMARY:${e(c.title)}`, `DESCRIPTION:${e(c.desc)}`, `URL:${c.url}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${e(c.title + ' : garde le cap !')}`, 'TRIGGER:-PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).map(fold).join('\r\n') + '\r\n';
}
function gcalUrl(c) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: c.title, details: c.desc, dates: c.start + '/' + c.end });
  if (c.rule) q.set('recur', 'RRULE:' + c.rule);
  return 'https://calendar.google.com/calendar/render?' + q.toString();
}
function openCal(id) {
  const g = st.goals.find(x => x.id === id);
  if (!g) return;
  const c = calParts(g);
  if (!c) { toast('Cette alarme n’a plus de date à venir. Modifie l’objectif pour en choisir une.', { ms: 6000 }); return; }
  $('#calWhen').textContent = remText(g, false).toLowerCase();
  $('#calG').href = gcalUrl(c);
  $('#calIcs').onclick = () => { saveFile(`tirelire-${slug(g.name)}.ics`, icsText(c), 'text/calendar', false); toast(T.fr(isIOS ? 'Fichier prêt : ouvre-le pour l’ajouter au Calendrier.' : 'Fichier prêt : ouvre-le avec ton agenda.'), { ms: 6000 }); };
  showSheet('#dCal');
}

/* ================= fichiers : sauvegarde, CSV ================= */
async function saveFile(name, text, type, preferShare = true) {
  const blob = new Blob([text], { type });
  if (preferShare && coarse && navigator.canShare && typeof File === 'function') {
    const file = new File([blob], name, { type });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e && e.name === 'AbortError') return false; }
    }
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
  return true;
}
async function exportJSON() {
  const data = JSON.stringify(Object.assign({ app: 'tirelire', exportedAt: new Date().toISOString() }, T.syncPayload(st)), null, 1);
  if (await saveFile(`tirelire-sauvegarde-${T.today()}.json`, data, 'application/json')) {
    st.local.lastBackup = now(); save({ sync: false }); renderSettings(); renderTip(); toast('Sauvegarde exportée.');
  }
}
async function importJSON() {
  const inp = $('#bkImp'), f = inp.files && inp.files[0];
  inp.value = '';
  if (!f) return;
  if (f.size > 5e6) { toast('Fichier trop volumineux.'); return; }
  let raw;
  try { raw = JSON.parse(await f.text()); } catch { toast('Ce fichier n’est pas une sauvegarde Tirelire valide.'); return; }
  const s = T.normalize(raw);
  if (!s.moves.length && !s.goals.length) { toast('Aucune donnée trouvée dans ce fichier.'); return; }
  const ok = await ask('Restaurer cette sauvegarde ?', `${s.moves.length} mouvement${s.moves.length > 1 ? 's' : ''} et ${s.goals.length} objectif${s.goals.length > 1 ? 's' : ''}. Tes données actuelles seront remplacées.`, 'Restaurer');
  if (!ok) return;
  s.rev = st.rev; s.local = st.local; s.snooze = {};
  const t = now();
  for (const m of s.moves) m.up = t;
  for (const g of s.goals) { g.up = t; g.next = T.nextOcc(g.rem, t); }
  s.settings.up = t;
  for (const m of st.moves) if (!s.moves.some(x => x.id === m.id)) s.deleted[m.id] = t;
  for (const g of st.goals) if (!s.goals.some(x => x.id === g.id)) s.deleted[g.id] = t;
  st = s;
  syncHits(false); checkBadges(false);
  commit(false);
  toast('Sauvegarde restaurée.', { kind: 'win-t' });
}
function exportCsv() {
  const dec = (n, d = 2) => (n === '' || n == null ? '' : Number(n).toFixed(d).replace('.', ','));
  const txt = s => { s = String(s || ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = ['date', 'type', 'panier', 'categorie', 'devise', 'montant', 'frais', 'taux_fcfa', 'montant_fcfa', 'depenses_fcfa', 'epargne_fcfa', 'recu_fcfa', 'service', 'note'];
  const rows = [...st.moves].sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at).map(m =>
    m.type === 'in' ? [m.date, 'entrée', 'les deux', '', m.cur, dec(m.amt), '', dec(m.xr, 4), m.xaf, m.dep, m.ep, '', '', txt(m.note)]
    : m.type === 'tx' ? [m.date, 'envoi', m.basket === 'dep' ? 'dépenses' : 'épargne', 'Famille', m.cur, dec(m.amt), dec(m.fee), dec(m.xr, 4), -m.xaf, m.basket === 'dep' ? -m.cost : '', m.basket === 'ep' ? -m.cost : '', m.recv, txt(m.svc), txt(m.note)]
    : [m.date, 'sortie', m.basket === 'dep' ? 'dépenses' : 'épargne', txt(m.cat), m.cur, dec(m.amt), '', dec(m.xr, 4), -m.xaf, m.basket === 'dep' ? -m.xaf : '', m.basket === 'ep' ? -m.xaf : '', '', '', txt(m.note)]);
  saveFile(`tirelire-${T.today()}.csv`, '\ufeff' + [head, ...rows].map(r => r.join(';')).join('\r\n') + '\r\n', 'text/csv');
}

/* ================= confirmation, notifications internes ================= */
function ask(title, msg, okLabel = 'Confirmer') {
  return new Promise(res => {
    const d = $('#dConfirm');
    $('#cT').textContent = title;
    $('#cM').textContent = T.fr(msg);
    $('#cOk').textContent = okLabel;
    d.returnValue = '';
    d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true });
    d.showModal();
  });
}
function toast(msg, o = {}) {
  const box = $('#toasts'), el = document.createElement('div'), p = document.createElement('p');
  el.className = 'toast' + (o.kind ? ' ' + o.kind : '');
  el.setAttribute('role', 'status');
  p.textContent = msg;
  el.append(p);
  let t = 0;
  const close = () => { clearTimeout(t); el.classList.add('out'); setTimeout(() => el.remove(), 220); };
  if (o.action) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = o.action;
    b.addEventListener('click', () => { close(); if (o.onAction) o.onAction(); });
    el.append(b);
  }
  p.addEventListener('click', close);
  box.append(el);
  while (box.children.length > 2) box.firstElementChild.remove();
  t = setTimeout(close, o.ms || 4000);
}

/* ================= installation, service worker ================= */
async function doInstall() {
  if (!installEvt) { location.hash = '#reglages'; return; }
  const ev = installEvt;
  installEvt = null;
  try { ev.prompt(); await ev.userChoice; } catch { /* rien */ }
  renderInstallCard(); renderSettings();
}
function registerSW() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const had = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had || reloading) return; reloading = true; flush().finally(() => location.reload()); });
  navigator.serviceWorker.addEventListener('message', e => { const d = e.data || {}; if (d.type === 'route' && VIEWS.includes(d.view)) location.hash = '#' + d.view; });
  navigator.serviceWorker.register('sw.js').then(reg => {
    swReg = reg;
    const offer = () => { if (reg.waiting && navigator.serviceWorker.controller) toast('Une nouvelle version de Tirelire est prête.', { action: 'Mettre à jour', ms: 20000, onAction: () => reg.waiting && reg.waiting.postMessage('skip') }); };
    offer();
    reg.addEventListener('updatefound', () => { const w = reg.installing; if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') offer(); }); });
    if (notifState() === 'granted') regPeriodic();
    if (st.local.push.on) pushSync(false);
  }).catch(() => { /* hors HTTPS ou bloqué */ });
}

/* ================= branchements ================= */
const ACTIONS = {
  move: v => { const m = st.moves.find(x => x.id === v); if (m) { if (m.type === 'in') openEntry(m.id); else if (m.type === 'tx') openTx(m.id); else openOut(m.basket, m.id); } },
  out: v => openOut(v), tx: () => openTx(), editGoal: v => openGoal(v), cal: v => openCal(v),
  preset: v => { const p = PRESETS[+v]; if (!p) return; if ($('#dGoal').open) applyPreset(p); else openGoal(null, p); },
  close: (v, b) => { const dl = b.closest('dialog'); if (dl) dl.close(); },
  newGoal: () => openGoal(), notif: () => enableNotif(), install: () => doInstall(),
  hideInstall: () => { st.local.hideInstall = true; save({ sync: false }); renderInstallCard(); },
  backup: () => exportJSON(), tipLater: () => { st.local.tipAt = now(); save({ sync: false }); renderTip(); },
  pay: v => payNow(v),
  payEdit: v => { const r = st.settings.recurring.find(x => x.id === v); if (r) openEntry(null, { cur: r.cur, amt: r.amt, name: r.name, rid: r.id }); },
  paySkip: v => { markPaid(v); commit(false); toast('D’accord, rien pour ce mois-ci.'); },
  rec: v => openRec(v), fx: () => fetchRates(true),
  pushOn: () => pushEnable(), pushTest: () => pushTest(), pushOff: () => pushOff(),
  lockSet: () => openPin(), lockOff: () => lockOff(), lockNow: () => lockNow(), bioOn: () => bioEnable(),
  syncOn: () => syncEnable(), syncJoin: () => syncJoinOpen(), syncNow: () => syncNow(true), syncKey: () => showKey(false), syncOff: () => syncOff(),
  xrEdit: () => { const xr = entryXr(); $('#eXrWrap').hidden = false; $('#eXr').value = xr ? T.rateTxt(xr, 4) : ''; $('#eXr').focus(); updEntry(); }
};
const ATTRS = Object.keys(ACTIONS).map(k => 'data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()));
function onClick(e) {
  const b = e.target.closest(ATTRS.map(a => `[${a}]`).join(','));
  if (!b) return;
  for (const k of Object.keys(ACTIONS)) if (k in b.dataset) { ACTIONS[k](b.dataset[k], b); return; }
}

function wire() {
  $('#gMd').innerHTML = Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i ? i + 1 : '1er'}</option>`).join('') + '<option value="-1">Dernier jour</option>';
  $('#rDay').innerHTML = Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">Le ${i ? i + 1 : '1er'}</option>`).join('') + '<option value="-1">Le dernier jour</option>';
  addEventListener('hashchange', route);
  document.addEventListener('click', onClick);
  document.addEventListener('pointerdown', unlockAudio, { passive: true });
  $('#fab').addEventListener('click', () => openEntry());
  $('#newGoal').addEventListener('click', () => openGoal());
  $('#maskBtn').addEventListener('click', () => { st.local.masked = !st.local.masked; save({ sync: false }); render(); });

  $('#fEntry').addEventListener('submit', saveEntry);
  $('#fEntry').addEventListener('input', () => { updEntry(); $('#eErr').hidden = true; });
  $('#fEntry').addEventListener('change', e => { if (e.target.name === 'ec') { $('#eXrWrap').hidden = true; } updEntry(); });
  $('#eDel').addEventListener('click', () => delMove(editEntry, '#dEntry'));
  $('#fOut').addEventListener('submit', saveOut);
  $('#fOut').addEventListener('input', () => { updOut(); $('#oErr').hidden = true; });
  $('#fOut').addEventListener('change', updOut);
  $('#oDel').addEventListener('click', () => delMove(editOut, '#dOut'));
  $('#fTx').addEventListener('submit', saveTx);
  $('#fTx').addEventListener('input', () => { updTx(); $('#tErr').hidden = true; });
  $('#fTx').addEventListener('change', updTx);
  $('#tDel').addEventListener('click', () => delMove(editTx, '#dTx'));
  $('#fGoal').addEventListener('submit', saveGoal);
  $('#fGoal').addEventListener('input', () => { updGoal(); $('#gErr').hidden = true; });
  $('#fGoal').addEventListener('change', updGoal);
  $('#gDel').addEventListener('click', delGoal);
  $('#fRec').addEventListener('submit', saveRec);
  $('#fRec').addEventListener('change', () => { $('#rUnit').textContent = UNIT[radio('rc')]; });
  $('#rDel').addEventListener('click', delRec);
  $('#fPin').addEventListener('submit', savePin);
  $('#fSync').addEventListener('submit', syncSubmit);
  $('#syncCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(st.local.sync.key); toast('Clé copiée.'); } catch { toast('Copie impossible : sélectionne la clé et copie-la.'); } });
  $('#pad').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) padKey(b.dataset.k); });
  document.addEventListener('keydown', e => { if (locked && /^[0-9]$/.test(e.key)) padKey(e.key); else if (locked && e.key === 'Backspace') padKey('del'); });

  for (const d of $$('dialog')) {
    d.addEventListener('click', e => {
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
    });
    d.addEventListener('close', () => setTimeout(drainAlarms, 250));
  }
  $('#aLater').addEventListener('click', () => {
    const id = $('#dAlarm').dataset.goal;
    if (st.goals.some(g => g.id === id)) { st.snooze[id] = now() + 10 * 6e4; save({ sync: false }); }
    $('#dAlarm').close();
    toast('C’est noté : je te le rappelle dans 10 minutes.');
  });
  $('#aAdd').addEventListener('click', () => { $('#dAlarm').close(); openEntry(); });
  $('#aOk').addEventListener('click', () => $('#dAlarm').close());
  $('#wNext').addEventListener('click', () => { $('#dWin').close(); openGoal(); });
  $('#cheerX').addEventListener('click', () => { st.local.cheerHidden = T.today(); save({ sync: false }); renderCheer(); });
  $('#hFilter').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    histF = b.dataset.f;
    for (const x of $$('#hFilter button')) x.setAttribute('aria-pressed', String(x === b));
    renderHistory();
  });
  $('#hSearch').addEventListener('input', renderHistory);

  const setS = (k, v) => { st.settings[k] = v; st.settings.up = now(); save(); render(); };
  $('#sName').addEventListener('change', () => setS('name', $('#sName').value.trim().slice(0, 30)));
  $('#sEntryCur').addEventListener('change', () => setS('entryCur', $('#sEntryCur').value));
  $('#sShowCur').addEventListener('change', () => setS('showCur', $('#sShowCur').value));
  $('#sPct').addEventListener('change', () => {
    const v = Math.round(+$('#sPct').value);
    if (v >= 0 && v <= 100) { setS('pctDep', v); toast(T.fr(`Nouvelle répartition : ${v} % dépenses, ${100 - v} % épargne.`)); }
    else { $('#sPct').value = st.settings.pctDep; toast('Choisis un pourcentage entre 0 et 100.'); }
  });
  $('#sBudget').addEventListener('change', () => {
    const v = Math.round(parseAmount($('#sBudget').value) || 0);
    setS('budget', Math.max(0, v));
    toast(v > 0 ? T.fr(`Budget mensuel : ${T.fcfa(v)}.`) : 'Budget sans limite.');
  });
  $('#sSound').addEventListener('change', () => setS('sound', $('#sSound').checked));
  $('#nOn').addEventListener('click', enableNotif);
  $('#nTest').addEventListener('click', testAlarm);
  $('#recAdd').addEventListener('click', () => openRec());
  $('#instBtn').addEventListener('click', doInstall);
  $('#bkExp').addEventListener('click', exportJSON);
  $('#bkImp').addEventListener('change', importJSON);
  $('#bkCsv').addEventListener('click', exportCsv);
  $('#wipe').addEventListener('click', async () => {
    if (!(await ask('Tout effacer sur ce téléphone ?', 'Toutes tes entrées, sorties, envois et objectifs seront supprimés de ce téléphone. Si la synchronisation est active, ils seront aussi effacés de tes autres appareils.', 'Tout effacer'))) return;
    const t = now();
    for (const x of [...st.moves, ...st.goals]) st.deleted[x.id] = t;
    st.moves = []; st.goals = []; st.badges = {}; st.snooze = {};
    commit(false);
    toast('Données effacées.');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = now(); flush(); return; }
    const L = st.local.lock;
    if (L && !locked && hiddenAt && now() - hiddenAt >= L.after * 6e4) lockNow();
    refresh().then(() => { checkAlarms(); renderCheer(); $('#hello').textContent = greet(); fetchRates(false); if (st.local.sync.on && now() - st.local.sync.at > 30000) syncNow(false); });
    if (swReg) swReg.update().catch(() => {});
  });
  addEventListener('pagehide', () => { flush(); });
  addEventListener('online', () => { fetchRates(false); syncSoon(500); pushSoon(); });
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; renderInstallCard(); renderSettings(); });
  addEventListener('appinstalled', () => { installEvt = null; toast('Tirelire est installée sur ton téléphone.', { kind: 'win-t' }); renderInstallCard(); renderSettings(); });
}

async function init() {
  wire();
  await load();
  if (st.local.lock) lockNow();
  syncHits(false);
  checkBadges(false);
  render();
  route();
  if (!location.hash) history.replaceState(null, '', '#accueil');
  checkAlarms();
  setInterval(checkAlarms, 15000);
  setInterval(() => { if (document.visibilityState === 'visible') fetchRates(false); }, 10 * 6e4);
  registerSW();
  fetchRates(false);
  if (st.local.sync.on) syncNow(false);
}
init();
}
