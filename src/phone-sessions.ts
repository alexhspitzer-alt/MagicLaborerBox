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
    let seconds = 0, phrases = 0;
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
      line.textContent = count(row.commitments, 'commitment') + ' · ' + count(row.reminders, 'reminder') + ' · ' +
        count(row.ideas, 'idea') + ' · Battery change ' + (-row.battery) + ' pp';
      fragment.append(heading, line);
    }
    rows.append(fragment);
    status.textContent = data.length
      ? count(data.length, 'session') + ' · ' + count(seconds, 'second') + ' · ' + count(phrases, 'phrase') +
        '. Approximate start times and overlapping cue counts. Close the panel to clear.'
      : 'Connected. No sessions yet.';
  } catch {
    if (pending === request) status.textContent =
      'Connection failed. Use this phone, check browser local network access and try a fresh code.';
  } finally {
    clearTimeout(timer);
    if (pending === request) { pending = undefined; read.disabled = false; }
  }
});
