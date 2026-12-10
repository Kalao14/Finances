globalThis.self = globalThis;
require('../src/core.js');
const T = self.TL, assert = require('node:assert/strict');
// conversion & répartition
let c = T.convert(1500, 655.957, 20);
assert.deepEqual(c, { xaf: 983936, dep: 196787, ep: 787149 });
assert.equal(T.convert(1, 655.957, 20).xaf, 656);
assert.equal(T.convert(1000, 655.957, 20).xaf, 655957);
assert.equal(T.convert(0.01, 655.957, 20).xaf, 7);
c = T.convert(1234.56, 655.957, 20); assert.equal(c.dep + c.ep, c.xaf);
// formats
console.log(JSON.stringify(T.fcfa(983936)), JSON.stringify(T.eur(1500)), T.eur0(724.2));
// normalisation
const s = T.normalize({ settings: { pctDep: 20 }, moves: [
  { type: 'in', date: '2026-12-01', eur: 1500, note: '<b>Salaire</b>' },
  { type: 'out', basket: 'dep', date: '2026-12-05', xaf: 50000 },
  { type: 'in', date: 'bad', eur: 10 }, { type: 'in', date: '2026-12-02', eur: -4 }
], goals: [{ name: 'Fonds', target: 1000000, basis: 'ep', deadline: '2027-03-31', rem: { freq: 'weekly', wd: 1, time: '09:00' } }] });
assert.equal(s.moves.length, 2);
const t = T.totals(s);
assert.equal(t.balDep, 196787 - 50000); assert.equal(t.balEp, 787149);
const gi = T.goalInfo(s, s.goals[0], new Date(2026, 11, 10, 12).getTime());
console.log('goal', Math.round(gi.pct * 10) / 10, gi.remaining, Math.round(gi.eurNeeded), gi.daysLeft, Math.round(gi.paceW), gi.status);
// prochaines alarmes
const from = new Date(2026, 11, 10, 1, 40).getTime(); // jeudi 10 déc 2026 01:40
const f = ms => new Date(ms).toString().slice(0, 21);
console.log('weekly lun 09:00 ->', f(T.nextOcc({ freq: 'weekly', wd: 1, time: '09:00' }, from)));
console.log('weekly jeu 09:00 ->', f(T.nextOcc({ freq: 'weekly', wd: 4, time: '09:00' }, from)));
console.log('weekly jeu 01:00 ->', f(T.nextOcc({ freq: 'weekly', wd: 4, time: '01:00' }, from)));
console.log('daily 08:30 ->', f(T.nextOcc({ freq: 'daily', time: '08:30' }, from)));
console.log('monthly 31->-1 ->', f(T.nextOcc({ freq: 'monthly', md: -1, time: '20:00' }, from)));
console.log('monthly 5 ->', f(T.nextOcc({ freq: 'monthly', md: 5, time: '20:00' }, from)));
console.log('once past ->', T.nextOcc({ freq: 'once', date: '2026-12-01', time: '09:00' }, from));
console.log('reminder:', T.reminderText(s, s.goals[0], gi).body);
console.log('daily:', T.dailyMsg(s, new Date(2026, 11, 10)), '|', T.dailyMsg(s, new Date(2026, 11, 11)));
console.log('entry:', T.entryMsg(s, s.moves[0]));
console.log('palier:', T.milestoneMsg(s, s.goals[0], 100));
console.log('OK');
