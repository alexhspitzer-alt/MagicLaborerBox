import { QueueClient, type Job, type NewJob, type Reply } from './queue-client';
import { element } from './ui';
const SETTINGS = 'magic-laborer.settings.v1', OUTBOX = 'magic-laborer.outbox.v1';
const RETAINED = 'magic-laborer.retained-result.v1';
const CLAIM = 'magic-laborer.claim.v1';
const KEY_COOKIE = 'magic-laborer.worker-key.v1';
const TEMPERATURE = 'magic-laborer.temperature.v1';
type Result = { claimMs?: number; jobId: string; lease: string; status: string; result: string; model: string; finishReason: string; error: string; endpoint: string; worker: string };
type Host = {
  available: () => boolean;
  generate: (job: Job, onText: (text: string) => void, temperatureOverride?: number, choices?: readonly string[]) => Promise<{ finishReason: string | null; model: string; scores?: string }>;
  lock: (locked: boolean) => void;
  connectionChanged?: (destination: string, canAdd: boolean) => void;
};
export function installLaborer(host: Host) {
  let client: QueueClient | undefined, active = false, pauseRequested = false, wake: WakeLockSentinel | undefined;
  let endpoint = '', worker = '', connected = false;
  let previewBusy = false;
  let destination = '';
  let singleTabLock: (() => void) | undefined;
  const status = (text: string) => { element('queue-status').textContent = text; };
  const systemPrompt = element<HTMLTextAreaElement>('queue-system');
  const temperature = element<HTMLInputElement>('queue-temperature');
  const preview = element<HTMLDetailsElement>('queue-preview');
  const previewStatus = element('queue-preview-status');
  const upcoming = element<HTMLFieldSetElement>('queue-upcoming');
  const controls = () => {
    element<HTMLButtonElement>('queue-connect').disabled = active || previewBusy;
    element<HTMLButtonElement>('queue-start').disabled = active || previewBusy || !connected;
    element<HTMLButtonElement>('queue-pause').disabled = !active;
    for (const id of ['queue-url', 'queue-key', 'queue-worker']) element<HTMLInputElement>(id).disabled = active;
    temperature.disabled = active;
    systemPrompt.disabled = element<HTMLButtonElement>('queue-reset').disabled = active;
  };
  const renderPreview = (reply: Reply, focusedJob?: string) => {
    if (!reply.upcoming) return;
    preview.hidden = false;
    const count = reply.ready ?? 0;
    element('queue-ready').textContent = `${count} ${count === 1 ? 'job' : 'jobs'} ready`;
    upcoming.replaceChildren();
    for (const job of reply.upcoming) {
      const item = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = job.status === 'Ready';
      checkbox.disabled = !['Ready', 'Queued'].includes(job.status);
      checkbox.addEventListener('change', () => void updatePreview({ jobId: job.id, ready: checkbox.checked }));
      const description = document.createElement('span');
      description.textContent = [job.id, job.instructions, job.input].filter(Boolean).join(' · ');
      const state = document.createElement('small');
      state.textContent = job.status || 'No status';
      description.append(state);
      item.append(checkbox, description);
      upcoming.append(item);
      if (job.id === focusedJob) checkbox.focus();
    }
  };
  async function updatePreview(change?: { jobId: string; ready: boolean }) {
    if (!client || !connected || previewBusy || preview.hidden) return;
    previewBusy = true;
    upcoming.disabled = true;
    controls();
    previewStatus.textContent = change ? 'Saving to Google Sheets…' : 'Refreshing jobs…';
    let reply: Reply | undefined;
    let message = '';
    try {
      reply = change ? await client.request('setReady', change) : await client.request('ping');
      if (reply.stale) message = 'That job changed in Google Sheets. The list has been refreshed.';
    } catch (error) {
      message = String(error);
      if (change) {
        // A write can succeed even if the bridge loses the reply. Read the current state.
        try { reply = await client.request('ping'); }
        catch { message += ' Reopen the list to refresh before making more changes.'; }
      }
    } finally {
      previewBusy = false;
      upcoming.disabled = Boolean(change && !reply?.upcoming);
      controls();
    }
    if (reply) renderPreview(reply, change?.jobId);
    previewStatus.textContent = message || (reply?.upcoming?.length === 0 ? 'No upcoming jobs.' : '');
  }
  preview.addEventListener('toggle', () => {
    if (preview.open) void updatePreview();
  });
  async function requestWithRetry(bridge: QueueClient, action: string, fields?: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await bridge.request(action, fields);
      } catch (error) {
        if (!isTransient(error) || attempt === 3 || client !== bridge) throw error;
        // Reuse the same row ID if Sheets wrote the row before the reply timed out.
        status('Google Sheets request interrupted. Retrying…');
        await delay(1000 * 2 ** attempt + Math.floor(Math.random() * 500));
      }
    }
  }
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS) || '{}');
    element<HTMLInputElement>('queue-url').value = saved.endpoint || 'https://script.google.com/macros/s/AKfycbx93cQePRgC3-isSxCseAazz0Q2shopdXaEzGQs5uFyvsLaPGxPrtSzHRr0L42uVKOf/exec';
    element<HTMLInputElement>('queue-worker').value = saved.worker || `box_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
    if (localStorage.getItem(OUTBOX)) status('A saved result is waiting. Connect to its queue, then start to retry the upload.');
  } catch { status('Saved queue settings could not be read.'); }
  try {
    const savedKey = document.cookie.split(';').map(part => part.trim()).find(part => part.startsWith(`${KEY_COOKIE}=`));
    if (savedKey) element<HTMLInputElement>('queue-key').value = decodeURIComponent(savedKey.slice(KEY_COOKIE.length + 1));
  } catch { /* A blocked or malformed cookie must not prevent connecting. */ }
  try { temperature.value = localStorage.getItem(TEMPERATURE) ?? ''; }
  catch { /* The override also works without local storage. */ }
  temperature.addEventListener('input', () => {
    if (!temperature.validity.valid) return;
    try { localStorage.setItem(TEMPERATURE, temperature.value); }
    catch { /* Keep the override for this page if saving fails. */ }
  });
  controls();
  element('queue-connect').addEventListener('click', async () => {
    if (active || previewBusy) return;
    destination = ''; host.connectionChanged?.('', false);
    connected = false; client?.close(); client = undefined; controls();
    preview.hidden = true;
    preview.open = false;
    try {
      endpoint = element<HTMLInputElement>('queue-url').value.trim();
      worker = element<HTMLInputElement>('queue-worker').value.trim();
      const token = element<HTMLInputElement>('queue-key').value.trim();
      if (!token || !/^[a-zA-Z0-9_-]{1,100}$/.test(worker)) throw new Error('Enter a worker key and an ID using letters, numbers, underscores or hyphens.');
      client = new QueueClient(endpoint, token, worker); status('Connecting to Google…');
      const info = await requestWithRetry(client, 'ping');
      if (info.recoveryVersion !== 1) throw new Error('Update the Google queue bridge deployment before using this worker: claim recovery is not installed.');
      localStorage.setItem(SETTINGS, JSON.stringify({ endpoint, worker }));
      try {
        const path = new URL('.', document.baseURI).pathname;
        document.cookie = `${KEY_COOKIE}=${encodeURIComponent(token)}; Path=${path}; Max-Age=31536000; SameSite=Strict${location.protocol === 'https:' ? '; Secure' : ''}`;
      } catch { /* Connecting still works when cookie storage is unavailable. */ }
      if (info.spreadsheetUrl && /^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(info.spreadsheetUrl)) {
        const link = element<HTMLAnchorElement>('queue-sheet'); link.href = info.spreadsheetUrl; link.hidden = false;
      }
      connected = true;
      destination = info.spreadsheetUrl || endpoint;
      host.connectionChanged?.(destination, info.addJobsVersion === 1);
      upcoming.disabled = false;
      previewStatus.textContent = '';
      renderPreview(info);
      status(info.upcoming ? 'Connected. Load a text model, then start.' : `Connected. ${info.ready ?? 0} jobs ready. Load a text model, then start.`);
    } catch (error) { client?.close(); client = undefined; status(String(error)); }
    controls();
  });
  const releaseClaim = async (claimId: string) => {
    for (let attempt = 0; ; attempt++) {
      try { return await client!.request('releaseClaim', { claimId }); }
      catch (error) {
        if (!isTransient(error) || attempt === 2) throw error;
        status('Google has not acknowledged release yet. Retrying release…');
        await delay(10000);
        client?.close();
        client = new QueueClient(endpoint, element<HTMLInputElement>('queue-key').value.trim(), worker);
      }
    }
  };
  const upload = async () => {
    const saved = localStorage.getItem(OUTBOX); if (!saved) return;
    const result: Result = JSON.parse(saved);
    if (result.endpoint !== endpoint || result.worker !== worker) throw new Error('Saved result belongs to another queue or worker ID. Restore its connection before starting.');
    let response: Awaited<ReturnType<QueueClient['request']>> | undefined;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        // Reconnect after inference, then reuse the acknowledged bridge for the next claim.
        client?.close();
        client = new QueueClient(endpoint, element<HTMLInputElement>('queue-key').value.trim(), worker);
        const payload = result.claimMs !== undefined
          ? { ...result, error: [result.error, 'Claim ' + result.claimMs + ' ms', 'Upload attempt ' + (attempt + 1)].filter(Boolean).join(' · ') }
          : result;
        response = await client.request('complete', payload);
        break;
      } catch (error) {
        if (!isTransient(error)) throw error;
        if (attempt === 7) break;
        status(`Upload ${attempt + 1} failed (${String(error)}). Saved result retained. Retrying…`);
        await delay(Math.min(30000, 2000 * 2 ** attempt));
      }
    }
    if (!response || response.stale) {
      // Save a separate copy before releasing; late results may not overwrite a new owner.
      localStorage.setItem(`magic-laborer.retained.${result.lease}`, saved);
      localStorage.setItem(RETAINED, saved);
      status('Repeated upload errors. Result backed up; releasing the job for another attempt…');
      const released = await releaseClaim(result.lease);
      if (!released.ok) throw new Error('Release not acknowledged. Saved result and claim retained for retry.');
      localStorage.removeItem(OUTBOX);
      localStorage.removeItem(CLAIM);
      return;
    }
    if (!response.ok) throw new Error('Google did not acknowledge the result.');
    localStorage.removeItem(OUTBOX);
  };
  element('queue-download').addEventListener('click', () => {
    const result = localStorage.getItem(OUTBOX) || localStorage.getItem(RETAINED);
    if (!result) { status('No pending result to download.'); return; }
    const url = URL.createObjectURL(new Blob([result], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'laborer-pending-result.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  element('queue-discard').addEventListener('click', () => {
    if (active || !localStorage.getItem(OUTBOX)) return;
    if (confirm('Remove the saved result? Download it first if you need to keep it.')) { localStorage.removeItem(OUTBOX); status('Pending result removed.'); }
  });
  element('queue-pause').addEventListener('click', () => { pauseRequested = true; status('Pausing after the current job and upload…'); controls(); });
  element('queue-start').addEventListener('click', async () => {
    if (active || previewBusy || !client || !connected) return;
    const startingClient = client;
    if (!temperature.reportValidity()) { status('Enter a job temperature from 0 to 2 or leave it blank.'); return; }
    const temperatureOverride = temperature.value === '' ? undefined : temperature.valueAsNumber;
    if (!host.available()) { status('Load a text model before starting the worker.'); return; }
    let acquire: (() => void) | undefined;
    if (!navigator.locks) { status('This browser needs Web Locks to prevent duplicate workers. Use a current browser.'); return; }
    const lockReady = new Promise<boolean>(resolve => {
      void navigator.locks.request('magic-laborer-worker', { ifAvailable: true }, async lock => {
        if (!lock) { resolve(false); return; }
        resolve(true); await new Promise<void>(release => { acquire = release; });
      });
    });
    if (!await lockReady) { status('Another laborer tab is already running on this device.'); return; }
    if (previewBusy || client !== startingClient || !connected) { acquire?.(); return; }
    if (!host.available()) { acquire?.(); status('Wait for the current operation to finish.'); return; }
    singleTabLock = acquire;
    active = true; pauseRequested = false; host.lock(true); controls();
    try {
      try { wake = await navigator.wakeLock?.request('screen'); } catch { /* Background work is still possible, but not guaranteed. */ }
      await upload();
      while (!pauseRequested) {
        if (!navigator.onLine) { status('Offline. Waiting to reach Google…'); await delay(5000); continue; }
        status('Checking for a job…');
        const previousClaim = localStorage.getItem(CLAIM);
        let claimId = crypto.randomUUID();
        let releasing = false;
        if (previousClaim) {
          const saved = JSON.parse(previousClaim);
          if (saved.endpoint !== endpoint || saved.worker !== worker) throw new Error('Unresolved claim belongs to another queue or worker.');
          claimId = saved.claimId;
          releasing = saved.releasing === true;
        }
        localStorage.setItem(CLAIM, JSON.stringify({ endpoint, worker, claimId, releasing }));
        const claimStart = Date.now();
        let reply: Awaited<ReturnType<QueueClient['request']>> | undefined;
        for (let attempt = 0; !releasing && attempt < 3; attempt++) {
          try { reply = await client.request('claim', { claimId }); break; }
          catch (error) {
            if (!isTransient(error)) throw error;
            status('Queue request interrupted. Retrying the same claim…');
            await delay(10000);
            client.close();
            client = new QueueClient(endpoint, element<HTMLInputElement>('queue-key').value.trim(), worker);
          }
        }
        if (!reply) {
          status('Repeated queue errors. Releasing this claim before retrying…');
          // Keep release intent across reloads and lost acknowledgements.
          localStorage.setItem(CLAIM, JSON.stringify({ endpoint, worker, claimId, releasing: true }));
          const released = await releaseClaim(claimId);
          if (!released.ok) throw new Error('Claim release was not acknowledged.');
          localStorage.removeItem(CLAIM);
          await delay(10000);
          continue;
        }
        const claimMs = Date.now() - claimStart;
        const job = reply.job;
        if (!job) { localStorage.removeItem(CLAIM); status('Queue empty. Checking again in 15 seconds.'); await delay(15000); continue; }
        element('queue-job').textContent = `${job.id}: ${job.instructions}`;
        element('queue-output').textContent = '';
        status(`Working on ${job.id} locally…`);
        let heartbeatBusy = false, lostLease = false;
        const heartbeat = window.setInterval(() => {
          if (heartbeatBusy) return; heartbeatBusy = true;
          void client!.request('heartbeat', { jobId: job.id, lease: job.lease }).then(r => { if (r.stale) lostLease = true; }).catch(() => { status('Connection interrupted. Working locally; result will be saved before upload.'); }).finally(() => { heartbeatBusy = false; });
        }, 60000);
        let output = '', error = '', finishReason = '', model = '', resultStatus = 'Done';
        try {
          const format = job.format.trim();
          const choices = /^choice:/i.test(format) ? format.slice('choice:'.length).split('|').map(choice => choice.trim()) : undefined;
          if (choices && (choices.length < 2 || new Set(choices).size !== choices.length ||
              choices.some(choice => !choice || /[\p{Cc}\p{Cs}]/u.test(choice)))) {
            resultStatus = 'Needs review';
            error = 'Use choice:A|B with two or more distinct, nonempty choices on one line.';
          } else {
            const result = await host.generate(job, text => { output += text; element('queue-output').textContent = output; }, temperatureOverride, choices);
            finishReason = result.finishReason || ''; model = result.model;
            const reachedTokenLimit = finishReason === 'length';
            if (!output.trim() || (finishReason !== 'stop' && !reachedTokenLimit)) {
              resultStatus = 'Needs review';
              if (finishReason === 'grammar_sampling_error') error = 'The model sampler rejected a token during constrained decoding.';
              else if (finishReason === 'amb_error') error = 'AMB failed. See the result JSON for details.';
              else if (finishReason === 'no_evidence') error = 'No supporting passage was found.';
              else if (finishReason === 'evidence_unconfirmed') error = 'The model did not confirm that the passages support a complete answer.';
              else error = 'Empty or interrupted output.';
            }
            if (resultStatus === 'Done' && reachedTokenLimit) error = 'Token cap reached; generated output retained.';
            if (format.toLowerCase() === 'json') {
              try { JSON.parse(output); } catch { resultStatus = 'Needs review'; error = 'Output is not valid JSON.'; }
            }
            if (choices && result.scores && resultStatus === 'Done') error = result.scores;
            if (choices && resultStatus === 'Done' && !choices.includes(output)) {
              resultStatus = 'Needs review';
              error = reachedTokenLimit ? 'Output was truncated before completing an allowed choice.' : 'Output is not one of the allowed choices.';
            }
          }
          if (lostLease) { resultStatus = 'Needs review'; error = 'The job lease was lost during generation.'; }
        } catch (failure) { resultStatus = 'Error'; error = String(failure); pauseRequested = true; }
        finally { clearInterval(heartbeat); }
        const result: Result = { claimMs: job.format === 'research-local-quake' ? claimMs : undefined, jobId: job.id, lease: job.lease, status: resultStatus, result: output, model, finishReason, error, endpoint, worker };
        // Refuse to claim another job unless durable saving and upload both succeed.
        localStorage.setItem(OUTBOX, JSON.stringify(result));
        status(`Uploading ${job.id}…`); await upload();
        localStorage.removeItem(CLAIM);
        status(`${job.id}: ${resultStatus}. ${error}`);
        if (resultStatus === 'Error') break;
      }
    } catch (error) { status(`Worker paused: ${String(error)} Pending results are retained on this device.`); }
    finally {
      active = false; await wake?.release().catch(() => {}); wake = undefined; host.lock(false); singleTabLock?.(); singleTabLock = undefined; controls();
      void updatePreview();
    }
  });

  return async function addJobs(target: string, jobs: NewJob[]) {
    const bridge = client;
    if (!bridge || !connected || destination !== target) throw new Error('Reconnect to the original queue and retry.');
    const reply = await bridge.request('addJobs', { destination: target, jobs });
    if (!reply.ok || reply.acknowledged?.length !== jobs.length || jobs.some((job, i) => job.id !== reply.acknowledged?.[i])) {
      throw new Error('The bridge did not acknowledge this batch. Reconnect and retry.');
    }
    if (bridge === client) renderPreview(reply);
  };
}
const delay = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

const isTransient = (error: unknown) => /timed out|lock timeout|holding the lock|did not connect|disconnected|network|failed to fetch/i.test(String(error));

