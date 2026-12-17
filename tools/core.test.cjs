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
// 2) Dollar et rouble au taux du jour (1 € = 1,0711 $ = 89,1485 ₽)
s.local.fx = { day: '2026-12-17', usd: 1.0711, rub: 89.1485, src: 'test', at: 1 };
const xu = T.xrOf(s, 'USD'), xrub = T.xrOf(s, 'RUB');
console.log('1 $ =', xu.toFixed(4), 'FCFA | 1 ₽ =', xrub.toFixed(4), 'FCFA');
assert.equal(T.conv(1500, xu), Math.round(150000 * (655.957 / 1.0711) / 100));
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
