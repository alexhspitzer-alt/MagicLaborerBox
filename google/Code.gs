const HEADERS = ['Job ID', 'Status', 'Instructions', 'Input', 'Output format', 'Max output tokens', 'Result', 'Worker', 'Lease until', 'Lease token', 'Attempts', 'Model', 'Finish reason', 'Updated', 'Error', 'Review'];
const LEASE_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 3;
function leaseMs_(value) {
  if (value == null || String(value).trim() === '') return LEASE_MS;
  const ms = Number(value) * 60 * 60 * 1000;
  if (typeof value === 'boolean' || !Number.isFinite(ms) || ms < 1 || !Number.isFinite(new Date(Date.now() + ms).getTime())) return 0;
  return ms;
}

function doGet(e) {
  const origin = PropertiesService.getScriptProperties().getProperty('ALLOWED_ORIGIN');
  if (!origin || e.parameter.origin !== origin || !/^[a-f0-9-]{36}$/.test(e.parameter.channel || '')) {
    return HtmlService.createHtmlOutput('Open this bridge through Magic Laborer Box.');
  }
  const page = HtmlService.createTemplateFromFile('Bridge');
  page.config = JSON.stringify({ origin: origin, channel: e.parameter.channel });
  return page.evaluate().setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
function validateHeaders_(sheet) {
  const actual = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  if (actual.some((v, i) => v !== HEADERS[i])) throw new Error('Jobs headers changed. Restore the documented column order.');
}
function safeText_(value) {
  const text = String(value == null ? '' : value);
  if (text.length > 45000) throw new Error('Result exceeds the 45,000 character cell limit. Split the job.');
  return /^[=+@-]/.test(text) ? "'" + text : text;
}
function queueRequest(request) {
  const props = PropertiesService.getScriptProperties();
  const expected = props.getProperty('WORKER_TOKEN');
  if (!expected || !request || request.token !== expected) throw new Error('Invalid worker key.');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(request.worker || '')) throw new Error('Invalid worker ID.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = SpreadsheetApp.openById(props.getProperty('SPREADSHEET_ID'));
    const sheet = ss.getSheetByName('Jobs');
    validateHeaders_(sheet);
    const leaseIndex = sheet.getRange(1, 19).getValues()[0][0] === 'Lease hours' ? 18 : -1;
    const count = sheet.getLastRow() - 1;
    // Never bulk-read results, scores, or research logs.
    const preview = ['ping', 'setReady', 'addJobs'].includes(request.action);
    const rows = count > 0 ? sheet.getRange(2, 1, count, preview ? 4 : 2).getValues() : [];
    if (count > 0 && ['claim', 'releaseClaim'].includes(request.action)) {
      const leases = sheet.getRange(2, 8, count, 4).getValues();
      rows.forEach((row, i) => {
        [row[7], row[8], row[9], row[10]] = leases[i];
      });
    }
    function readJob(index) {
      return sheet.getRange(index + 2, 1, 1, leaseIndex < 0 ? 11 : 19).getValues()[0];
    }
    const ids = rows.filter(r => r[0]).map(r => String(r[0]));
    if (new Set(ids).size !== ids.length) throw new Error('Duplicate Job IDs. Give every row a unique ID.');
    const now = Date.now();
    if (request.action === 'ping') return { ok: true, recoveryVersion: 1, addJobsVersion: 1, spreadsheetUrl: ss.getUrl(), ...queuePreview_(rows) };
    if (request.action === 'addJobs') {
      if (request.destination !== ss.getUrl()) throw new Error('Queue destination changed. Reconnect before sending drafts.');
      return addJobs_(sheet, rows, request.jobs);
    }
    if (request.action === 'setReady') {
      if (typeof request.jobId !== 'string' || !request.jobId || typeof request.ready !== 'boolean') {
        throw new Error('A job ID and its new ready state are required.');
      }
      const index = rows.findIndex(row => row[0] && String(row[0]) === request.jobId);
      const row = rows[index];
      if (!row || !['Ready', 'Queued'].includes(row[1])) return { stale: true, ...queuePreview_(rows) };
      const status = request.ready ? 'Ready' : 'Queued';
      if (row[1] !== status) {
        sheet.getRange(index + 2, 2).setValue(status);
        SpreadsheetApp.flush();
        row[1] = status;
      }
      return { ok: true, ...queuePreview_(rows) };
    }
    // Persist cancellation before releasing: a delayed claim must never resurrect it.
    const claimKey = request.claimId ? 'claim-cancelled:' + request.worker + ':' + request.claimId : '';
    if (request.claimId && !/^[a-f0-9-]{36}$/.test(request.claimId)) throw new Error('Invalid claim ID.');
    if (request.action === 'releaseClaim') {
      if (!claimKey) throw new Error('Claim ID required.');
      props.setProperty(claimKey, String(now));
      const i = rows.findIndex(r => r[7] === request.worker && r[9] === request.claimId && r[1] === 'Working');
      if (i >= 0) {
        sheet.getRange(i + 2, 2).setValue('Ready');
        sheet.getRange(i + 2, 8, 1, 4).setValues([['', '', '', Math.max(0, (Number(rows[i][10]) || 1) - 1)]]);
        SpreadsheetApp.flush();
      }
      return { ok: true, completed: rows.some(r => r[7] === request.worker && r[9] === request.claimId && ['Done', 'Needs review', 'Error'].indexOf(r[1]) >= 0) };
    }
    if (request.action === 'claim') {
      if (claimKey && props.getProperty(claimKey)) return { job: null };
      // A retry of the same request returns its original claim, not another job.
      const previous = request.claimId ? rows.findIndex(r => r[7] === request.worker && r[9] === request.claimId) : -1;
      const existing = previous >= 0 ? readJob(previous) : null;
      if (existing) return { job: existing[1] === 'Working' ? { id: String(existing[0]), instructions: String(existing[2]), input: String(existing[3]), format: String(existing[4] || 'text'), maxTokens: Number(existing[5]) || 512, lease: existing[9], leaseUntil: existing[8] } : null };

      for (let i = 0; i < rows.length; i++) {
        let row = rows[i];
        if (!row[0]) continue;
        const expired = row[1] === 'Working' && Date.parse(String(row[8])) <= now;
        if (row[1] !== 'Ready' && !expired) continue;
        row = readJob(i);
        const attempts = Number(row[10]) || 0;
        if (attempts >= MAX_ATTEMPTS || !String(row[2]).trim()) {
          sheet.getRange(i + 2, 2).setValue('Needs review');
          sheet.getRange(i + 2, 15).setValue(attempts >= MAX_ATTEMPTS ? 'Attempt limit reached.' : 'Instructions missing.');
          continue;
        }
        const duration = leaseMs_(row[leaseIndex]);
        if (!duration) {
          sheet.getRange(i + 2, 2).setValue('Needs review');
          sheet.getRange(i + 2, 15).setValue('Invalid Lease hours: enter a positive number or leave blank for 24 hours.');
          continue;
        }
        const lease = request.claimId || Utilities.getUuid();
        const until = new Date(now + duration).toISOString();
        sheet.getRange(i + 2, 2).setValue('Working');
        sheet.getRange(i + 2, 8, 1, 4).setValues([[request.worker, until, lease, attempts + 1]]);
        sheet.getRange(i + 2, 14).setValue(new Date(now).toISOString());
        SpreadsheetApp.flush();
        return { job: { id: String(row[0]), instructions: String(row[2]), input: String(row[3]), format: String(row[4] || 'text'), maxTokens: Number(row[5]) || 512, lease: lease, leaseUntil: until } };
      }
      return { job: null };
    }
    const index = rows.findIndex(r => String(r[0]) === request.jobId);
    if (index < 0) return { stale: true };
    const row = readJob(index), n = index + 2;
    // Keep the lease token after completion so an upload retry is idempotent.
    if (row[7] !== request.worker || row[9] !== request.lease) return { stale: true };
    if (request.action === 'complete' && ['Done', 'Needs review', 'Error'].indexOf(row[1]) >= 0) return { ok: true };
    if (row[1] !== 'Working') return { stale: true };
    if (request.action === 'heartbeat') {
      const duration = leaseMs_(row[leaseIndex]);
      if (!duration) throw new Error('Invalid Lease hours: enter a positive number or leave blank.');
      sheet.getRange(n, 9).setValue(new Date(now + duration).toISOString());
    } else if (request.action === 'complete') {
      const status = ['Done', 'Needs review', 'Error'].indexOf(request.status) >= 0 ? request.status : 'Needs review';
      sheet.getRange(n, 7).setValue(safeText_(request.result));
      sheet.getRange(n, 12, 1, 5).setValues([[safeText_(request.model), safeText_(request.finishReason), new Date(now).toISOString(), safeText_(request.error), '']]);
      sheet.getRange(n, 2).setValue(status);
    } else throw new Error('Unknown action.');
    SpreadsheetApp.flush();
    return { ok: true };
  } finally { lock.releaseLock(); }
}

function queuePreview_(rows) {
  return {
    ready: rows.filter(row => row[1] === 'Ready').length,
    upcoming: rows.filter(row => row[0] && !['done', 'needs review', 'accepted', 'cancelled', 'canceled'].includes(String(row[1]).trim().toLowerCase()))
      .slice(0, 15)
      .map(row => ({
        id: String(row[0]),
        status: String(row[1]),
        instructions: String(row[2]).trim().slice(0, 200),
        input: String(row[3] ?? '').trim().slice(0, 200),
      })),
  };
}

// The caller holds the queue lock. A draft keeps its ID across timeouts and worker claims.
function addJobs_(sheet, rows, jobs) {
  if (!Array.isArray(jobs) || !jobs.length || jobs.length > 100) throw new Error('Send 1–100 jobs per request.');
  const existing = new Set(rows.map(row => String(row[0])));
  const seen = new Set(), additions = [];
  for (const job of jobs) {
    if (!job || !/^task-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.id) || seen.has(job.id)) throw new Error('Invalid or repeated draft ID.');
    seen.add(job.id);
    if (!['Ready', 'Queued'].includes(job.status) || typeof job.instructions !== 'string' || !job.instructions.trim() ||
        typeof job.input !== 'string' || typeof job.format !== 'string') throw new Error('Invalid task fields.');
    if (job.maxTokens !== '' && (!Number.isInteger(job.maxTokens) || job.maxTokens < 1 || job.maxTokens > 2048)) throw new Error('Invalid token limit.');
    if (job.format.startsWith('choice:')) {
      const choices = job.format.slice(7).split('|').map(value => value.trim());
      if (choices.length < 2 || choices.some(value => !value || /[\u0000-\u001f\u007f-\u009f]/.test(value)) ||
          new Set(choices).size !== choices.length) throw new Error('Invalid fixed choices.');
    } else if (!['text', 'json', 'research', 'research-constrained'].includes(job.format)) throw new Error('Unknown job format.');
    if (job.format.startsWith('research') && !job.input.trim()) throw new Error('Research question required.');
    const cells = [job.id, job.status, safeText_(job.instructions), safeText_(job.input), safeText_(job.format), job.maxTokens];
    if (!existing.has(job.id)) additions.push(cells);
  }
  if (additions.length) {
    const first = sheet.getLastRow() + 1;
    const capacity = sheet.getMaxRows();
    if (first + additions.length - 1 > capacity) sheet.insertRowsAfter(capacity, first + additions.length - 1 - capacity);
    sheet.getRange(first, 3, additions.length, 3).setNumberFormat('@');
    sheet.getRange(first, 1, additions.length, 6).setValues(additions);
    SpreadsheetApp.flush();
  }
  return { ok: true, acknowledged: jobs.map(job => job.id), ...queuePreview_(rows.concat(additions)) };
}
