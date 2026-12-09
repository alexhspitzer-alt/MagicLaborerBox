import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const headers = ['Job ID', 'Status', 'Instructions', 'Input', 'Output format', 'Max output tokens', 'Result', 'Worker', 'Lease until', 'Lease token', 'Attempts', 'Model', 'Finish reason', 'Updated', 'Error', 'Review'];
function queue() {
  const data = [headers.slice(), ['job-1', 'Ready', 'Extract animals', 'A dog.', 'json', 128, '', '', '', '', 0, '', '', '', '', '']];
  const sheet = { getLastRow: () => data.length, getMaxRows: () => 1000, getRange(row, col, height = 1, width = 1) {
    return { getValues: () => data.slice(row - 1, row - 1 + height).map(r => r.slice(col - 1, col - 1 + width)),
      setNumberFormat() {},
      setValue(value) { data[row - 1][col - 1] = value; },
      setValues(values) { values.forEach((r, y) => r.forEach((v, x) => { (data[row - 1 + y] ??= [])[col - 1 + x] = v; })); } };
  } };
  const properties = { WORKER_TOKEN: 'secret', SPREADSHEET_ID: 'queue' };
  const context = vm.createContext({ Date, Set, PropertiesService: { getScriptProperties: () => ({ getProperty: key => properties[key], setProperty: (key, value) => { properties[key] = value; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, Utilities: { getUuid: () => crypto.randomUUID() },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet, getUrl: () => 'https://docs.google.com/spreadsheets/d/queue/edit' }), flush() {} } });
  vm.runInContext(readFileSync(new URL('../google/Code.gs', import.meta.url), 'utf8'), context);
  return { data, request: (action, fields = {}) => context.queueRequest({ action, token: 'secret', worker: 'box_1', ...fields }) };
}
test('key authentication, unique claims, completion and idempotent retry', () => {
  const q = queue();
  assert.throws(() => q.request('claim', { token: 'wrong' }), /Invalid worker key/);
  const { job } = q.request('claim'); assert.equal(job.id, 'job-1'); assert.equal(q.data[1][1], 'Working');
  assert.equal(q.request('claim', { worker: 'box_2' }).job, null);
  const completion = { jobId: job.id, lease: job.lease, status: 'Done', result: '["dog"]', model: 'small', finishReason: 'stop', error: '' };
  assert.equal(q.request('complete', completion).ok, true); assert.equal(q.data[1][6], '["dog"]');
  assert.equal(q.request('complete', { ...completion, result: 'overwrite' }).ok, true); assert.equal(q.data[1][6], '["dog"]');
  assert.equal(q.request('complete', { ...completion, worker: 'box_2' }).stale, true);
});
test('expired jobs can be reclaimed; late workers cannot overwrite', () => {
  const q = queue(); const old = q.request('claim').job; q.data[1][8] = new Date(0).toISOString();
  const next = q.request('claim', { worker: 'box_2' }).job; assert.notEqual(old.lease, next.lease);
  assert.equal(q.request('complete', { jobId: old.id, lease: old.lease, result: 'late', status: 'Done' }).stale, true);
  assert.equal(q.request('heartbeat', { worker: 'box_2', jobId: next.id, lease: next.lease }).ok, true);
});
test('attempt limits, duplicate IDs and formula-like output are handled', () => {
  const q = queue(); q.data[1][10] = 3; assert.equal(q.request('claim').job, null); assert.equal(q.data[1][1], 'Needs review');
  q.data[1][10] = 0; q.data[1][1] = 'Ready'; const job = q.request('claim').job;
  q.request('complete', { jobId: job.id, lease: job.lease, result: '=IMPORTXML("example")', status: 'Done' });
  assert.equal(q.data[1][6], '\'=IMPORTXML("example")');
  q.data.push(q.data[1].slice()); assert.throws(() => q.request('claim'), /Duplicate Job IDs/);
});

test('preview follows sheet order and ready jobs beyond it are still claimable', () => {
  const q = queue();
  q.data.push(['done', 'Done'], ['review', 'Needs review'], ['accepted', 'Accepted'], ['cancelled', 'Cancelled'], ['canceled', 'Canceled'], ['', '']);
  for (let i = 2; i <= 15; i++) q.data.push([`job-${i}`, 'Queued', 'Planned job', 'Question']);
  q.data.push(['job-16', 'Ready', 'Beyond the preview']);

  const view = q.request('ping');
  assert.equal(view.ready, 2);
  assert.deepEqual(Array.from(view.upcoming, job => job.id), Array.from({ length: 15 }, (_, i) => `job-${i + 1}`));
  assert.equal(view.upcoming[1].input, 'Question');
  assert.equal(q.request('setReady', { jobId: 'job-1', ready: false }).ready, 1);
  assert.equal(q.request('setReady', { jobId: 'job-1', ready: false }).upcoming[0].status, 'Queued');
  assert.equal(q.request('setReady', { jobId: 'job-2', ready: true }).ready, 2);
  assert.equal(q.request('claim').job.id, 'job-2');
  assert.equal(q.request('claim', { worker: 'box_2' }).job.id, 'job-16');
});

test('readiness edits require authentication and respect a job claimed since preview', () => {
  const q = queue();
  assert.throws(() => q.request('setReady', { token: 'wrong', jobId: 'job-1', ready: false }), /Invalid worker key/);
  assert.throws(() => q.request('setReady', { jobId: 'job-1', ready: 'false' }), /new ready state/);
  const { job } = q.request('claim');
  const skipped = q.request('setReady', { worker: 'box_2', jobId: job.id, ready: false });
  assert.equal(skipped.stale, true);
  assert.equal(skipped.upcoming[0].status, 'Working');
  assert.equal(q.request('complete', { jobId: job.id, lease: job.lease, status: 'Done', result: 'Saved' }).ok, true);
  assert.equal(q.request('setReady', { jobId: job.id, ready: true }).stale, true);
  assert.equal(q.data[1][6], 'Saved');
});

test('Google bridge accepts its observed sandbox hostname and rejects other domains', () => {
  const source = readFileSync(new URL('../src/queue-client.ts', import.meta.url), 'utf8');
  const literal = source.match(/const googleOrigin = (\/.*\/[a-z]*)\.test/)[1];
  const origin = vm.runInNewContext(literal);
  assert.equal(origin.test('https://n-nsfbb5bok43jmyrgrw4caht5s7dfciocf6kt6zq-0lu-script.googleusercontent.com'), true);
  assert.equal(origin.test('https://script.googleusercontent.com'), true);
  assert.equal(origin.test('https://script.googleusercontent.com.example.org'), false);
  assert.equal(origin.test('https://example.googleusercontent.com'), false);
});

test('claims and heartbeats grant a full 24-hour lease', () => {
  const q = queue(), day = 24 * 60 * 60 * 1000;
  const before = Date.now(); const job = q.request('claim').job;
  assert.ok(Date.parse(job.leaseUntil) >= before + day);
  assert.ok(Date.parse(job.leaseUntil) <= Date.now() + day);
  q.data[1][8] = new Date(Date.now() + 1000).toISOString();
  const renewedAt = Date.now();
  q.request('heartbeat', { jobId: job.id, lease: job.lease });
  assert.ok(Date.parse(q.data[1][8]) >= renewedAt + day);
  assert.ok(Date.parse(q.data[1][8]) <= Date.now() + day);
  q.data[1][8] = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  assert.equal(q.request('claim', { worker: 'box_2' }).job, null);
});

test('per-job lease overrides apply to claims and heartbeats', () => {
  const q = queue(); q.data[0][18] = 'Lease hours'; q.data[1][18] = 0.25;
  const start = Date.now(), job = q.request('claim').job;
  assert.ok(Math.abs(Date.parse(job.leaseUntil) - start - 15 * 60 * 1000) < 1000);
  q.data[1][18] = 2;
  q.request('heartbeat', { jobId: job.id, lease: job.lease });
  assert.ok(Math.abs(Date.parse(q.data[1][8]) - Date.now() - 2 * 60 * 60 * 1000) < 1000);
});
test('blank leases default; invalid overrides are flagged; legacy extras ignored', () => {
  for (const bad of [0, -1, 'no', Infinity, true]) {
    const q = queue(); q.data[0][18] = 'Lease hours'; q.data[1][18] = bad;
    assert.equal(q.request('claim').job, null); assert.equal(q.data[1][1], 'Needs review');
  }
  const blank = queue(); blank.data[0][18] = 'Lease hours'; blank.data[1][18] = ' ';
  assert.ok(Date.parse(blank.request('claim').job.leaseUntil) > Date.now() + 23 * 60 * 60 * 1000);
  const legacy = queue(); legacy.data[0][18] = 'Unrelated'; legacy.data[1][18] = 'unrelated';
  assert.ok(legacy.request('claim').job);
});

const claimId = 'a1234567-1234-1234-1234-123456789012';
test('lost claim response retries return the same job and count once', () => {
  const q = queue(); q.data.push(['job-2', 'Ready', 'Next job']);
  const a = q.request('claim', { claimId }).job;
  const b = q.request('claim', { claimId }).job;
  assert.equal(a.lease, claimId); assert.equal(b.id, a.id);
  assert.equal(q.data[1][10], 1); assert.equal(q.data[2][1], 'Ready');
  assert.equal(q.request('ping').recoveryVersion, 1);
});
test('release restores readiness without shortening leases, and is idempotent', () => {
  const q = queue(), job = q.request('claim', { claimId }).job;
  assert.ok(Date.parse(job.leaseUntil) > Date.now() + 23 * 3600000);
  q.request('releaseClaim', { claimId }); q.request('releaseClaim', { claimId });
  assert.equal(q.data[1][1], 'Ready'); assert.equal(q.data[1][10], 0);
  assert.deepEqual(q.data[1].slice(7, 10), ['', '', '']);
  assert.equal(q.request('claim', { claimId }).job, null);
  assert.equal(q.request('complete', { jobId: job.id, lease: job.lease, result: 'late', status: 'Done' }).stale, true);
});
test('release arriving before delayed claim prevents resurrection', () => {
  const q = queue(); q.request('releaseClaim', { claimId });
  assert.equal(q.request('claim', { claimId }).job, null);
  assert.equal(q.data[1][1], 'Ready');
  assert.ok(q.request('claim', { claimId: crypto.randomUUID() }).job);
});
test('release cannot disturb completed work or another owner', () => {
  const q = queue(), job = q.request('claim', { claimId }).job;
  q.request('releaseClaim', { claimId, worker: 'other' });
  assert.equal(q.data[1][1], 'Working');
  q.request('complete', { jobId: job.id, lease: job.lease, status: 'Done', result: 'saved' });
  assert.equal(q.request('releaseClaim', { claimId }).completed, true);
  assert.equal(q.data[1][1], 'Done'); assert.equal(q.data[1][6], 'saved');
  const q2 = queue(), old = q2.request('claim', { claimId }).job;
  q2.data[1][8] = new Date(0).toISOString();
  const next = q2.request('claim', { worker: 'other' }).job;
  q2.request('releaseClaim', { claimId });
  assert.equal(q2.data[1][9], next.lease); assert.equal(q2.data[1][1], 'Working');
});

test('composer appends validated drafts once, even when a worker claimed one before the retry', () => {
  const q = queue();
  const info = q.request('ping');
  assert.equal(info.addJobsVersion, 1);
  const job = { id: 'task-' + crypto.randomUUID(), instructions: 'Research question', input: 'How long is a Martian year?', status: 'Ready', format: 'research-constrained', maxTokens: '' };
  const held = { ...job, id: 'task-' + crypto.randomUUID(), format: 'choice:YES|NO', instructions: 'Classify it', input: '=1+1', maxTokens: 32, status: 'Queued' };
  const write = { jobs: [job, held], destination: info.spreadsheetUrl };
  assert.throws(() => q.request('addJobs', { ...write, destination: 'wrong' }), /destination/);
  assert.throws(() => q.request('addJobs', { ...write, token: 'wrong' }), /key/);
  assert.throws(() => q.request('addJobs', { ...write, jobs: [job, job] }), /repeated/);
  assert.throws(() => q.request('addJobs', { ...write, jobs: [job, { ...held, format: 'choice:YES|YES' }] }), /choices/);
  assert.equal(q.data.length, 2);
  const first = q.request('addJobs', write);
  assert.deepEqual(Array.from(first.acknowledged), [job.id, held.id]);
  assert.equal(first.ready, 2);
  assert.equal(q.data[3][3], "'=1+1");
  q.request('claim');
  assert.equal(q.request('claim').job.id, job.id);
  const retry = q.request('addJobs', write);
  assert.equal(retry.ready, 0); assert.equal(q.data.length, 4);
  assert.equal(q.data[2][1], 'Working'); assert.equal(q.data[3][1], 'Queued');
  assert.equal(q.request('claim').job, null);
});
