import { element } from './ui';
import type { NewJob } from './queue-client';

type Draft = NewJob & { selected: boolean; target?: string };
type Host = {
  connection(): { destination: string; canAddJobs: boolean };
  canSuggest(): boolean;
  addJobs(target: string, jobs: NewJob[]): Promise<void>;
  suggest(run: (generate: (instructions: string, input: string) => Promise<string>) => Promise<void>): Promise<void>;
};

// One transaction reads and updates the latest draft list, including edits from other tabs.
function openDraftStore() {
  const db = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('magic-laborer.task-drafts.v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return async (edit?: (rows: Draft[]) => Draft[]) => {
    const database = await db;
    return new Promise<Draft[]>((resolve, reject) => {
      const tx = database.transaction('workspace', edit ? 'readwrite' : 'readonly');
      const store = tx.objectStore('workspace'), request = store.get('drafts');
      let rows: Draft[], failure: unknown;
      request.onsuccess = () => {
        try {
          rows = request.result ?? [];
          if (edit) { rows = edit(rows); store.put(rows, 'drafts'); }
        } catch (error) { failure = error; tx.abort(); }
      };
      tx.oncomplete = () => resolve(rows);
      tx.onabort = () => reject(failure || tx.error || new Error('Draft storage is unavailable.'));
    });
  };
}

export function installTaskBuilder(host: Host) {
  const input = (name: string) => element<HTMLInputElement>('task-' + name);
  const area = (name: string) => element<HTMLTextAreaElement>('task-' + name);
  const button = (name: string) => element<HTMLButtonElement>('task-' + name);
  const kind = element<HTMLSelectElement>('task-type'), status = element<HTMLSelectElement>('task-status');
  const question = area('input'), instruction = area('instructions'), choices = area('choices');
  const lines = input('lines'), runs = input('runs'), temp = input('temp'), tokens = input('tokens');
  const all = input('select-all'), form = element<HTMLFormElement>('task-form');
  const fields = element<HTMLFieldSetElement>('task-fields');
  const feedback = element('task-feedback');
  const notice = (value: unknown) => { feedback.textContent = value instanceof Error ? value.message : String(value); };
  const readWrite = openDraftStore();
  const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('magic-laborer.task-drafts.v1');
  let drafts: Draft[] = [], editing = '', busy = false, generating = false, stop = false;
  const research = () => kind.value.startsWith('research');
  const controls = () => {
    const { destination, canAddJobs } = host.connection();
    const available = drafts.filter(d => !d.target);
    const selected = available.filter(d => d.selected);
    const pending = drafts.filter(d => d.target && d.target === destination);
    const blocked = drafts.filter(d => d.target && d.target !== destination);
    const count = pending.length || selected.length;
    fields.disabled = busy;
    all.disabled = busy || !available.length;
    all.checked = available.length > 0 && selected.length === available.length;
    all.indeterminate = selected.length > 0 && selected.length < available.length;
    element('task-select-label').hidden = !drafts.length;
    button('remove').disabled = busy || !selected.length;
    button('send').disabled = busy || !!editing || !canAddJobs || !count;
    button('send').textContent = pending.length ? `Retry sending ${count}` : count ? `Send ${count} to sheet` : 'Send to sheet';
    button('suggest').disabled = busy || !!editing || !host.canSuggest();
    button('stop').hidden = !generating;
    input('variation-count').disabled = busy;
    element('task-model-hint').textContent = generating ? 'Generating on this device…' : host.canSuggest()
      ? 'Suggestions start unchecked. Edit or select the ones you want.' : 'Load an idle text model for suggestions.';
    element('task-destination').textContent = blocked.length ? `${blocked.length} pending from another connection. Reconnect to that sheet to retry.`
      : !destination ? 'Connect to Google to send drafts.' : !canAddJobs ? 'Update this Apps Script bridge to enable adding tasks.'
      : pending.length ? 'Retry uses the same job IDs, including any already received by Sheets.' : 'Selected drafts will be appended to the connected Jobs sheet.';
    element('task-draft-count').textContent = drafts.length ? `Local drafts (${drafts.length})` : 'Local drafts';
  };
  button('samples').addEventListener('click', () => {
    const samples = [
      'How popular is tap dancing?',
      'What was Germany’s population in 2023?',
      'What is the origin of the “Shave and a Haircut, Two Bits” jingle?',
    ];
    lines.checked = true;
    question.value = [...new Set([...question.value.split(/\r?\n/).filter(Boolean), ...samples])].join('\n');
    question.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const syncFields = () => {
    element('amb-options').hidden = kind.value !== 'research-amb';
    button('samples').hidden = !!editing;
    element('task-instructions-label').hidden = research();
    element('task-tokens-label').hidden = research();
    element('task-choices-label').hidden = kind.value !== 'choice';
    element('task-input-label').textContent = research() ? (lines.checked ? 'Research questions · one per line' : 'Research question')
      : (lines.checked ? 'Inputs · one per line' : 'Input (optional)');
    question.placeholder = research() ? 'How long does Mars take to orbit the Sun?' : 'Text or data for the worker';
    instruction.placeholder = kind.value === 'json' ? 'Describe the task and the JSON structure to return.' : 'What should the worker do for each input?';
    button('stage').textContent = editing ? 'Save draft' : 'Add to drafts';
    button('cancel').hidden = !editing;
    lines.disabled = runs.disabled = !!editing;
  };
  const formKey = 'magic-laborer.task-form.v1';
  const savedFields = [kind, status, question, instruction, choices, runs, temp, tokens];
  function remember() {
    try { sessionStorage.setItem(formKey, JSON.stringify({ values: savedFields.map(f => f.value), lines: lines.checked, editing })); }
    catch { /* Staged drafts have their own durable store. */ }
  }
  try {
    const data = JSON.parse(sessionStorage.getItem(formKey) || 'null');
    if (data?.values?.length === savedFields.length) {
      savedFields.forEach((field, i) => { field.value = data.values[i]; });
      lines.checked = data.lines === true; editing = data.editing || '';
    }
  } catch { /* Use the default form. */ }
  form.noValidate = true;
  form.addEventListener('input', () => { syncFields(); remember(); });
  function doneEditing() { editing = ''; syncFields(); remember(); }
  function edit(d: Draft) {
    editing = d.id;
    kind.value = d.format.startsWith('choice:') ? 'choice' : d.format;
    if (kind.value === 'choice') choices.value = d.format.slice(7).split('|').join('\n');
    const tag = d.instructions.match(/^\[temperature=([\d.]+)\]\s*/);
    if (d.format === 'research' && d.instructions.slice(tag?.[0].length ?? 0).startsWith('[amb]')) kind.value = 'research-amb';
    temp.value = tag?.[1] ?? ''; instruction.value = d.instructions.slice(tag?.[0].length ?? 0);
    question.value = d.input; status.value = d.status; tokens.value = String(d.maxTokens);
    runs.value = '1'; lines.checked = false; syncFields(); remember(); controls();
    (research() ? question : instruction).focus();
  }
  button('cancel').onclick = () => { doneEditing(); controls(); notice('Edit canceled.'); };
  const render = () => {
    const list = element('task-drafts');
    const fragment = document.createDocumentFragment();
    for (const d of drafts) {
      const row = document.createElement('li'), label = document.createElement('label');
      const box = document.createElement('input'); box.type = 'checkbox'; box.checked = d.selected; box.disabled = !!d.target;
      box.onchange = () => void action(async () => { await update(rows => rows.map(r => r.id === d.id && !r.target ? { ...r, selected: box.checked } : r)); });
      const description = document.createElement('span'), meta = document.createElement('small');
      description.textContent = d.input || d.instructions;
      const researchLimit = d.instructions.includes('[amb]') ? 0 : d.format === 'research-constrained' ? 360 : d.format === 'research' ? 180 : 0;
      const clipped = researchLimit && new TextEncoder().encode(d.input).length > researchLimit;
      meta.textContent = [clipped && `Research uses the first ${researchLimit} UTF-8 bytes. Edit to shorten.`, d.target ? 'Awaiting confirmation' : d.status, d.format, d.maxTokens && `${d.maxTokens} tokens`, d.input && d.instructions].filter(Boolean).join(' · ');
      description.append(meta); label.append(box, description);
      const change = document.createElement('button'); change.type = 'button'; change.className = 'secondary'; change.textContent = 'Edit';
      if (d.target) {
        change.textContent = 'Forget locally';
        change.onclick = () => {
          if (confirm('Remove this pending copy from this browser? Google may already have received the job.')) {
            void action(() => update(rows => rows.filter(r => r.id !== d.id)));
          }
        };
      } else { change.onclick = () => edit(d); }
      row.append(label, change); fragment.append(row);
    }
    list.replaceChildren(fragment); controls();
  };
  async function update(mutate?: (rows: Draft[]) => Draft[]) {
    drafts = await readWrite(mutate);
    if (editing && !drafts.some(d => d.id === editing && !d.target)) doneEditing();
    render();
    if (mutate) channel?.postMessage('changed');
  }
  channel?.addEventListener('message', () => { void update().catch(notice); });
  async function action(run: () => Promise<void>) {
    if (busy) return;
    busy = true; (element('task-drafts') as HTMLElement).inert = true; controls();
    try { await run(); } catch (error) { notice(error); }
    finally { busy = false; element('task-drafts').inert = false; controls(); }
  }
  function build(): NewJob[] {
    const isResearch = research();
    if (!['research-amb', 'research-constrained', 'research', 'text', 'choice', 'json'].includes(kind.value)) throw new Error('Choose a task type.');
    const repeat = runs.valueAsNumber;
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > 300 ||
        temp.validity.badInput || (temp.value && (!Number.isFinite(temp.valueAsNumber) || temp.valueAsNumber < 0 || temp.valueAsNumber > 2)) ||
        (!isResearch && (tokens.validity.badInput || (tokens.value && (!Number.isInteger(tokens.valueAsNumber) || tokens.valueAsNumber < 1 || tokens.valueAsNumber > 2048))))) {
      throw new Error('Check batch settings. Runs must be 1–300, temperature 0–2, and max output tokens 1–2048.');
    }
    let format = kind.value;
    if (format === 'choice') {
      const values = choices.value.split('\n').map(v => v.trim()).filter(Boolean);
      if (values.length < 2 || values.some(v => /[|\p{Cc}\p{Cs}]/u.test(v)) || new Set(values).size !== values.length) throw new Error('Enter at least two distinct choices, one per line, without | characters.');
      format = 'choice:' + values.join('|');
    }
    const amb = format === 'research-amb';
    if (amb) format = 'research';
    const base = amb ? '[amb] Research question' : isResearch ? 'Research question' : instruction.value.trim();
    if (!base) throw new Error('Enter instructions for the worker.');
    const inputs = lines.checked ? question.value.split('\n').map(v => v.trim()).filter(Boolean) : [question.value.trim()];
    if (!inputs.length || (isResearch && inputs.some(v => !v))) throw new Error(isResearch ? 'Enter a research question.' : 'Enter one input per line.');
    if (inputs.length * runs.valueAsNumber > 300) throw new Error('Add up to 300 drafts at a time. Reduce the input list or run count.');
    const instructions = (temp.value ? `[temperature=${temp.valueAsNumber.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })}] ` : '') + base;
    if ([instructions, format, ...inputs].some(v => v.length > 45000)) throw new Error('One field exceeds the 45,000-character sheet limit.');
    return inputs.flatMap(value => Array.from({ length: runs.valueAsNumber }, () => ({
      id: 'task-' + crypto.randomUUID(), status: status.value as NewJob['status'], instructions, input: value, format,
      maxTokens: isResearch || !tokens.value ? '' as const : tokens.valueAsNumber,
    })));
  }
  form.onsubmit = event => {
    event.preventDefault();
    void action(async () => {
      const jobs = build();
      if (editing) {
        const id = editing;
        await update(rows => {
          if (!rows.some(d => d.id === id && !d.target)) throw new Error('This draft has already been sent or removed.');
          return rows.map(d => d.id === id ? { ...d, ...jobs[0], id } : d);
        });
        doneEditing(); notice('Draft updated.');
      } else {
        await update(rows => rows.concat(jobs.map(j => ({ ...j, selected: true }))));
        notice(`Added ${jobs.length} to local drafts.`);
      }
    });
  };
  all.onchange = () => { const selected = all.checked; void action(() => update(rows => rows.map(d => d.target ? d : { ...d, selected }))); };
  button('remove').onclick = () => void action(() => update(rows => rows.filter(d => d.target || !d.selected)));
  button('send').onclick = () => void action(async () => {
    const { destination, canAddJobs } = host.connection();
    if (!destination || !canAddJobs) throw new Error('Connect to an updated queue bridge first.');
    // Freeze the payload and destination on disk before any network request.
    const retry = drafts.some(d => d.target === destination);
    const intended = new Set(drafts.filter(d => retry ? d.target === destination : d.selected && !d.target).map(d => d.id));
    await update(rows => rows.map(d => intended.has(d.id) && d.selected && !d.target ? { ...d, target: destination } : d));
    const pending = drafts.filter(d => d.target === destination && intended.has(d.id));
    let sent = 0;
    for (let i = 0; i < pending.length; i += 100) {
      const chunk = pending.slice(i, i + 100);
      notice(`Sending jobs ${i + 1}–${i + chunk.length} of ${pending.length}…`);
      await host.addJobs(destination, chunk.map(({ selected, target, ...job }) => job));
      const ids = new Set(chunk.map(d => d.id));
      await update(rows => rows.filter(d => !ids.has(d.id)));
      sent += chunk.length;
    }
    notice(`${sent} ${sent === 1 ? 'job' : 'jobs'} confirmed in Google Sheets.`);
  });
  button('stop').onclick = () => { stop = true; notice('Finishing the current suggestion…'); };
  button('suggest').onclick = () => void action(async () => {
    const count = input('variation-count');
    if (!Number.isInteger(count.valueAsNumber) || count.valueAsNumber < 1 || count.valueAsNumber > 30) throw new Error('Choose 1–30 suggestions.');
    const jobs = build(), seed = jobs[0];
    if (jobs.length !== runs.valueAsNumber) throw new Error('Use a single example as the seed for variations.');
    if (count.valueAsNumber * jobs.length > 300) throw new Error('Reduce the suggestion count or runs per task to stay within 300 drafts.');
    const base = research() || seed.input ? seed.input : instruction.value.trim();
    const target = research() ? 'research question' : seed.input ? 'task input' : 'worker instruction';
    const prior = [base], seen = new Set([base.toLowerCase()]);
    let made = 0;
    stop = false; generating = true; controls();
    try {
      await host.suggest(async generate => {
        for (let i = 0; i < count.valueAsNumber && !stop; i++) {
          notice(`Drafting suggestion ${i + 1} of ${count.valueAsNumber}…`);
          const context = [target === 'task input' && 'Task: ' + instruction.value.trim(), 'Example: ' + base,
            prior.length > 1 && 'Already suggested: ' + prior.slice(1).slice(-3).join(' | ')].filter(Boolean).join('\n');
          const answer = (await generate(`Write one new, different ${target} similar in scope and form to the example. Return only the new ${target} on one line. Do not answer it.`, context)).replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim();
          if (!answer || answer.includes('\n') || seen.has(answer.toLowerCase())) continue;
          prior.push(answer); seen.add(answer.toLowerCase());
          const variants = jobs.map(j => ({ ...j, id: 'task-' + crypto.randomUUID(), selected: false,
            ...(target === 'worker instruction' ? { instructions: j.instructions.slice(0, j.instructions.length - base.length) + answer } : { input: answer }) }));
          await update(rows => rows.concat(variants)); made += variants.length;
        }
      });
      notice(made ? `${made} suggested drafts added unchecked. Select the ones you want to send.` : 'No distinct, complete suggestions returned. Try another example.');
    } finally { generating = false; }
  });
  syncFields(); controls(); void update().catch(notice);
  return controls;
}
