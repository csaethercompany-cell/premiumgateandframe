'use strict';
/* Job sites (PGF's own work): stock sent to a job, leftovers brought back into the very batches it came
 * from, the job's cost (materials + expenses naming it), and the profit and loss and Number check. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

let clock = Date.parse('2026-12-14T06:00:00Z');
const now = () => new Date(clock += 1000).toISOString();
async function fresh() {
  const db = await openDb(null);
  const s = createService(db, { now });
  s.setup({ company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const jane = s.userById(s.addUser(owner, { name: 'Jane', role: 'accountant', pin: '2222' }));
  const cashier = s.userById(s.addUser(owner, { name: 'Fridah', role: 'cashier', pin: '5555' }));
  const [kam, kar] = s.listBranches().map(b => b.id);
  s.upsertProduct(owner, { code: 'TUB', name: 'Square tube 25mm', unit: 'pc', price: 900 });
  s.upsertProduct(owner, { code: 'ROD', name: 'Welding rod', unit: 'kg', price: 400 });
  // Two deliveries of tube at different prices: oldest first out, newest first back.
  s.receiveGoods(owner, { branchId: kam, supplier: 'A', lines: [{ code: 'TUB', qty: 10, unitCost: 500 }, { code: 'ROD', qty: 20, unitCost: 250.5 }] });
  s.receiveGoods(owner, { branchId: kam, supplier: 'B', lines: [{ code: 'TUB', qty: 10, unitCost: 600 }] });
  return { db, s, owner, jane, cashier, kam, kar };
}

test('stock sent to a job leaves the shelf at its buying price; leftovers go back into the same batches', async () => {
  const { s, jane, cashier, kam } = await fresh();
  assert.throws(() => s.openJob(cashier, { name: 'Mwihoko gate', branchId: kam }), /Only owner or admin or accountant/);
  const job = s.openJob(jane, { name: 'Mwihoko gate', branchId: kam });
  assert.match(job.number, /^JOB-000001$/);
  assert.throws(() => s.openJob(jane, { name: 'mwihoko GATE', branchId: kam }), /already called/);
  // 14 tubes: 10 at 500 + 4 at 600; 3.5 kg of rod at 250.50 a kg.
  const sent = s.sendToJob(jane, { jobId: job.id, lines: [{ code: 'TUB', qty: 14 }, { code: 'ROD', qty: 3.5 }] });
  assert.equal(sent.costCents, 10 * 50000 + 4 * 60000 + Math.round(25050 * 3.5));
  assert.equal(s.onHand('TUB', kam), 6);
  assert.throws(() => s.sendToJob(jane, { jobId: job.id, lines: [{ code: 'TUB', qty: 7 }] }), /Not enough Square tube 25mm/);
  // 5 come back: newest first, so 4 at 600 then 1 at 500.
  const back = s.bringBackFromJob(jane, { jobId: job.id, lines: [{ code: 'TUB', qty: 5 }] });
  assert.equal(back.costCents, 4 * 60000 + 50000);
  assert.equal(s.onHand('TUB', kam), 11);
  assert.deepEqual(s.openBatches('TUB', kam).map(b => [b.unit_cost_cents, b.remaining]), [[50000, 1], [60000, 10]]);
  assert.throws(() => s.bringBackFromJob(jane, { jobId: job.id, lines: [{ code: 'TUB', qty: 10 }] }), /Only 9 pc of Square tube 25mm went to this job/);
  assert.throws(() => s.bringBackFromJob(jane, { jobId: job.id, lines: [{ code: 'TUB', qty: 1 }, { code: 'TUB', qty: 1 }] }), /on the list twice/);
  const d = s.getJob(jane, job.id);
  const tub = d.materials.find(m => m.code === 'TUB');
  assert.deepEqual([tub.sent, tub.back, tub.used, tub.costCents], [14, 5, 9, 9 * 50000]);
  assert.equal(d.materialsCents, 9 * 50000 + Math.round(25050 * 3.5));
  assert.ok(s.checkNumbers().ok, s.checkNumbers().problems.join('\n'));
});

test('the job cost adds expenses that name it; profit and loss takes job materials off net profit', async () => {
  const { s, owner, jane, cashier, kam } = await fresh();
  const job = s.openJob(owner, { name: 'Mwihoko gate', branchId: kam });
  s.sendToJob(owner, { jobId: job.id, lines: [{ code: 'TUB', qty: 4 }] });
  s.addExpense(jane, { amount: 1500, category: 'Labour', branchId: kam, method: 'mpesa', ref: 'UKJOB00001', jobId: job.id });
  const asked = s.askExpense(cashier, { amount: 300, category: 'Transport', branchId: kam, jobId: job.id });
  let d = s.getJob(jane, job.id);
  assert.deepEqual([d.materialsCents, d.expensesCents, d.totalCents], [200000, 150000, 350000], 'asked but unpaid costs nothing yet');
  s.payExpense(jane, { id: asked, method: 'cash' });
  d = s.getJob(jane, job.id);
  assert.equal(d.totalCents, 380000);
  assert.equal(s.listExpenses(jane).find(e => e.ref === 'UKJOB00001').site, 'Mwihoko gate');
  const pl = s.profitAndLoss({});
  assert.equal(pl.jobMaterialsCents, 200000);
  assert.equal(pl.netProfitCents, pl.grossProfitCents - pl.expensesCents - pl.stockLostCents + pl.stockFoundCents - 200000);
  assert.equal(s.profitAndLoss({ branchId: s.listBranches()[1].id }).jobMaterialsCents, 0, 'only the branch the stock came from');
  // Closing: nothing more moves, expenses can no longer name it, the history stays.
  s.closeJob(jane, { jobId: job.id });
  assert.throws(() => s.sendToJob(jane, { jobId: job.id, lines: [{ code: 'TUB', qty: 1 }] }), /closed/);
  assert.throws(() => s.bringBackFromJob(jane, { jobId: job.id, lines: [{ code: 'TUB', qty: 1 }] }), /closed/);
  assert.throws(() => s.addExpense(jane, { amount: 100, category: 'Labour', branchId: kam, method: 'cash', jobId: job.id }), /closed/);
  assert.equal(s.listJobs(jane)[0].status, 'closed');
  assert.equal(s.listJobs(jane)[0].totalCents, 380000);
});

test('job records can never be edited or deleted', async () => {
  const { db, s, owner, kam } = await fresh();
  const job = s.openJob(owner, { name: 'Site', branchId: kam });
  s.sendToJob(owner, { jobId: job.id, lines: [{ code: 'ROD', qty: 1 }] });
  assert.throws(() => db.run('UPDATE job_lines SET qty=0.5'), /never be changed/);
  assert.throws(() => db.run('DELETE FROM job_lines'), /never be deleted/);
  assert.throws(() => db.run('DELETE FROM job_moves'), /never be deleted/);
  assert.throws(() => db.run('DELETE FROM jobs'), /only closed/);
  assert.throws(() => db.run("UPDATE movements SET qty=-0.5 WHERE kind='job_out'"), /Refused/);
});
