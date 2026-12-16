import './phone-sessions';
import { searchSources, sourceGroups } from './research-sources';
import { research, constrainedResearch } from './research';
import { installTaskBuilder } from './task-builder';
import { installLaborer } from './laborer';
import type { Job } from './queue-client';
import './style.css';
import { detectDevice } from './device';
import { Inference } from './inference';
import { ImageInference } from './image-inference';
import { ejectImageModel, imageCacheInfo } from './image-cache';
import { readImages, saveImage, clearImages, type SavedImage } from './image-history';
import { ejectTextModel, cacheApp, modelCacheInfo, readChat, saveChat, clearChat, storageInfo, type Message } from './persistence';
import { UI, element } from './ui';
import { modelBase, textModel } from './text-model';
import { MODELS, MODEL_ID, CONTEXT_SIZE, MAX_OUTPUT_TOKENS, getModel, type Mode } from './model';

const ui = new UI();
const defaultPrompt = 'You are a helpful assistant. Answer clearly and honestly.';
function setupPrompt(scope: 'chat' | 'queue', key: string) {
  const field = element<HTMLTextAreaElement>(scope + '-system');
  field.value = defaultPrompt;
  try { field.value = localStorage.getItem(key) ?? defaultPrompt; } catch { /* Optional storage */ }
  const save = () => {
    try { localStorage.setItem(key, field.value); } catch { /* Session only */ }
  };
  field.addEventListener('input', save);
  element(scope + '-reset').onclick = () => { field.value = defaultPrompt; save(); };
  return field;
}
const chatSystem = setupPrompt('chat', 'magic-laborer.chat-system.v1');
setupPrompt('queue', 'magic-laborer.system-prompt.v1');
const chatTemperature = element<HTMLInputElement>('chat-temperature');
const chatTemperatureKey = 'magic-laborer.chat-temperature.v1';
try { chatTemperature.value = localStorage.getItem(chatTemperatureKey) ?? ''; }
catch { /* The setting still works for this page. */ }
chatTemperature.addEventListener('input', () => {
  if (!chatTemperature.validity.valid) return;
  try { localStorage.setItem(chatTemperatureKey, chatTemperature.value); }
  catch { /* The setting still works for this page. */ }
});

const cachedModels = element<HTMLDetailsElement>('cached-models');
const sortBy = element<HTMLSelectElement>('catalog-sort');
const direction = element<HTMLButtonElement>('catalog-direction');
const rows = element('catalog-rows');
let reverse = false;
const catalog = MODELS.map(model => {
  const type = model.specialty ?? (model.mode === 'image' ? 'Image' :
    model.id.includes('Coder') ? 'Coding' : model.id.startsWith('Qwen3-') ? 'Reasoning' :
    model.id.includes('Chat') ? 'Chat' : 'Instruct');
  const params = model.backend === 'sd-turbo' ? '' : model.mode === 'image'
    ? model.name.split(' ').pop()! : model.size.split(' ')[0];
  const parameters = params ? parseFloat(params) * (params.endsWith('B') ? 1000 : 1) : Infinity;
  const download = model.cacheMiB;
  const size = download >= 1024 ? (download / 1024).toFixed(2) + ' GiB' : download + ' MiB';
  // WebLLM estimates are for its published configuration, before our context overrides.
  // For staged SD Turbo only the largest network (unet/model.onnx, 1.73 GB) loads at once.
  const gpu = model.mode === 'text' ? textModel(model.id).vram_required_MB
    : model.stagedLoading ? 1730 : download * 1048576 / 1e6;
  const memory = gpu == null ? 'GPU estimate unavailable' : model.mode === 'text'
    ? '~' + Math.round(gpu).toLocaleString('en-US') + ' MB GPU'
    : '~' + (gpu / 1000).toFixed(2) + ' GB ' + (model.stagedLoading ? 'largest stage' : 'weights') + ' + overhead';
  const button = document.createElement('button');
  button.type = 'button';
  const name = document.createElement('strong'), info = document.createElement('span'), badge = document.createElement('span');
  name.textContent = model.name;
  info.textContent = [type, params, '~' + size + ' download', memory, model.requiresF16 ? 'FP16 required' : ''].filter(Boolean).join(' · ');
  badge.textContent = 'Checking…';
  button.append(name, info, badge);
  button.onclick = () => {
    if (busy || laborerLocked) return;
    if (selected !== model.id) select(model.mode, model.id);
    cachedModels.open = false;
    element('model-select').focus();
    element('model-select').scrollIntoView({ block: 'center' });
  };
  const row = document.createElement('div');
  const eject = document.createElement('button');
  eject.type = 'button';
  eject.className = 'eject';
  eject.hidden = true;
  eject.textContent = '⏏ Eject';
  eject.setAttribute('aria-label', 'Eject ' + model.name);
  eject.onclick = () => void ejectModel(model);
  row.append(button, eject);
  return { model, type, parameters, download, gpu: gpu ?? Infinity, memory, button, badge, row, eject, ready: false };
});
function orderCatalog() {
  const sorted = [...catalog].sort((a, b) => {
    const diff = sortBy.value === 'type' ? a.type.localeCompare(b.type)
      : sortBy.value === 'low' ? Number(!!b.model.lowMemory) - Number(!!a.model.lowMemory) || a.gpu - b.gpu
      : sortBy.value === 'gpu' ? a.gpu - b.gpu
      : sortBy.value === 'parameters' ? a.parameters - b.parameters
      : sortBy.value === 'download' ? a.download - b.download : Number(b.ready) - Number(a.ready);
    return (diff || a.parameters - b.parameters || a.model.name.localeCompare(b.model.name)) * (reverse ? -1 : 1);
  });
  rows.replaceChildren(...sorted.map(item => item.row));
}
sortBy.onchange = () => { orderCatalog(); rows.scrollTop = 0; };
direction.onclick = () => {
  reverse = !reverse;
  direction.textContent = reverse ? '↓ Descending' : '↑ Ascending';
  orderCatalog(); rows.scrollTop = 0;
};
orderCatalog();
let cacheScan = 0;
async function refreshCachedModels() {
  if (!cachedModels.open) return;
  const scan = ++cacheScan;
  const status = element('cached-models-status');
  status.textContent = 'Checking this browser’s cache…';
  status.hidden = false;
  element("cached-models-inventory").hidden = false;
  const checks = await Promise.allSettled(MODELS.map(model =>
    model.mode === 'text' ? modelCacheInfo(model.id) : imageCacheInfo(model.id)
  ));
  if (scan !== cacheScan || !cachedModels.open) return;
  const sizes = new Map<string, number>();
  catalog.forEach((item, index) => {
    const check = checks[index];
    item.ready = check.status === 'fulfilled' && check.value.complete;
    item.button.classList.toggle('cached', item.ready);
    item.eject.hidden = !item.ready;
    if (check.status === 'fulfilled' && item.ready) {
      const key = item.model.mode === 'text' ? modelBase(item.model.id) : item.model.repo!;
      sizes.set(key, Math.max(sizes.get(key) ?? 0, item.download));
    }
    item.badge.textContent = item.ready ? 'Cached' :
      check.status === 'rejected' || !('caches' in globalThis) ? 'Cache unknown' : 'Download needed';
  });
  const total = [...sizes.values()].reduce((a, b) => a + b, 0);
  const size = total >= 1024 ? (total / 1024).toFixed(2) + ' GiB' : total + ' MiB';
  status.textContent = !('caches' in globalThis) ? 'Cache unavailable' :
    catalog.filter(item => item.ready).length + ' of ' + catalog.length + ' cached · Model storage ~' + size +
    (checks.some(check => check.status === 'rejected') ? ' (partial scan)' : '');
  orderCatalog();
}
cachedModels.addEventListener('toggle', () => { void refreshCachedModels(); });
window.addEventListener('focus', () => { void refreshCachedModels(); });

let laborerLocked = false;
let supported = false, loaded = false, busy = false, appCached = false, modelCached = false;
let mode: Mode = 'text', selected = MODEL_ID, selectionVersion = 0, stopped = false;
let messages: Message[] = [], images: SavedImage[] = [];
const remembered: Record<Mode, string> = { text: MODEL_ID, image: 'sd-turbo' };
try {
  const saved = JSON.parse(localStorage.getItem('magic-laborer.selection.v1') || 'null');
  if (saved) {
    for (const candidate of ['text', 'image'] as const) {
      if (MODELS.some(model => model.mode === candidate && model.id === saved[candidate])) remembered[candidate] = saved[candidate];
    }
    if (saved.mode === 'image') mode = 'image';
  }
  selected = remembered[mode]; messages = readChat();
} catch (error) { ui.error(error); }
let updateBuilder: (() => void) | undefined;
const inference = new Inference(error => { loaded = false; ui.error(error); controls(); });
const imageInference = new ImageInference();
function controls(generating = false) {
  catalog.forEach(({ button, model, eject }) => {
    eject.disabled = busy || laborerLocked;
    button.disabled = busy || laborerLocked;
    button.setAttribute('aria-pressed', String(model.id === selected));
  });
  updateBuilder?.();
  ui.controls(loaded, busy || laborerLocked, supported, generating);
  chatTemperature.disabled = mode !== 'text' || busy || laborerLocked;
  chatSystem.disabled = element<HTMLButtonElement>('chat-reset').disabled = chatTemperature.disabled;
  element('chat-system-setting').hidden = mode !== 'text';
  element('chat-temperature-setting').hidden = mode !== 'text';
}
async function ejectModel(model: typeof MODELS[number]) {
  if (busy || laborerLocked) return;
  const note = model.backend === 'sd-turbo'
    ? 'Shared files stay until both SD Turbo options are ejected, so this may free little space.'
    : 'You’ll need to download it again to use it. Chats and settings will stay.';
  if (!window.confirm('Are you sure you want to eject ' + model.name + ' from this browser?\n\n' + note)) return;
  busy = true;
  controls();
  ui.clearError();
  try {
    if (selected === model.id) {
      selectionVersion++;
      inference.unload();
      imageInference.unload();
      loaded = modelCached = false;
      element('load').textContent = 'Load model';
      element('size').textContent = model.size;
      offlineReadiness();
    }
    if (model.mode === 'text') await ejectTextModel(model.id);
    else await ejectImageModel(model.id);
    ui.status(model.name + ' ejected.');
  } catch (error) {
    ui.error(error);
    ui.status('Could not finish ejecting ' + model.name + '.');
  } finally {
    await Promise.all([refreshCachedModels(), refreshStorage()]);
    busy = false;
    controls();
  }
}
function offlineReadiness() {
  element('offline-status').textContent = appCached && modelCached
    ? 'Offline ready. You can disconnect, generate, and reload this page with the selected model from this browser.'
    : 'Load the selected model while online. Each model downloads separately; wait for both app and model caches before disconnecting.';
}
async function refreshStorage(requestPersistence = false) {
  const id = selected, version = selectionVersion;
  try {
    const info = await storageInfo(requestPersistence);
    element('persistence').textContent = info.persisted ? 'Storage: persistent' : 'Storage: best effort (browser may evict)';
    element('disk').textContent = info.usage === undefined ? 'Storage size unavailable' : `Origin storage: ${(info.usage / 1048576).toFixed(0)} MiB${info.quota ? ` / ${(info.quota / 1073741824).toFixed(1)} GiB quota` : ''}`;
    const cache = getModel(id).mode === 'text' ? await modelCacheInfo(id) : await imageCacheInfo(id);
    if (version !== selectionVersion) return;
    modelCached = cache.complete;
    element('model-cache').textContent = cache.complete ? 'Model cache: complete' : 'Model cache: incomplete';
    if (cache.bytes) element('size').textContent = `${getModel(id).size.replace(/ · ~[^·]+ weights$/, '')} · ${(cache.bytes / 1048576).toFixed(0)} MiB cached`;
    offlineReadiness();
  } catch (error) {
    if (version !== selectionVersion) return;
    modelCached = false;
    element('model-cache').textContent = 'Model cache: could not verify';
    ui.error(error); offlineReadiness();
  }
}
async function renderHistory() {
  if (mode === 'text') { ui.render(messages); return; }
  const version = selectionVersion;
  try { images = await readImages(); if (version === selectionVersion) ui.renderImages(images); }
  catch (error) { ui.error(new Error(`Image history could not be read: ${String(error)}`)); }
}
function updateSelection() {
  selectionVersion++;
  const model = getModel(selected);
  element<HTMLSelectElement>('mode-select').value = mode;
  const picker = element<HTMLSelectElement>('model-select');
  const options = MODELS.filter(option => option.mode === mode);
  const standard = options.filter(option => !option.lowMemory).map(option => new Option(option.name, option.id));
  const lowMemory = document.createElement('optgroup');
  lowMemory.label = 'Low memory';
  lowMemory.append(...options.filter(option => option.lowMemory).map(option => new Option(option.name, option.id)));
  picker.replaceChildren(...standard, lowMemory);
  picker.value = selected;
  element('model').textContent = model.name;
  element('size').textContent = model.size;
  element('context').textContent = model.context;
  const entry = catalog.find(item => item.model.id === model.id)!;
  element('model-description').textContent = entry.memory + ' · ' + model.description;
  element('terminal-title').textContent = mode === 'text' ? 'CONVERSATION / LOCAL' : 'IMAGE GALLERY / LOCAL';
  element('clear').textContent = mode === 'text' ? 'New chat' : 'Clear gallery';
  element('send').textContent = mode === 'text' ? 'Send ↗' : 'Draw ↗';
  element<HTMLTextAreaElement>('prompt').placeholder = mode === 'text' ? 'Talk to the box…' : 'Describe the image you want to draw…';
  element<HTMLTextAreaElement>('prompt').value = '';
  element('load').textContent = 'Load model'; element('speed').textContent = '—'; ui.elapsed(0);
  modelCached = false; element('model-cache').textContent = 'Model cache: checking…'; offlineReadiness();
  void renderHistory(); controls(); void refreshStorage();
}
function select(nextMode: Mode, id: string) {
  if (busy || laborerLocked) return;
  inference.unload(); imageInference.unload(); loaded = false;
  mode = nextMode; selected = id; remembered[mode] = id;
  ui.clearError(); updateSelection();
  try { localStorage.setItem('magic-laborer.selection.v1', JSON.stringify({ mode, ...remembered })); } catch (error) { ui.error(error); }
  ui.status(supported ? 'Model selected. Load it to begin; cached models can load offline.' : 'This device cannot run WebGPU models.');
}
element<HTMLSelectElement>('mode-select').addEventListener('change', event => {
  const next = (event.target as HTMLSelectElement).value as Mode; select(next, remembered[next]);
});
element<HTMLSelectElement>('model-select').addEventListener('change', event => select(mode, (event.target as HTMLSelectElement).value));
updateSelection(); ui.network();
window.addEventListener('online', () => ui.network()); window.addEventListener('offline', () => ui.network());
void cacheApp().then(() => {
  appCached = !import.meta.env.DEV;
  element('app-cache').textContent = appCached ? 'App cache: complete' : 'App cache: disabled in development';
  offlineReadiness();
}).catch(error => { element('app-cache').textContent = 'App cache: failed'; ui.error(error); });
void detectDevice().then(device => {
  supported = true; element('gpu').textContent = device;
  ui.status('Ready to load a model. All generation runs on this device.'); controls();
}).catch(error => { element('gpu').textContent = 'WebGPU unavailable'; ui.status('This device cannot run WebGPU models.'); ui.error(error); controls(); });

element('load').addEventListener('click', async () => {
  if (busy || laborerLocked) return;
  busy = true; ui.clearError(); controls();
  const progress = element<HTMLProgressElement>('progress'); progress.hidden = false; progress.removeAttribute('value');
  try {
    await refreshStorage(true);
    if (mode === 'text') {
      if (getModel(selected).requiresF16) {
        const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
        if (!adapter?.features.has('shader-f16')) throw new Error('This model requires GPU float16 support. Select a standard text model on this device.');
      }
      const allocation = textModel(selected).vram_required_MB;
      ui.status(`Loading ${getModel(selected).name}. Estimated GPU allocation: ~${allocation?.toFixed(0)} MB.`);
      await inference.load(selected, report => { ui.status(report.text); progress.value = report.progress; });
    } else {
      await imageInference.load(selected, report => {
        ui.status(report.text);
        if (report.progress === undefined) progress.removeAttribute('value'); else progress.value = report.progress;
      });
    }
    loaded = true; element('load').textContent = 'Model loaded';
    ui.status(getModel(selected).stagedLoading ? 'Ready. Image weights cached; each drawing loads one network at a time locally.' : 'Ready. All inference runs locally.');
    await refreshStorage();
  } catch (error) {
    loaded = false; inference.unload(); imageInference.unload();
    ui.error(error); ui.status('Model loading failed. Check free memory and storage, then retry or select another model.');
  } finally { busy = false; progress.hidden = true; controls(); void refreshCachedModels(); }
});

element<HTMLFormElement>('chat').addEventListener('submit', async event => {
  event.preventDefault();
  const prompt = element<HTMLTextAreaElement>('prompt'); const text = prompt.value.trim();
  if (!text || busy || laborerLocked || !loaded) return;
  const temperature = mode === 'text' && chatTemperature.value !== '' ? chatTemperature.valueAsNumber : undefined;
  ui.clearError(); stopped = false;
  busy = true; controls(true); ui.status('Generating locally… Slow generations can run as long as they need.');
  element('speed').textContent = 'Measuring…'; prompt.value = '';
  const start = performance.now(), elapsed = () => ui.elapsed((performance.now() - start) / 1000);
  elapsed(); const timer = window.setInterval(elapsed, 250);
  let answer: Message | undefined;
  try {
    if (mode === 'image') {
      const result = await imageInference.generate(text, report => {
        ui.status(report.text);
        if (report.tokensPerSecond !== undefined) element('speed').textContent = `${report.tokensPerSecond.toFixed(2)} image tokens/s · ${report.tokens} tokens`;
      });
      const image: SavedImage = { id: crypto.randomUUID(), prompt: text, model: getModel(selected).name, blob: result.blob, seconds: result.seconds, created: Date.now() };
      images.push(image); ui.renderImages(images);
      element('speed').textContent = `${(60 / Math.max(result.seconds, .001)).toFixed(2)} images/min · ${result.seconds.toFixed(1)} s/image`;
      try { await saveImage(image); ui.status('Ready. Image saved on this device.'); }
      catch (error) { ui.error(new Error(`Image generated, but could not be saved: ${String(error)}. Download the PNG before closing this page.`)); ui.status('Image generated. Download it to keep a copy.'); }
    } else {
      const user: Message = { role: 'user', content: text };
      answer = { role: 'assistant', content: '' }; const input = [...messages, user];
      messages.push(user, answer); persist(); ui.render(messages);
      let checkpoint = performance.now();
      const reason = await inference.generate(input, delta => {
        answer!.content += delta; ui.append(delta);
        if (performance.now() - checkpoint > 1000) { persist(); checkpoint = performance.now(); }
      }, usage => { element('speed').textContent = `${usage.extra.decode_tokens_per_s.toFixed(2)} tokens/s · ${usage.completion_tokens} tokens`; }, { temperature, system: chatSystem.value.trim() || null });
      const model = getModel(selected);
      ui.status(reason === 'length' ? `Reached the response or context limit (${(model.maxOutputTokens ?? MAX_OUTPUT_TOKENS).toLocaleString()} output / ${(model.contextTokens ?? CONTEXT_SIZE).toLocaleString()} total tokens). Continue or start a new chat as needed.` : 'Ready.');
    }
  } catch (error) {
    if (stopped && mode === 'image') ui.status('Drawing stopped. Reload the cached model to draw again.');
    else { ui.error(error); ui.status('Generation failed. Reload the model or choose a smaller model if memory is limited.'); }
    loaded = false; element('load').textContent = 'Reload model'; inference.unload(); imageInference.unload();
  } finally {
    window.clearInterval(timer); elapsed();
    if (answer) {
      if (!answer.content) { answer.content = '[No response — generation was interrupted.]'; ui.render(messages); }
      persist();
    }
    busy = false; controls(); prompt.focus();
    if (element('speed').textContent === 'Measuring…') element('speed').textContent = 'Unavailable for this generation';
    void refreshStorage();
    if (mode === 'image') void refreshCachedModels();
  }
});
function persist() { try { saveChat(messages); } catch (error) { ui.error(new Error(`Conversation could not be saved: ${String(error)}`)); } }
element('prompt').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); element<HTMLFormElement>('chat').requestSubmit(); }
});
element('stop').addEventListener('click', () => {
  stopped = true;
  if (mode === 'image') { loaded = false; imageInference.unload(); }
  else { ui.status('Stopping after the current inference step…'); void inference.stop().catch(error => ui.error(error)); }
});
element('clear').addEventListener('click', async () => {
  if (busy || laborerLocked) return;
  busy = true; controls();
  try {
    if (mode === 'image') { await clearImages(); images = []; ui.renderImages(images); }
    else { clearChat(); messages = []; ui.render(messages); }
    ui.clearError(); ui.status(loaded ? 'Ready.' : 'Load the selected model to begin.');
  } catch (error) { ui.error(error); }
  finally { busy = false; controls(); }
});

const temperaturePrefix = /^\[temperature=(0(?:\.\d+)?|1(?:\.\d+)?|2(?:\.0+)?)\]\s*/;

async function generateJob(job: Pick<Job, 'id' | 'instructions' | 'input' | 'maxTokens'>, onText: (text: string) => void, temperatureOverride?: number, choices?: readonly string[]) {
  if (!loaded || mode !== 'text') throw new Error('Load a text model to process jobs.');
  const requestedTokens = Math.floor(job.maxTokens);
  if (!Number.isFinite(requestedTokens) || requestedTokens < 1 || requestedTokens > 2048) throw new Error('Max output tokens must be between 1 and 2048.');
  const model = getModel(selected);
  const limit = model.contextTokens ?? CONTEXT_SIZE;
  const comicJob = job.id.startsWith('comic-');
  const temperatureTag = job.instructions.match(temperaturePrefix);
  const assignedTemperature = temperatureTag ? Number(temperatureTag[1]) : job.id.startsWith('neurobook-') ? 0.9 : comicJob ? 1.1 : 0.1;
  const temperature = temperatureOverride ?? assignedTemperature;
  const instructions = temperatureTag ? job.instructions.slice(temperatureTag[0].length).trim() : job.instructions.trim();
  // Explicit choices in the job input let prompt order vary independently of grammar order.
  const tokens = Math.min(requestedTokens, model.maxOutputTokens ?? MAX_OUTPUT_TOKENS);
  const jobInstructions = choices ? instructions.replace(/^\[(?:choice-prompt=evidence|choice-mode=direct)\]\s*/, '') : instructions;
  const useJobChoicePrompt = Boolean(choices && jobInstructions.startsWith('[choice-prompt=explicit]'));
  const promptInstructions = useJobChoicePrompt ? jobInstructions.slice('[choice-prompt=explicit]'.length).trim() : jobInstructions;
  const jobInput = comicJob ? job.input.trim().slice(0, 140) : job.input.trim();
  const choiceLiterals = choices?.map(choice => JSON.stringify(choice));
  const choiceInstruction = choiceLiterals && !useJobChoicePrompt ? `Return exactly one of these choices: ${choiceLiterals.join(', ')}.` : '';
  const system = element<HTMLTextAreaElement>('queue-system').value.trim() || null;
  const input = [promptInstructions, jobInput, choiceInstruction].filter(Boolean).join('\n\n');
  // Conservative byte bound; the runtime tokenizer remains authoritative.
  if (new TextEncoder().encode((system ?? '') + input).length + tokens + 128 > limit) throw new Error('Job is too large for this model. Split the input into smaller rows.');
  const start = performance.now();
  const timer = window.setInterval(() => ui.elapsed((performance.now() - start) / 1000), 250);
  try {
    let scores: string | undefined;
    const grammar = choiceLiterals ? `root ::= ${choiceLiterals.join(' | ')}` : undefined;
    const finishReason = await inference.generate([{ role: 'user', content: input }], onText,
      usage => { element('speed').textContent = `${usage.extra.decode_tokens_per_s.toFixed(2)} tokens/s · ${usage.completion_tokens} tokens`; },
      {
        system, maxTokens: tokens, temperature,
        onScores: value => { scores = value; },
        responseFormat: grammar ? { type: 'grammar', grammar } : undefined,
      });
    return { finishReason, model: selected, scores };
  } finally { clearInterval(timer); ui.elapsed((performance.now() - start) / 1000); }
}

function runResearch(question: string, report: Parameters<typeof research>[2], temperature = 0.5, checkpoint?: Parameters<typeof research>[3], constrained = false) {
  return (constrained ? constrainedResearch : research)(question, async (instructions, input, maxTokens, choices) => {
    let answer = '';
    const { finishReason, scores } = await generateJob({ id: 'research', instructions, input, maxTokens }, delta => { answer += delta; }, temperature, choices);
    return { text: answer, finishReason, scores };
  }, report, checkpoint);
}

let destination = '', canAddJobs = false;
const addJobs = installLaborer({
  connectionChanged(target, supported) { destination = target; canAddJobs = supported; updateBuilder?.(); },
  available: () => supported && loaded && mode === 'text' && !busy,
  lock: value => { laborerLocked = value; controls(); },
  async generate(job: Job, onText, temperatureOverride, choices) {
    const format = job.format.trim().toLowerCase();
    if (format === 'research' && job.instructions.replace(temperaturePrefix, '').startsWith('[amb]')) {
      const { runAMB } = await import('./amb/run.mjs');
      const tag = job.instructions.match(temperaturePrefix);
      const temperature = temperatureOverride ?? (tag ? Number(tag[1]) : 0);
      const system = element<HTMLTextAreaElement>('queue-system').value.trim();
      const limit = getModel(selected).contextTokens ?? CONTEXT_SIZE;
      const run = await runAMB({
        question: job.input.trim(), jobId: job.id, model: selected, temperature, system,
        budget: limit - 128 - 48 - new TextEncoder().encode(system).length,
        report: (text: string) => { element('queue-output').textContent = text; },
        generate: async (instructions: string, input: string) => {
          let text = '';
          const result = await generateJob({ id: 'amb', instructions, input, maxTokens: 48 },
            delta => { text += delta; }, temperature);
          return { text, finish: result.finishReason };
        }
      });
      onText(run.json);
      return { finishReason: run.finish, model: selected };
    }
    if (format === 'research-local-quake') {
      const question = job.input.trim();
      const date = question.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
      if (!date) throw new Error('Include a UTC date in YYYY-MM-DD format.');
      const start = Date.parse(date + 'T00:00:00Z');
      const day = (offset: number) => new Date(start + offset * 86400000).toISOString().slice(0, 10);
      const began = Date.now();
      onText('Started ' + new Date(began).toISOString() + '\n');
      async function step(label: string, instructions: string, input: string, maxTokens: number, options?: string[]) {
        const before = performance.now();
        let output = '';
        const result = await generateJob({ ...job, instructions, input, maxTokens },
          part => { output += part; }, temperatureOverride, options);
        output = output.trim();
        onText(label + ' (' + Math.round(performance.now() - before) + ' ms, ' + result.finishReason + '): ' + output + '\n');
        if (!output || (options && !options.includes(output)) || result.finishReason !== 'stop') return '';
        return output;
      }
      const review = { model: selected, finishReason: 'evidence_unconfirmed' };
      const id = await step('Source', 'Pick the best source.', question, 12, ['wikipedia', 'usgs', 'openlibrary']);
      const source = sourceGroups.flatMap(group => group.tools).find(tool => tool.id === id);
      if (!source) return review;
      const intervals = [-1, 1, 0].map(n => day(n) + '/' + day(n + 1));
      const interval = await step('Query', 'Choose the UTC interval. End is exclusive.', question, 32, intervals);
      if (!interval) return review;
      const query = id === 'usgs' ? interval.replace('/', '|') + '|5' : 'Earthquake ' + interval.slice(0, 10);
      const before = performance.now();
      const [hit] = await searchSources(source, query, new Set());
      onText('Lookup (' + Math.round(performance.now() - before) + ' ms): ' + query + '\n');
      if (!hit) return { model: selected, finishReason: 'no_evidence' };
      const record = hit.excerpt.slice(0, 160);
      onText(record + '\n' + hit.url + '\n');
      const verdict = await step('Review', 'Magnitude and location for ' + date + ' UTC?', record, 10, ['relevant', 'irrelevant']);
      if (verdict !== 'relevant') return review;
      const note = await step('Extract', 'Copy magnitude and location only.', record, 32);
      if (!note) return review;
      const answer = await step('Draft', 'Answer from the note in under 20 words.', question + '\n' + note.slice(0, 100), 48);
      onText('Local elapsed: ' + (Date.now() - began) + ' ms');
      if (!answer) return review;
      return { model: selected, finishReason: 'stop' };
    }
    if (format === 'benchmark-copy') {
      // Each line starts a fresh generation. Keep timing outside the prompt.
      const inputs = job.input.trim().split(/\r?\n/);
      if (inputs.length > 5 || inputs.some(input => !input.trim())) {
        throw new Error('Supply one to five nonempty benchmark lines.');
      }
      const calls = [];
      const started = performance.now();
      const startedAt = new Date().toISOString();
      const model = selected;
      let finishReason: string | null = 'stop';
      for (const input of inputs) {
        let output = '';
        const start = performance.now();
        let firstTextMs: number | null = null;
        const result = await generateJob({ ...job, input }, delta => {
          if (delta && firstTextMs === null) firstTextMs = Math.round(performance.now() - start);
          output += delta;
        }, temperatureOverride ?? 0);
        calls.push({
          input, output, matches: output.trim() === input, firstTextMs,
          elapsedMs: Math.round(performance.now() - start), finish: result.finishReason,
        });
        if (result.finishReason !== 'stop') finishReason = result.finishReason;
        if (result.finishReason !== 'stop' && result.finishReason !== 'length') break;
      }
      onText(JSON.stringify({
        startedAt, model, temperature: temperatureOverride ?? 0,
        elapsedMs: Math.round(performance.now() - started), calls,
      }));
      return { finishReason, model };
    }
    if (format === 'research-lookup') {
      // Sheets supplies the selected adapter on line one and its query below.
      const [sourceId, ...lines] = job.input.trim().split(/\r?\n/);
      const query = lines.join('\n').trim();
      const source = sourceGroups.flatMap(group => group.tools)
        .find(tool => tool.id === sourceId.trim().toLowerCase());
      if (!source || !query) throw new Error('Lookup requires a source ID and a query on separate lines.');
      const [first] = await searchSources(source, query, new Set());
      if (!first) return { finishReason: 'no_evidence', model: selected };
      onText(first.excerpt.slice(0, 1200) + '\n' + first.url);
      return { finishReason: 'stop', model: selected };
    }
    if (format !== 'research' && format !== 'research-constrained') return generateJob(job, onText, temperatureOverride, choices);
    const question = job.input.trim() || job.instructions.trim();
    // The queue recovers the same lease after a reload. Replay completed research steps for that lease.
    const storageKey = 'magic-laborer.research-checkpoint.v1';
    const tag = job.instructions.match(temperaturePrefix);
    const researchTemperature = temperatureOverride ?? (tag ? Number(tag[1]) : undefined);
    const identity = JSON.stringify([job.id, job.lease, selected, question, researchTemperature, element<HTMLTextAreaElement>('queue-system').value.trim()]);
    let steps: Record<string, unknown> = {};
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved?.identity === identity && saved.steps) steps = saved.steps;
    } catch { /* Start fresh when storage is unavailable. */ }
    async function checkpoint<T>(step: string, run: () => Promise<T>): Promise<T> {
      if (Object.hasOwn(steps, step)) return steps[step] as T;
      const result = await run();
      steps[step] = result;
      try {
        localStorage.setItem(storageKey, JSON.stringify({ identity, steps }));
      } catch { /* The result can still be completed and submitted. */ }
      return result;
    }
    const sources: string[] = [];
    const finishReason = await runResearch(question, entry => {
      if (entry.url && entry.title) sources.push(`[${sources.length + 1}] ${entry.title} · ${entry.url}`);
      if (entry.label !== 'Answer and gaps' && entry.label !== 'Result') return;
      onText([entry.text, ...(sources.length ? ['Sources', ...sources] : [])].join('\n'));
    }, researchTemperature, checkpoint, format === 'research-constrained');
    return { finishReason, model: selected };
  },
});


updateBuilder = installTaskBuilder({
  connection: () => ({ destination, canAddJobs }),
  canSuggest: () => loaded && mode === 'text' && !busy && !laborerLocked,
  addJobs,
  async suggest(run) {
    if (!loaded || mode !== 'text' || busy || laborerLocked) throw new Error('Load an idle text model for suggestions.');
    busy = true; controls();
    try {
      await run(async (instructions, input) => {
        let text = '';
        const { finishReason } = await generateJob({ id: 'task-variation', instructions, input, maxTokens: 128 }, part => { text += part; }, 0.9);
        return finishReason === 'stop' ? text.trim() : '';
      });
    } finally { busy = false; controls(); }
  },
});
updateBuilder();

