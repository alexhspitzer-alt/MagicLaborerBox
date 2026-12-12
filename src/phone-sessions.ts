export {};
const panel = document.querySelector<HTMLDetailsElement>('#phone-sessions')!;
const pin = document.querySelector<HTMLInputElement>('#phone-pin')!;
const read = document.querySelector<HTMLButtonElement>('#phone-read')!;
const status = document.querySelector<HTMLElement>('#phone-status')!;
const rows = document.querySelector<HTMLElement>('#phone-rows')!;
const focusPanel = () => {
  if (location.hash === '#phone-sessions') {
    panel.open = true;
    panel.scrollIntoView();
  }
};
focusPanel();
window.addEventListener('hashchange', focusPanel);
let pending: AbortController | undefined;
function count(n: number, label: string) { return n + ' ' + label + (n === 1 ? '' : 's'); }
function clearView() {
  pending?.abort();
  pending = undefined;
  read.disabled = false;
  pin.value = '';
  rows.replaceChildren();
  status.textContent = 'Read-only · Nothing goes to Sheets or chat.';
}
document.querySelector('#phone-clear')!.addEventListener('click', clearView);
window.addEventListener('pagehide', clearView);
panel.addEventListener('toggle', () => { if (!panel.open) clearView(); });

document.querySelector('#phone-form')!.addEventListener('submit', async event => {
  event.preventDefault();
  const code = pin.value;
  if (!/^\d{8}$/.test(code) || pending) return;
  clearView();
  const request = pending = new AbortController();
  const timer = setTimeout(() => request.abort(), 30000);
  status.textContent = 'Connecting to this phone…';
  read.disabled = true;
  try {
    const response = await fetch('http://127.0.0.1:38641/v1/sessions', {
      headers: { Authorization: 'Bearer ' + code }, signal: request.signal,
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error'
    });
    if (response.status === 403) {
      status.textContent = 'Code rejected. Check the digits or get a new code.';
      return;
    }
    if (!response.ok) throw new Error();
    const data: unknown = await response.json();
    if (request.signal.aborted || !Array.isArray(data) || data.length > 30) throw new Error();
    const fragment = document.createDocumentFragment();
    let seconds = 0, phrases = 0, received = 0;
    if (!data.length) {
      status.textContent = 'No session available. It may have expired or been deleted.';
      return;
    }
    for (const row of data) {
      if (!['bucket','seconds','phrases','commitments','reminders','ideas','battery']
          .every(key => Number.isSafeInteger(row[key]))) throw new Error();
      seconds += row.seconds;
      phrases += row.phrases;
      const heading = document.createElement('h3');
      heading.textContent = new Date(row.bucket).toLocaleString([], {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
      }) + ' · ' + Math.floor(row.seconds / 60) + 'm ' + row.seconds % 60 + 's · ' + count(row.phrases, 'phrase');
      const line = document.createElement('div');
      line.textContent = 'Battery change ' + (-row.battery) + ' pp' +
        (row.seconds >= 600 ? ' · ' + (-row.battery * 3600 / row.seconds).toFixed(1) + ' pp/h across the phone' : '');
      if (row.commitments || row.reminders || row.ideas) {
        line.textContent += ' · Legacy cues: ' + count(row.commitments, 'commitment') + ' · ' +
          count(row.reminders, 'reminder') + ' · ' + count(row.ideas, 'idea');
      }
      fragment.append(heading, line);
      if (!Array.isArray(row.segments) || !row.segments.length) continue;
      if (data.length !== 1 || row.segments.length > 20000) throw new Error();
      const transcript = document.createElement('section');
      transcript.className = 'phone-transcript';
      transcript.setAttribute('aria-label', 'Transcript with phrase end times');
      const lines: string[] = [];
      for (const part of row.segments) {
        if (!Number.isSafeInteger(part.at) || part.at < 0 || typeof part.text !== 'string') throw new Error();
        const time = [Math.floor(part.at / 60), part.at % 60].map(n => String(n).padStart(2, '0')).join(':');
        const entry = document.createElement('p');
        const marker = document.createElement('span');
        marker.textContent = time;
        entry.append(marker, document.createTextNode(part.text));
        transcript.append(entry);
        lines.push(time + '  ' + part.text);
      }
      received = lines.length;
      const note = document.createElement('p');
      note.className = 'hint';
      note.textContent = 'Raw recognition · Times show when phrases ended. Closing this panel clears the text. A downloaded copy stays on your device.';
      const download = document.createElement('button');
      download.type = 'button';
      download.textContent = 'Download transcript (.txt)';
      download.onclick = () => {
        const url = URL.createObjectURL(new Blob([lines.join('\n')], {type:'text/plain;charset=utf-8'}));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'Capture-' + row.bucket + '.txt';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      };
      fragment.append(note, transcript, download);
    }
    rows.append(fragment);
    status.textContent = received
      ? count(received, 'phrase') + ' received. No text sent to chat, models or Sheets.'
      : 'Diagnostics only · ' + count(data.length, 'session') + ' · ' + count(seconds, 'second') + ' · ' + count(phrases, 'phrase');
  } catch {
    if (pending === request) status.textContent =
      'Connection failed. Use this phone, check browser local network access and try a fresh code.';
  } finally {
    clearTimeout(timer);
    if (pending === request) { pending = undefined; read.disabled = false; }
  }
});
