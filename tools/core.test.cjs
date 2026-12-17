globalThis.self = globalThis;
require('../src/core.js');
const T = self.TL, assert = require('node:assert/strict');
const N = s => s.replace(/[\u202f\u00a0]/g, ' ');
// 1) Ancienne sauvegarde (v1, euros) → v2
const v1 = { settings: { rate: 655.957, pctDep: 20, name: 'K', lastBackup: 5 }, moves: [
  { id: 'a', type: 'in', date: '2026-12-01', eur: 1500, rate: 655.957, pct: 20, note: 'Salaire', at: 1 },
  { id: 'b', type: 'out', basket: 'dep', date: '2026-12-05', xaf: 50000, eur: 0, at: 2 }],
  goals: [{ id: 'g', name: 'Fonds', target: 1000000, basis: 'ep', rem: { freq: 'weekly', wd: 1, time: '09:00' }, createdAt: 1 }] };
let s = T.normalize(v1);
assert.equal(s.moves[0].cur, 'EUR'); assert.equal(s.moves[0].xaf, 983936); assert.equal(s.moves[0].ep, 787149);
assert.equal(s.moves[1].cur, 'XAF'); assert.equal(s.moves[1].xaf, 50000);
assert.equal(s.local.lastBackup, 5); assert.equal(s.settings.entryCur, 'USD'); assert.equal(s.goals[0].share, 100);
// 2) Taux de l'API de change, base dollar (réponse réelle d'ExchangeRate-API du 17 déc.) : aucun taux fixe
assert.equal('rate' in s.settings, false);
const s0 = T.normalize({});
assert.equal(T.xrOf(s0, 'USD'), null); assert.equal(T.xrOf(s0, 'EUR'), null); assert.equal(T.xrOf(s0, 'RUB'), null); assert.equal(T.xrOf(s0, 'XAF'), 1);
s.local.fx = T.fxBase({ USD: 1, XAF: 613.494951, EUR: 0.935267, RUB: 83.30844 }, '2026-12-17', 'ExchangeRate-API');
const xu = T.xrOf(s, 'USD'), xe = T.xrOf(s, 'EUR'), xrub = T.xrOf(s, 'RUB');
console.log('1 $ =', xu.toFixed(4), 'FCFA | 1 € =', xe.toFixed(4), 'FCFA | 1 ₽ =', xrub.toFixed(4), 'FCFA');
assert.equal(xu, 613.494951); assert.ok(Math.abs(xe - 613.494951 / 0.935267) < 1e-9); assert.ok(Math.abs(xrub - 613.494951 / 83.30844) < 1e-9);
assert.equal(T.conv(1500, xu), Math.round(150000 * 613.494951 / 100));
assert.equal(T.conv(100, xe), 65596);
// currency-api (clés en minuscules), valeurs absurdes rejetées, anciens caches abandonnés
assert.ok(Math.abs(T.fxBase({ xaf: 614.30719015, eur: 0.93650527, rub: 83.80297686 }, '2026-12-17', 'currency-api').xaf.RUB - 7.3304) < 1e-3);
assert.equal(T.fxBase({ XAF: 0, EUR: 1 }), null); assert.equal(T.fxBase({ XAF: 613, EUR: 1e-6 }), null); assert.equal(T.fxClean({ xaf: { USD: 'x', EUR: 655 } }), null);
assert.equal(T.normalize({ local: { fx: { day: '2026-12-17', usd: 1.0711, rub: 89.1485, src: 'BCE', at: 1 } } }).local.fx, null);
assert.equal(T.normalize({ local: { fx: { ...s.local.fx, at: 7 } } }).local.fx.xaf.USD, 613.494951);
assert.equal(T.fxClean({ day: '2026-12-17', src: 'ExchangeRate-API', xaf: { USD: 613.49, EUR: 655.957, RUB: 7.36 }, usd: 1.069 }).xaf.EUR, 655.957);
console.log('1 500 $ →', N(T.fcfa(T.conv(1500, xu))), '|', N(T.money(1500, 'USD')), N(T.money(2500, 'RUB')));
// 3) Envoi au pays : 200 $ + 5 $ de frais, 118 000 FCFA reçus, pris sur l'épargne
s = T.normalize({ ...s, moves: [...s.moves, { id: 't', type: 'tx', basket: 'ep', date: '2026-12-10', cur: 'USD', amt: 200, fee: 5, xr: xu, recv: 118000, svc: 'Wave', at: 3 }] });
const tx = s.moves.find(m => m.type === 'tx'), t = T.totals(s);
console.log('envoi : valeur', tx.xaf, 'coût', tx.cost, '| épargne', t.balEp, '| frais', t.txFees);
assert.equal(t.balEp, 787149 - tx.cost);
// 4) Part de l'épargne par objectif
s.goals[0].share = 60;
assert.equal(Math.round(T.goalValue(s, s.goals[0])), Math.round((787149 - tx.cost) * 0.6));
const gi = T.goalInfo(s, s.goals[0], new Date(2026, 11, 17).getTime());
console.log('objectif 60 % :', Math.round(gi.pct), '% | encore ≈', Math.round(gi.curNeeded), '$ | projection', gi.eta ? new Date(gi.eta).toISOString().slice(0, 10) : '—');
// 5) Série : entrées sur 3 semaines consécutives
const st3 = T.normalize({ moves: ['2026-12-01', '2026-12-08', '2026-12-15'].map((d, i) => ({ id: 'w' + i, type: 'in', cur: 'XAF', amt: 1000, xr: 1, date: d, at: i })) });
console.log('série', JSON.stringify(T.streak(st3, new Date(2026, 11, 17).getTime())));
assert.equal(T.streak(st3, new Date(2026, 11, 17).getTime()).cur, 3);
// 6) Fusion : suppression sur un appareil, modification sur l'autre
const A = T.normalize({ moves: [{ id: 'x', type: 'in', cur: 'XAF', amt: 100, xr: 1, date: '2026-12-01', at: 1, up: 1 }, { id: 'y', type: 'in', cur: 'XAF', amt: 5, xr: 1, date: '2026-12-02', at: 2, up: 2 }] });
const B = T.normalize({ moves: [{ id: 'x', type: 'in', cur: 'XAF', amt: 200, xr: 1, date: '2026-12-01', at: 1, up: 5 }], deleted: { y: Date.now() } });
const M = T.merge(A, B);
assert.equal(M.moves.length, 1); assert.equal(M.moves[0].amt, 200);
// 7) Alarmes pour le serveur : pas de montant dans le texte
s.settings.recurring = [{ id: 'r', name: 'Salaire', cur: 'USD', amt: 2000, day: 28, time: '09:00', last: '' }];
const items = T.pushItems(s, new Date(2026, 11, 17, 12).getTime(), 30);
console.log('alarmes serveur (30 j) :', items.length, '|', items[0].title, '—', items[0].body);
assert.ok(items.every(i => !/\d{3}/.test(i.body)));
console.log('badges :', T.earned(s).join(', '));
console.log('OK');
