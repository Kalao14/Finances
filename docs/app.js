/* Tirelire · interface de la page */
{
'use strict';
const T = self.TL;
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VIEWS = ['accueil', 'objectifs', 'historique', 'reglages'];
const BASIS = { ep: 'Panier épargne', dep: 'Panier dépenses', in: 'Toutes les entrées' };
const WD = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const coarse = matchMedia('(pointer: coarse)').matches;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const fLong = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const fMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const fMon = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
const fNext = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const PRESETS = [
  { name: 'Fonds d’urgence', target: 500000, basis: 'ep', label: '500 000 F' },
  { name: 'Premier million', target: 1000000, basis: 'ep', label: '1 000 000 F' },
  { name: 'Entrées du mois', eur: 1000, basis: 'in', month: true, label: '1 000 €' },
  { name: 'Grand projet', target: 5000000, basis: 'ep', year: true, label: '5 000 000 F' }
];

let st = T.blank();
let store = 'idb', dirty = false, saveTimer = 0, swReg = null, installEvt = null, view = 'accueil';
let editEntry = null, editOut = null, editGoal = null, histF = 'all', actx = null, warned = false;
const alarmQ = [];

/* ================= stockage ================= */
async function load() {
  let raw = null;
  try { raw = await T.IDB.get('state'); } catch { store = 'ls'; }
  if (!raw) { try { const s = localStorage.getItem('tirelire'); if (s) raw = JSON.parse(s); } catch { if (store === 'ls') store = 'mem'; } }
  st = T.normalize(raw);
}
function save() { dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(flush, 150); }
async function flush() {
  clearTimeout(saveTimer); saveTimer = 0;
  if (!dirty) return;
  dirty = false;
  st.rev = (st.rev || 0) + 1;
  if (store === 'idb') { try { await T.IDB.set('state', st); return; } catch { store = 'ls'; } }
  if (store === 'ls') { try { localStorage.setItem('tirelire', JSON.stringify(st)); return; } catch { store = 'mem'; } }
  if (!warned) { warned = true; toast('Stockage indisponible : tes données ne seront pas gardées après fermeture.', { ms: 8000 }); }
}
/* Recharge si le service worker a modifié l'état pendant que l'app était cachée. */
async function refresh() {
  if (store !== 'idb' || dirty) return;
  try {
    const raw = await T.IDB.get('state');
    if (raw && (raw.rev || 0) > (st.rev || 0)) { st = T.normalize(raw); render(); }
  } catch { /* rien */ }
}
function persist() {
  if (st.settings.persisted || !navigator.storage || !navigator.storage.persist) return;
  navigator.storage.persist().then(ok => { if (ok) { st.settings.persisted = true; save(); } }).catch(() => {});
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

/* Accepte 1500 · 1 500,50 · 1.500,50 · 1,500.50 · 1500.5 */
function parseAmount(v) {
  let s = String(v || '').replace(/[\s\u00a0\u202f€]/g, '').replace(/f(cfa)?$/i, '');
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
  const els = root.querySelectorAll('[data-w]');
  requestAnimationFrame(() => { for (const el of els) el.style.width = el.dataset.w + '%'; });
}
function err(sel, msg) { const p = $(sel); p.textContent = T.fr(msg); p.hidden = false; }

/* ================= rendu ================= */
function render() { renderHome(); renderGoals(); renderHistory(); renderSettings(); }

function renderHome() {
  const s = st.settings, t = T.totals(st);
  $('#hello').textContent = greet();
  $('#totX').textContent = T.num(t.inX);
  $('#totE').textContent = T.eur(t.inE);
  $('#totN').textContent = t.n + (t.n > 1 ? ' entrées' : ' entrée');
  const last = st.moves.filter(m => m.type === 'in').sort(byDate)[0];
  $('#lastIn').textContent = last ? T.fr(`Dernière : +${T.eur(last.eur)} le ${short(last.date)}`) : 'Aucune entrée pour l’instant';
  $('#rateTxt').textContent = T.rateTxt(s.rate);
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
  $('#bDe').textContent = '≈ ' + T.eur(t.balDep / s.rate);
  $('#bDs').textContent = t.balDep < 0 ? T.fr(`Dépassé de ${T.fcfa(-t.balDep)} !`) : `Reçu ${T.num(t.dep)} · dépensé ${T.num(t.outDep)}`;
  $('#bDs').classList.toggle('neg', t.balDep < 0);
  $('#bE').textContent = T.num(t.balEp);
  $('#bE').parentElement.classList.toggle('neg', t.balEp < 0);
  $('#bEe').textContent = '≈ ' + T.eur(t.balEp / s.rate);
  $('#bEs').textContent = `Reçu ${T.num(t.ep)} · retiré ${T.num(t.outEp)}`;

  renderCheer(); renderInstallCard(); renderTip(); renderFocus(); renderRecent();
}

function renderCheer() {
  $('#cheerTxt').textContent = T.dailyMsg(st);
  $('#cheer').hidden = st.settings.cheerHidden === T.today();
}

function renderInstallCard() {
  const el = $('#installCard');
  if (standalone() || st.settings.hideInstall || (!installEvt && !isIOS)) { el.innerHTML = ''; return; }
  const txt = installEvt
    ? 'Installe Tirelire sur ton téléphone : une icône sur l’écran d’accueil, en plein écran, même hors connexion.'
    : 'Pour installer Tirelire sur ton iPhone : dans Safari, touche Partager puis « Sur l’écran d’accueil ».';
  el.innerHTML = `<article class="tip green"><p>${esc(T.fr(txt))}</p><div class="btns">` +
    (installEvt ? '<button class="btn primary" type="button" data-install><svg class="i"><use href="#i-phone"/></svg>Installer</button>' : '') +
    `<button class="btn ghost" type="button" data-hide-install>${installEvt ? 'Plus tard' : 'OK'}</button></div></article>`;
}

function renderTip() {
  const s = st.settings;
  const due = st.moves.length >= 3 && Date.now() - Math.max(s.lastBackup, s.tipAt) > 30 * T.JOUR;
  $('#tipCard').innerHTML = due
    ? `<article class="tip"><p>${esc(T.fr('Tes données ne sont que sur ce téléphone. Exporte une sauvegarde pour ne rien perdre.'))}</p>` +
      '<div class="btns"><button class="btn dark" type="button" data-backup>Exporter maintenant</button><button class="btn ghost" type="button" data-tip-later>Plus tard</button></div></article>'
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
      `<small>${esc(T.fcfa(m.xaf))}</small></span><span class="mv-a">+${esc(T.eur(m.eur))}</span></button></li>`;
  }
  const lbl = m.basket === 'dep' ? 'Dépense' : 'Retrait d’épargne';
  return `<li><button class="mv out" type="button" data-move="${esc(m.id)}">${day}<span class="mv-n"><span>${esc(m.note || lbl)}</span>` +
    `<small>${m.basket === 'dep' ? 'Panier dépenses' : 'Panier épargne'}${m.eur ? ' · ' + esc(T.eur(m.eur)) : ''}</small></span><span class="mv-a">−${esc(T.fcfa(m.xaf))}</span></button></li>`;
}

function renderRecent() {
  const list = [...st.moves].sort(byDate).slice(0, 5);
  $('#recent').innerHTML = list.length ? list.map(moveRow).join('')
    : `<li class="empty"><b>Aucune entrée</b>${esc(T.fr('Touche + pour enregistrer ton premier montant en euros : il sera converti en FCFA et réparti tout seul.'))}</li>`;
}

function remText(g, withNext = true) {
  const r = g.rem, h = r.time;
  let t = r.freq === 'daily' ? `Chaque jour à ${h}`
    : r.freq === 'weekly' ? `Chaque ${WD[r.wd]} à ${h}`
    : r.freq === 'monthly' ? (r.md === -1 ? `Le dernier jour du mois à ${h}` : `Le ${r.md === 1 ? '1er' : r.md} de chaque mois à ${h}`)
    : r.freq === 'once' && r.date ? `Le ${long(r.date)} à ${h}` : '';
  if (withNext) {
    if (g.next) t += ' · prochaine : ' + fNext.format(g.next);
    else if (r.freq === 'once') t += ' · passée';
  }
  return T.fr(t);
}

function goalCard(g, focus) {
  const i = T.goalInfo(st, g), done = i.status === 'done', w = Math.min(100, i.pct);
  let lines = '';
  if (done) {
    const extra = Math.max(0, i.val) - g.target;
    lines = `<p class="g-s"><span class="chip">Atteint</span> ${extra > 0 ? esc(T.fr(`avec ${T.fcfa(extra)} de plus. Bravo !`)) : 'Bravo !'}</p>`;
  } else {
    lines = `<p class="g-s">Reste <b>${esc(T.fcfa(i.remaining))}</b>${i.eurNeeded ? ` · ≈ <b>${esc(T.eur0(i.eurNeeded))}</b> d’entrées` : ''}</p>`;
    if (g.deadline) {
      const chip = i.status === 'overdue' ? '<span class="chip warn">Date passée</span>'
        : i.status === 'behind' ? '<span class="chip warn">En retard</span>' : '<span class="chip">Dans les temps</span>';
      const pace = i.daysLeft > 0 ? ` ${i.daysLeft} j restants · vise <b>${esc(T.fcfa(i.paceW))}</b> par semaine` : '';
      lines += `<p class="g-s">${chip}${pace}</p>`;
    }
  }
  const rem = g.rem.freq !== 'none' && !done ? `<p class="g-r"><svg class="i"><use href="#i-bell"/></svg><span>${esc(remText(g))}</span></p>` : '';
  const meta = [BASIS[g.basis], g.start ? 'depuis le ' + short(g.start) : '', g.deadline ? 'avant le ' + long(g.deadline) : ''].filter(Boolean).join(' · ');
  const actions = focus ? '' : `<div class="btns"><button class="btn sm ghost" type="button" data-edit-goal="${esc(g.id)}">Modifier</button>` +
    (g.rem.freq !== 'none' && !done ? `<button class="btn sm ghost" type="button" data-cal="${esc(g.id)}"><svg class="i"><use href="#i-cal"/></svg>Alarme dans l’agenda</button>` : '') + '</div>';
  return `<article class="card goal${done ? ' done' : ''}${focus ? ' focus' : ''}">` +
    (focus ? '<div class="card-h"><h2>Objectif en cours</h2><a class="more" href="#objectifs">Tous les objectifs</a></div>' : '') +
    `<div class="g-h"><div><h3>${esc(g.name)}</h3><p class="g-m">${esc(meta)}</p></div><p class="g-p">${esc(T.pctTxt(i.pct))}<small>&nbsp;%</small></p></div>` +
    `<div class="meter" role="progressbar" aria-label="Progression" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(w)}"><i data-w="${w.toFixed(2)}"></i><b class="tick" data-l="25"></b><b class="tick" data-l="50"></b><b class="tick" data-l="75"></b></div>` +
    `<p class="g-v"><b>${esc(T.num(Math.max(0, i.val)))}</b> sur ${esc(T.fcfa(g.target))}</p>${lines}${rem}${actions}</article>`;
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
}

function notifState() {
  if (!('Notification' in window)) return isIOS && !standalone() ? 'ios-install' : 'unsupported';
  return Notification.permission;
}

function renderNotifCard() {
  const el = $('#notifCard'), ns = notifState();
  if (!st.goals.some(g => g.rem.freq !== 'none') || ns === 'granted') { el.innerHTML = ''; return; }
  const txt = {
    'ios-install': 'Sur iPhone, installe d’abord Tirelire sur l’écran d’accueil (Partager puis « Sur l’écran d’accueil »), puis active les notifications pour voir tes alarmes.',
    denied: 'Les notifications sont bloquées pour Tirelire. Autorise-les dans les réglages du navigateur pour voir tes alarmes.',
    unsupported: 'Ce navigateur n’affiche pas les notifications : tes alarmes apparaîtront dans l’app. Ajoute-les aussi à ton agenda.',
    default: 'Active les notifications pour que tes alarmes s’affichent sur ton téléphone.'
  }[ns];
  el.innerHTML = `<article class="tip"><p>${esc(T.fr(txt))}</p>` +
    (ns === 'default' ? '<div class="btns"><button class="btn primary" type="button" data-notif><svg class="i"><use href="#i-bell"/></svg>Activer les notifications</button></div>' : '') + '</article>';
}

function renderHistory() {
  const q = norm($('#hSearch').value.trim());
  const list = st.moves.filter(m => (histF === 'all' || m.type === histF) &&
    (!q || norm(`${m.note} ${m.type === 'in' ? 'entree' : m.basket === 'dep' ? 'depense' : 'retrait epargne'}`).includes(q))).sort(byDate);
  if (!list.length) {
    $('#hist').innerHTML = st.moves.length
      ? '<p class="card empty"><b>Aucun résultat</b>Essaie un autre mot ou un autre filtre.</p>'
      : `<p class="card empty"><b>Rien pour l’instant</b>${esc(T.fr('Tes entrées et tes sorties apparaîtront ici, mois par mois.'))}</p>`;
    return;
  }
  const groups = new Map();
  for (const m of list) { const k = m.date.slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
  let html = '';
  for (const [k, ms] of groups) {
    const ins = ms.filter(m => m.type === 'in'), outs = ms.filter(m => m.type === 'out');
    const parts = [];
    if (ins.length) parts.push(`+${T.eur(ins.reduce((a, m) => a + m.eur, 0))} · ${T.fcfa(ins.reduce((a, m) => a + m.xaf, 0))}`);
    if (outs.length) parts.push(`−${T.fcfa(outs.reduce((a, m) => a + m.xaf, 0))}`);
    html += `<section class="card month"><header class="month-h"><h3>${esc(cap(fMonth.format(T.parseDay(k + '-01'))))}</h3><p>${esc(parts.join(' · '))}</p></header>` +
      `<ul class="moves">${ms.map(moveRow).join('')}</ul></section>`;
  }
  $('#hist').innerHTML = html;
}

function renderSettings() {
  const s = st.settings, a = document.activeElement;
  if (a !== $('#sName')) $('#sName').value = s.name;
  if (a !== $('#sRate')) $('#sRate').value = T.rateTxt(s.rate);
  if (a !== $('#sPct')) $('#sPct').value = s.pctDep;
  $('#sPctHint').textContent = T.fr(`Épargne : ${100 - s.pctDep} %. Les entrées déjà enregistrées gardent leur répartition.`);
  $('#sSound').checked = s.sound;
  const ns = notifState();
  $('#nState').textContent = {
    granted: 'Notifications activées sur cet appareil.',
    default: 'Notifications pas encore activées.',
    denied: 'Notifications bloquées dans le navigateur.',
    unsupported: 'Ce navigateur ne gère pas les notifications.',
    'ios-install': 'Sur iPhone, installe d’abord l’app pour activer les notifications.'
  }[ns];
  $('#nOn').hidden = ns !== 'default';
  $('#instTxt').textContent = T.fr(standalone() ? 'Tirelire est installée sur cet appareil.'
    : installEvt ? 'Ajoute Tirelire à ton écran d’accueil : plein écran, utilisable hors connexion.'
    : isIOS ? 'Dans Safari, touche Partager puis « Sur l’écran d’accueil ».'
    : 'Dans le menu du navigateur, choisis « Installer l’application » ou « Ajouter à l’écran d’accueil ».');
  $('#instBtn').hidden = !installEvt;
  $('#bkTxt').textContent = T.fr((s.lastBackup ? `Dernière sauvegarde : ${fLong.format(s.lastBackup)}. ` : 'Aucune sauvegarde pour l’instant. ') +
    'Tes données ne sont que sur ce téléphone : exporte une sauvegarde de temps en temps (dans tes fichiers ou par e-mail) pour pouvoir la restaurer.');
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
  if (add) openEntry();
}

/* ================= feuilles ================= */
function showSheet(sel, focusSel) {
  const d = $(sel);
  if (!d.open) d.showModal();
  if (focusSel) $(focusSel).focus();
}

function fillNotes() {
  const seen = new Set(), out = [];
  for (const m of [...st.moves].sort(byDate)) {
    if (m.type === 'in' && m.note && !seen.has(m.note)) { seen.add(m.note); out.push(m.note); if (out.length >= 12) break; }
  }
  $('#notes').innerHTML = out.map(n => `<option value="${esc(n)}"></option>`).join('');
}

function openEntry(id) {
  const m = id ? st.moves.find(x => x.id === id && x.type === 'in') : null;
  editEntry = m ? m.id : null;
  $('#dEntryT').textContent = m ? 'Modifier l’entrée' : 'Nouvelle entrée';
  $('#eAmt').value = m ? String(m.eur).replace('.', ',') : '';
  $('#eDate').value = m ? m.date : T.today();
  $('#eNote').value = m ? m.note : '';
  $('#eDel').hidden = !m;
  $('#eErr').hidden = true;
  fillNotes();
  updEntry();
  showSheet('#dEntry', m ? null : '#eAmt');
}
function updEntry() {
  const v = parseAmount($('#eAmt').value);
  const m = editEntry && st.moves.find(x => x.id === editEntry);
  const rate = m ? m.rate : st.settings.rate, pct = m ? m.pct : st.settings.pctDep;
  const c = v > 0 && v < 1e8 ? T.convert(v, rate, pct) : { xaf: 0, dep: 0, ep: 0 };
  $('#eX').textContent = T.num(c.xaf);
  $('#eD').textContent = T.num(c.dep);
  $('#eE').textContent = T.num(c.ep);
  $('#ePD').textContent = pct;
  $('#ePE').textContent = 100 - pct;
}
function saveEntry(e) {
  e.preventDefault();
  const v = parseAmount($('#eAmt').value);
  if (!(v > 0)) return err('#eErr', 'Indique le montant reçu en euros, par exemple 1 500,50.');
  if (v >= 1e8) return err('#eErr', 'Ce montant semble trop élevé.');
  const date = T.isDay($('#eDate').value) ? $('#eDate').value : T.today();
  const note = $('#eNote').value.trim().slice(0, 80);
  const amount = Math.round(v * 100) / 100;
  const wasEdit = !!editEntry;
  let m;
  if (wasEdit) {
    m = st.moves.find(x => x.id === editEntry);
    if (!m) { $('#dEntry').close(); return; }
    Object.assign(m, { eur: amount, date, note }, T.convert(amount, m.rate, m.pct));
  } else {
    const s = st.settings;
    m = Object.assign({ id: T.uid(), type: 'in', date, eur: amount, rate: s.rate, pct: s.pctDep }, T.convert(amount, s.rate, s.pctDep), { note, at: Date.now() });
    st.moves.push(m);
  }
  $('#dEntry').close();
  const ev = commit(!wasEdit);
  if (ev.length) celebrate(ev);
  else if (wasEdit) toast('Entrée modifiée.');
  else { toast(T.entryMsg(st, m), { kind: 'win-t', ms: 6000 }); ring(true, true); }
  if (!wasEdit) persist();
}

function delMove(id, dlg) {
  const i = st.moves.findIndex(x => x.id === id);
  if (i < 0) return;
  const [m] = st.moves.splice(i, 1);
  $(dlg).close();
  commit(false);
  toast(m.type === 'in' ? 'Entrée supprimée.' : 'Sortie supprimée.', {
    action: 'Annuler', ms: 7000,
    onAction: () => { st.moves.splice(Math.min(i, st.moves.length), 0, m); commit(false); toast('C’est rétabli.'); }
  });
}

function openOut(basket, id) {
  const m = id ? st.moves.find(x => x.id === id && x.type === 'out') : null;
  editOut = m ? m.id : null;
  setRadio('ob', m ? m.basket : basket === 'ep' ? 'ep' : 'dep');
  setRadio('oc', m && m.eur ? 'eur' : 'xaf');
  $('#oAmt').value = m ? (m.eur ? String(m.eur).replace('.', ',') : String(m.xaf)) : '';
  $('#oDate').value = m ? m.date : T.today();
  $('#oNote').value = m ? m.note : '';
  $('#oDel').hidden = !m;
  $('#oErr').hidden = true;
  updOut();
  showSheet('#dOut', m ? null : '#oAmt');
}
function outXaf() {
  const v = parseAmount($('#oAmt').value);
  if (!(v > 0)) return 0;
  return radio('oc') === 'eur' ? Math.round(v * st.settings.rate) : Math.round(v);
}
function updOut() {
  const cur = radio('oc'), b = radio('ob'), x = outXaf(), t = T.totals(st);
  $('#oUnit').textContent = cur === 'eur' ? '€' : 'FCFA';
  $('#oAmt').placeholder = cur === 'eur' ? '0,00' : '0';
  $('#dOutT').textContent = editOut ? 'Modifier la sortie' : b === 'ep' ? 'Retrait d’épargne' : 'Nouvelle dépense';
  let bal = b === 'dep' ? t.balDep : t.balEp;
  const m = editOut && st.moves.find(z => z.id === editOut);
  if (m && m.basket === b) bal += m.xaf;
  const left = bal - x;
  $('#oConv').innerHTML = (x ? (cur === 'eur' ? `= <b>${esc(T.fcfa(x))}</b> · ` : `≈ <b>${esc(T.eur(x / st.settings.rate))}</b> · `) : '') +
    `Restera dans le panier : <b class="${left < 0 ? 'neg' : ''}">${esc(T.fcfa(left))}</b>`;
}
function saveOut(e) {
  e.preventDefault();
  const x = outXaf();
  if (!(x > 0)) return err('#oErr', 'Indique le montant de la sortie.');
  if (x > 1e11) return err('#oErr', 'Ce montant semble trop élevé.');
  const cur = radio('oc'), v = parseAmount($('#oAmt').value), basket = radio('ob') === 'ep' ? 'ep' : 'dep';
  const rec = { basket, date: T.isDay($('#oDate').value) ? $('#oDate').value : T.today(), xaf: x, eur: cur === 'eur' ? Math.round(v * 100) / 100 : 0, note: $('#oNote').value.trim().slice(0, 80) };
  if (editOut) { const m = st.moves.find(z => z.id === editOut); if (m) Object.assign(m, rec); }
  else st.moves.push(Object.assign({ id: T.uid(), type: 'out' }, rec, { at: Date.now() }));
  const wasEdit = !!editOut;
  $('#dOut').close();
  commit(false);
  const t = T.totals(st), bal = basket === 'dep' ? t.balDep : t.balEp, nom = basket === 'dep' ? 'dépenses' : 'épargne';
  toast(T.fr(bal < 0 ? `${wasEdit ? 'Sortie modifiée' : 'Sortie enregistrée'}. Attention : panier ${nom} dépassé de ${T.fcfa(-bal)}.`
    : `${wasEdit ? 'Sortie modifiée' : 'Sortie enregistrée'}. Il reste ${T.fcfa(bal)} dans le panier ${nom}.`), { ms: 5000 });
}

function openGoal(id, preset) {
  const g = id ? st.goals.find(x => x.id === id) : null;
  editGoal = g ? g.id : null;
  $('#dGoalT').textContent = g ? 'Modifier l’objectif' : 'Nouvel objectif';
  $('#gPresets').innerHTML = g ? '' : presetBtns();
  $('#gPresets').hidden = !!g;
  const src = g || {};
  $('#gName').value = src.name || '';
  setRadio('gc', 'xaf');
  $('#gAmt').value = src.target ? String(src.target) : '';
  $('#gBasis').value = src.basis || 'ep';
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
function applyPreset(p) {
  const d = new Date();
  $('#gName').value = p.name;
  $('#gBasis').value = p.basis;
  if (p.eur) { setRadio('gc', 'eur'); $('#gAmt').value = String(p.eur); }
  else { setRadio('gc', 'xaf'); $('#gAmt').value = String(p.target); }
  if (p.month) {
    $('#gFrom').value = 'date';
    $('#gStart').value = T.today(new Date(d.getFullYear(), d.getMonth(), 1));
    $('#gDeadline').value = T.today(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  } else {
    $('#gFrom').value = 'all';
    $('#gDeadline').value = p.year ? T.today(new Date(d.getFullYear() + 1, d.getMonth(), d.getDate())) : '';
  }
  if ($('#gFreq').value === 'none') $('#gFreq').value = 'weekly';
  $('#gErr').hidden = true;
  updGoal();
}
function goalTarget() {
  const v = parseAmount($('#gAmt').value);
  if (!(v > 0)) return 0;
  return radio('gc') === 'eur' ? Math.round(v * st.settings.rate) : Math.round(v);
}
function updGoal() {
  const cur = radio('gc'), x = goalTarget(), basis = $('#gBasis').value;
  $('#gUnit').textContent = cur === 'eur' ? '€' : 'FCFA';
  $('#gAmt').placeholder = cur === 'eur' ? '0,00' : '0';
  let html = '';
  if (x) {
    html = cur === 'eur' ? `= <b>${esc(T.fcfa(x))}</b>` : `≈ <b>${esc(T.eur(x / st.settings.rate))}</b>`;
    const sh = basis === 'in' ? 1 : basis === 'ep' ? (100 - st.settings.pctDep) / 100 : st.settings.pctDep / 100;
    if (basis !== 'in' && sh > 0) html += ` · soit ≈ <b>${esc(T.eur0(x / st.settings.rate / sh))}</b> d’entrées`;
  }
  $('#gConv').innerHTML = html;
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
  if (!(target > 0)) return err('#gErr', 'Indique le montant à atteindre.');
  if (target > 1e12) return err('#gErr', 'Ce montant semble trop élevé.');
  const from = $('#gFrom').value;
  const start = from === 'all' ? null : from === 'today' ? T.today() : (T.isDay($('#gStart').value) ? $('#gStart').value : T.today());
  const deadline = T.isDay($('#gDeadline').value) ? $('#gDeadline').value : null;
  if (deadline && start && deadline < start) return err('#gErr', 'La date limite doit venir après la date de départ.');
  if (deadline && !editGoal && deadline < T.today()) return err('#gErr', 'La date limite est déjà passée.');
  const freq = $('#gFreq').value;
  const rem = {
    freq, time: /^\d{2}:\d{2}$/.test($('#gTime').value) ? $('#gTime').value : '09:00',
    wd: +$('#gWd').value, md: +$('#gMd').value, date: freq === 'once' && T.isDay($('#gDate').value) ? $('#gDate').value : null
  };
  if (freq === 'once' && !T.nextOcc(rem, Date.now())) return err('#gErr', 'Choisis une date et une heure d’alarme à venir.');
  const fields = { name, target, basis: $('#gBasis').value, start, deadline, rem, why: $('#gWhy').value.trim().slice(0, 140) };
  const wasEdit = !!editGoal;
  let g;
  if (wasEdit) { g = st.goals.find(x => x.id === editGoal); if (!g) { $('#dGoal').close(); return; } Object.assign(g, fields); }
  else { g = Object.assign({ id: T.uid() }, fields, { hits: [], next: null, last: null, createdAt: Date.now() }); st.goals.push(g); }
  g.next = T.nextOcc(g.rem, Date.now());
  delete st.snooze[g.id];
  $('#dGoal').close();
  commit(false);
  const i = T.goalInfo(st, g);
  toast(wasEdit ? 'Objectif mis à jour.' : T.fr(i.pct >= 1 ? `Objectif créé : tu en es déjà à ${T.pctTxt(i.pct)} % !` : 'Objectif créé. C’est parti !'), { kind: 'win-t' });
  if (g.rem.freq !== 'none' && notifState() === 'default') {
    setTimeout(() => toast('Active les notifications pour recevoir cette alarme.', { action: 'Activer', onAction: enableNotif, ms: 10000 }), 700);
  }
  if (view !== 'objectifs') location.hash = '#objectifs';
}
function delGoal() {
  const i = st.goals.findIndex(x => x.id === editGoal);
  if (i < 0) return;
  const [g] = st.goals.splice(i, 1);
  delete st.snooze[g.id];
  $('#dGoal').close();
  commit(false);
  toast(T.fr(`Objectif « ${g.name} » supprimé.`), { action: 'Annuler', ms: 7000, onAction: () => { st.goals.splice(Math.min(i, st.goals.length), 0, g); commit(false); } });
}

/* ================= paliers et célébrations ================= */
function syncHits(celebrate) {
  const ev = [];
  for (const g of st.goals) {
    const p = T.goalInfo(st, g).pct;
    const reached = T.PALIERS.filter(m => p >= m);
    const fresh = reached.filter(m => !g.hits.includes(m));
    g.hits = reached;
    if (celebrate && fresh.length) ev.push({ g, m: Math.max(...fresh) });
  }
  return ev;
}
function commit(celebrate) { const ev = syncHits(celebrate); save(); render(); return ev; }

function celebrate(ev) {
  const top = ev.find(e => e.m === 100);
  for (const e of ev) if (e !== top) toast(T.milestoneMsg(st, e.g, e.m), { kind: 'win-t', ms: 7000 });
  if (top) {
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
  const P = Array.from({ length: 110 }, () => ({
    x: r.width / 2 + (Math.random() - 0.5) * 80, y: r.height * 0.3, vx: (Math.random() - 0.5) * 10, vy: -Math.random() * 10 - 3,
    s: 5 + Math.random() * 7, a: Math.random() * 6.3, va: (Math.random() - 0.5) * 0.35, c: cols[(Math.random() * cols.length) | 0]
  }));
  const t0 = performance.now();
  const frame = t => {
    const k = (t - t0) / 1000;
    x.clearRect(0, 0, r.width, r.height);
    for (const p of P) {
      p.vy += 0.3; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      x.save(); x.translate(p.x, p.y); x.rotate(p.a);
      x.globalAlpha = Math.max(0, 1 - k / 2.8); x.fillStyle = p.c;
      x.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      x.restore();
    }
    if (k < 2.8 && $('#dWin').open) requestAnimationFrame(frame); else x.clearRect(0, 0, r.width, r.height);
  };
  requestAnimationFrame(frame);
}

/* ================= son et vibration ================= */
function unlockAudio() {
  try {
    if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (C) actx = new C(); }
    if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
  } catch { actx = null; }
}
function ring(win, soft) {
  if (!st.settings.sound) return;
  try { if (navigator.vibrate && !soft) navigator.vibrate(win ? [80, 60, 80, 60, 180] : [220, 110, 220, 110, 320]); } catch { /* rien */ }
  if (!actx || actx.state !== 'running') return;
  const t0 = actx.currentTime + 0.02;
  const notes = soft ? [659.25, 987.77] : win ? [523.25, 659.25, 783.99, 1046.5] : [880, 1174.66, 880, 1174.66, 1318.51];
  notes.forEach((f, i) => {
    const o = actx.createOscillator(), g = actx.createGain(), t = t0 + i * 0.16;
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(soft ? 0.12 : 0.24, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    o.connect(g); g.connect(actx.destination);
    o.start(t); o.stop(t + 0.45);
  });
}

/* ================= alarmes ================= */
function checkAlarms() {
  const now = Date.now(), due = [];
  let changed = false;
  for (const g of st.goals) {
    const active = g.rem.freq !== 'none' && T.goalInfo(st, g, now).status !== 'done';
    if (!active) { if (g.next) { g.next = null; changed = true; } continue; }
    if (!g.next) { const n = T.nextOcc(g.rem, now); if (n) { g.next = n; changed = true; } continue; }
    if (g.next <= now) { due.push({ g, at: g.next }); g.last = now; g.next = T.nextOcc(g.rem, now + 1000); changed = true; }
  }
  for (const [id, t] of Object.entries(st.snooze)) {
    if (t > now) continue;
    delete st.snooze[id]; changed = true;
    const g = st.goals.find(x => x.id === id);
    if (g && !due.some(d => d.g === g)) due.push({ g, at: t });
  }
  if (changed) { save(); renderGoals(); renderFocus(); }
  for (const d of due) fireAlarm(d.g, d.at);
}
function fireAlarm(g, at) {
  if (document.visibilityState === 'visible') { alarmQ.push({ g, at }); drainAlarms(); return; }
  const { title, body } = T.reminderText(st, g, T.goalInfo(st, g));
  notify(title, body, 'goal-' + g.id);
}
function drainAlarms() {
  if (!alarmQ.length || document.querySelector('dialog[open]')) return;
  const { g: q, at } = alarmQ.shift();
  const g = st.goals.find(x => x.id === q.id) || q;
  const i = T.goalInfo(st, g);
  $('#aK').textContent = (Date.now() - at > 120000 ? 'Alarme manquée · ' : 'Alarme · ') + fNext.format(at);
  $('#aT').textContent = g.name;
  $('#aP').textContent = T.fr(`${T.pctTxt(i.pct)} % atteint · reste ${T.fcfa(i.remaining)}`);
  $('#aM').textContent = T.statusMsg(st, g, i, Math.floor(Date.now() / 6e4)) + (g.why ? T.fr(` Rappelle-toi : ${g.why}`) : '');
  $('#aBar').style.width = '0%';
  $('#dAlarm').dataset.goal = g.id;
  $('#dAlarm').showModal();
  requestAnimationFrame(() => requestAnimationFrame(() => { $('#aBar').style.width = Math.min(100, i.pct) + '%'; }));
  ring(false);
}
async function notify(title, body, tag) {
  if (notifState() !== 'granted') return false;
  const opts = { body, tag: tag || 'tirelire', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { view: 'objectifs' } };
  try {
    const reg = swReg || (navigator.serviceWorker && await navigator.serviceWorker.getRegistration());
    if (reg) { await reg.showNotification(title, opts); return true; }
  } catch { /* on essaie autrement */ }
  try { new Notification(title, opts); return true; } catch { return false; }
}
async function enableNotif() {
  const s = notifState();
  if (s === 'ios-install') return toast('Sur iPhone, installe d’abord Tirelire sur l’écran d’accueil, puis active les notifications.', { ms: 7000 });
  if (s === 'unsupported') return toast('Ce navigateur ne gère pas les notifications. Ajoute tes alarmes à ton agenda.', { ms: 7000 });
  if (s === 'denied') return toast('Notifications bloquées : autorise-les dans les réglages du navigateur pour ce site.', { ms: 7000 });
  let p = 'default';
  try { p = await Notification.requestPermission(); } catch { /* ancien Safari */ }
  if (p === 'granted') { await notify('Notifications activées', T.fr('Tes alarmes d’objectifs s’afficheront ici. Bonne épargne !'), 'tirelire-on'); regPeriodic(); toast('Notifications activées.', { kind: 'win-t' }); }
  renderSettings(); renderNotifCard();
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
    { id: '_test', name: 'Exemple d’objectif', target: 1000000, basis: 'ep', start: null, deadline: null, rem: { freq: 'none', time: '09:00', wd: 1, md: 1, date: null }, why: '', hits: [], createdAt: Date.now() };
  const { title, body } = T.reminderText(st, g, T.goalInfo(st, g));
  notify(title, body, 'tirelire-test');
  alarmQ.push({ g, at: Date.now() });
  drainAlarms();
}

/* ================= agenda (.ics et Google Agenda) ================= */
function calParts(g) {
  const r = g.rem, first = (g.next && g.next > Date.now()) ? g.next : T.nextOcc(r, Date.now());
  if (!first) return null;
  const p = T.pad;
  const loc = d => `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}00`;
  let rule = r.freq === 'daily' ? 'FREQ=DAILY' : r.freq === 'weekly' ? 'FREQ=WEEKLY;BYDAY=' + BYDAY[r.wd] : r.freq === 'monthly' ? 'FREQ=MONTHLY;BYMONTHDAY=' + r.md : '';
  if (rule && g.deadline) rule += ';UNTIL=' + g.deadline.replace(/-/g, '') + 'T235959';
  const url = location.origin + location.pathname;
  const title = 'Tirelire · ' + g.name;
  const desc = `Objectif : ${T.fcfa(g.target)} (${BASIS[g.basis].toLowerCase()}). Ouvre Tirelire pour voir où tu en es et enregistrer tes entrées.` +
    (g.why ? ` Ce qui te motive : ${g.why}` : '') + `\n${url}`;
  return { g, first, start: loc(new Date(first)), end: loc(new Date(first + 15 * 6e4)), rule, url, title, desc };
}
function fold(line) {
  const enc = new TextEncoder();
  let out = '', cur = '', n = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > 74) { out += cur + '\r\n '; cur = ''; n = 1; }
    cur += ch; n += b;
  }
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
  $('#dCal').showModal();
}

/* ================= fichiers : sauvegarde, CSV ================= */
async function saveFile(name, text, type, preferShare = true) {
  const blob = new Blob([text], { type });
  if (preferShare && coarse && navigator.canShare && typeof File === 'function') {
    const file = new File([blob], name, { type });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return true; }
      catch (e) { if (e && e.name === 'AbortError') return false; }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
  return true;
}
async function exportJSON() {
  const data = JSON.stringify(Object.assign({ app: 'tirelire', exportedAt: new Date().toISOString() }, st), null, 1);
  const ok = await saveFile(`tirelire-sauvegarde-${T.today()}.json`, data, 'application/json');
  if (ok) { st.settings.lastBackup = Date.now(); save(); renderSettings(); renderTip(); toast('Sauvegarde exportée.'); }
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
  s.rev = st.rev;
  st = s;
  for (const g of st.goals) g.next = T.nextOcc(g.rem, Date.now());
  commit(false);
  toast('Sauvegarde restaurée.', { kind: 'win-t' });
}
function exportCsv() {
  const dec = (n, d = 2) => n.toFixed(d).replace('.', ',');
  const txt = s => { s = String(s || ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = ['date', 'type', 'panier', 'montant_eur', 'montant_fcfa', 'depenses_fcfa', 'epargne_fcfa', 'taux', 'note'];
  const rows = [...st.moves].sort((a, b) => a.date.localeCompare(b.date) || a.at - b.at).map(m => m.type === 'in'
    ? [m.date, 'entrée', 'les deux', dec(m.eur), m.xaf, m.dep, m.ep, dec(m.rate, 3), txt(m.note)]
    : [m.date, 'sortie', m.basket === 'dep' ? 'dépenses' : 'épargne', m.eur ? dec(-m.eur) : '', -m.xaf, m.basket === 'dep' ? -m.xaf : '', m.basket === 'ep' ? -m.xaf : '', '', txt(m.note)]);
  const csv = '\ufeff' + [head, ...rows].map(r => r.join(';')).join('\r\n') + '\r\n';
  saveFile(`tirelire-${T.today()}.csv`, csv, 'text/csv');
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
  while (box.children.length > 3) box.firstElementChild.remove();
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
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!had || reloading) return;
    reloading = true;
    flush().finally(() => location.reload());
  });
  navigator.serviceWorker.addEventListener('message', e => {
    const d = e.data || {};
    if (d.type === 'route' && VIEWS.includes(d.view)) location.hash = '#' + d.view;
  });
  navigator.serviceWorker.register('sw.js').then(reg => {
    swReg = reg;
    const offer = () => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        toast('Une nouvelle version de Tirelire est prête.', { action: 'Mettre à jour', ms: 20000, onAction: () => reg.waiting && reg.waiting.postMessage('skip') });
      }
    };
    offer();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') offer(); });
    });
    if (notifState() === 'granted') regPeriodic();
  }).catch(() => { /* hors HTTPS ou bloqué */ });
}

/* ================= branchements ================= */
function onClick(e) {
  const b = e.target.closest('[data-move],[data-out],[data-edit-goal],[data-cal],[data-preset],[data-close],[data-new-goal],[data-notif],[data-install],[data-hide-install],[data-backup],[data-tip-later]');
  if (!b) return;
  const d = b.dataset;
  if ('move' in d) { const m = st.moves.find(x => x.id === d.move); if (m) { if (m.type === 'in') openEntry(m.id); else openOut(m.basket, m.id); } }
  else if ('out' in d) openOut(d.out);
  else if ('editGoal' in d) openGoal(d.editGoal);
  else if ('cal' in d) openCal(d.cal);
  else if ('preset' in d) { const p = PRESETS[+d.preset]; if (!p) return; if ($('#dGoal').open) applyPreset(p); else openGoal(null, p); }
  else if ('close' in d) { const dl = b.closest('dialog'); if (dl) dl.close(); }
  else if ('newGoal' in d) openGoal();
  else if ('notif' in d) enableNotif();
  else if ('install' in d) doInstall();
  else if ('hideInstall' in d) { st.settings.hideInstall = true; save(); renderInstallCard(); }
  else if ('backup' in d) exportJSON();
  else if ('tipLater' in d) { st.settings.tipAt = Date.now(); save(); renderTip(); }
}

function wire() {
  $('#gMd').innerHTML = Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}">${i ? i + 1 : '1er'}</option>`).join('') + '<option value="-1">Dernier jour</option>';
  addEventListener('hashchange', route);
  document.addEventListener('click', onClick);
  document.addEventListener('pointerdown', unlockAudio, { passive: true });
  $('#fab').addEventListener('click', () => openEntry());
  $('#newGoal').addEventListener('click', () => openGoal());

  $('#fEntry').addEventListener('submit', saveEntry);
  $('#eAmt').addEventListener('input', () => { updEntry(); $('#eErr').hidden = true; });
  $('#eDel').addEventListener('click', () => delMove(editEntry, '#dEntry'));
  $('#fOut').addEventListener('submit', saveOut);
  $('#fOut').addEventListener('input', () => { updOut(); $('#oErr').hidden = true; });
  $('#fOut').addEventListener('change', updOut);
  $('#oDel').addEventListener('click', () => delMove(editOut, '#dOut'));
  $('#fGoal').addEventListener('submit', saveGoal);
  $('#fGoal').addEventListener('input', () => { updGoal(); $('#gErr').hidden = true; });
  $('#fGoal').addEventListener('change', updGoal);
  $('#gDel').addEventListener('click', delGoal);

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
    if (st.goals.some(g => g.id === id)) { st.snooze[id] = Date.now() + 10 * 6e4; save(); }
    $('#dAlarm').close();
    toast('C’est noté : je te le rappelle dans 10 minutes.');
  });
  $('#aAdd').addEventListener('click', () => { $('#dAlarm').close(); openEntry(); });
  $('#aOk').addEventListener('click', () => $('#dAlarm').close());
  $('#wNext').addEventListener('click', () => { $('#dWin').close(); openGoal(); });

  $('#cheerX').addEventListener('click', () => { st.settings.cheerHidden = T.today(); save(); renderCheer(); });
  $('#hFilter').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    histF = b.dataset.f;
    for (const x of $$('#hFilter button')) x.setAttribute('aria-pressed', String(x === b));
    renderHistory();
  });
  $('#hSearch').addEventListener('input', renderHistory);

  $('#sName').addEventListener('change', () => { st.settings.name = $('#sName').value.trim().slice(0, 30); save(); render(); });
  $('#sRate').addEventListener('change', () => {
    const v = parseAmount($('#sRate').value);
    if (v > 0 && v < 1e6) { st.settings.rate = Math.round(v * 1000) / 1000; save(); render(); toast(T.fr(`Taux enregistré : 1 € = ${T.rateTxt(st.settings.rate)} FCFA pour les prochaines entrées.`)); }
    else { $('#sRate').value = T.rateTxt(st.settings.rate); toast('Taux invalide.'); }
  });
  $('#sRateReset').addEventListener('click', () => { st.settings.rate = T.PARITE; save(); render(); toast('Parité fixe rétablie : 1 € = 655,957 FCFA.'); });
  $('#sPct').addEventListener('change', () => {
    const v = Math.round(+$('#sPct').value);
    if (v >= 0 && v <= 100) { st.settings.pctDep = v; save(); render(); toast(T.fr(`Nouvelle répartition : ${v} % dépenses, ${100 - v} % épargne.`)); }
    else { $('#sPct').value = st.settings.pctDep; toast('Choisis un pourcentage entre 0 et 100.'); }
  });
  $('#sSound').addEventListener('change', () => { st.settings.sound = $('#sSound').checked; save(); });
  $('#nOn').addEventListener('click', enableNotif);
  $('#nTest').addEventListener('click', testAlarm);
  $('#instBtn').addEventListener('click', doInstall);
  $('#bkExp').addEventListener('click', exportJSON);
  $('#bkImp').addEventListener('change', importJSON);
  $('#bkCsv').addEventListener('click', exportCsv);
  $('#wipe').addEventListener('click', async () => {
    const ok = await ask('Tout effacer ?', 'Toutes tes entrées, sorties et objectifs seront supprimés de ce téléphone. Exporte une sauvegarde avant si tu veux les garder.', 'Tout effacer');
    if (!ok) return;
    const name = st.settings.name, rev = st.rev;
    st = T.blank(); st.rev = rev; st.settings.name = name;
    commit(false);
    toast('Données effacées.');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { flush(); return; }
    refresh().then(() => { checkAlarms(); renderCheer(); $('#hello').textContent = greet(); });
    if (swReg) swReg.update().catch(() => {});
  });
  addEventListener('pagehide', () => { flush(); });
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; renderInstallCard(); renderSettings(); });
  addEventListener('appinstalled', () => { installEvt = null; toast('Tirelire est installée sur ton téléphone.', { kind: 'win-t' }); renderInstallCard(); renderSettings(); });
}

async function init() {
  wire();
  await load();
  syncHits(false);
  render();
  route();
  if (!location.hash) history.replaceState(null, '', '#accueil');
  checkAlarms();
  setInterval(checkAlarms, 15000);
  registerSW();
}
init();
}
