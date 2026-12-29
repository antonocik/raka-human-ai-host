import { config } from './config.js';
import { Stage } from './stage.js';
import { Character } from './character.js';
import { Voice, Listener } from './voice.js';
import { Memory } from './memory.js';
import { ChatUI } from './ui.js';
import { Agent } from './agent.js';
import { createTransports } from './transport.js';
import { loadKnowledge } from './kb.js';
import { createLocalBrain } from './local-brain.js';
import { askUrl, parseAsk } from './links.js';

const $ = (id) => document.getElementById(id);

const els = {
  canvas: $('stage'),
  stageWrap: $('stage-wrap'),
  cardLayer: $('card-layer'),
  bubble: $('bubble'),
  chat: $('chat'),
  root: $('chat'),
  log: $('chat-log'),
  chips: $('chips'),
  form: $('chat-form'),
  input: $('chat-input'),
  sendBtn: $('btn-send'),
  voiceBtn: $('btn-voice'),
  micBtn: $('btn-mic'),
  collapseBtn: $('btn-collapse'),
  shareBtn: $('btn-share'),
  loader: $('loader'),
  loaderBar: $('loader-bar'),
  loaderMeta: $('loader-meta'),
  status: $('chat-status'),
  srStatus: $('sr-status'),
};

const memory = new Memory();
const voice = new Voice({ lang: memory.data.lang });
const listener = new Listener({ lang: memory.data.lang });

let character = null;
let ui = null;
let agent = null;

const actions = {
  run(value) {
    const [kind, ...rest] = value.split(':');
    const arg = rest.join(':');
    if (kind === 'highlight') ui.highlightSection(arg);
    else if (kind === 'card') ui.showCard(arg);
    else if (kind === 'open') ui.offerLink(arg);
    else if (kind === 'tour') ui.startTour();
  },
};

function setProgress(ratio, label) {
  if (els.loaderBar) els.loaderBar.style.transform = `scaleX(${Math.max(0.04, Math.min(1, ratio))})`;
  if (label && els.loaderMeta) els.loaderMeta.textContent = label;
}

function hideLoader() {
  els.loader.classList.add('is-done');
  setTimeout(() => els.loader.remove(), 900);
}

function showBubble(text, duration = 3200) {
  const bubble = els.bubble;
  bubble.textContent = text;
  bubble.classList.add('is-visible');
  clearTimeout(showBubble.timer);
  showBubble.timer = setTimeout(() => bubble.classList.remove('is-visible'), duration);
  if (showBubble.raf) return;
  const place = () => {
    const head = character?.getHeadScreenPosition?.();
    if (head && bubble.classList.contains('is-visible')) {
      const rect = els.stageWrap.getBoundingClientRect();
      bubble.style.left = `${rect.left + head.x}px`;
      bubble.style.top = `${rect.top + head.y}px`;
      showBubble.raf = requestAnimationFrame(place);
    } else {
      showBubble.raf = null;
    }
  };
  showBubble.raf = requestAnimationFrame(place);
}

function toggleVoice() {
  const enabled = !voice.enabled;
  voice.setEnabled(enabled);
  memory.set({ muted: !enabled });
  ui.setVoiceState(enabled, voice.supported);
  if (enabled) showBubble('Suara aktif. Coba tanya sesuatu.');
}

function toggleChat(force) {
  const collapsed = force ?? !els.chat.classList.contains('chat--collapsed');
  els.chat.classList.toggle('chat--collapsed', collapsed);
  els.collapseBtn.setAttribute('aria-label', collapsed ? 'Perbesar obrolan' : 'Perkecil obrolan');
  els.collapseBtn.setAttribute('aria-expanded', String(!collapsed));
  if (collapsed) els.collapseBtn.focus({ preventScroll: true });
  else els.input.focus({ preventScroll: true });
}

function send(text) {
  if (!text?.trim()) return;
  if (els.chat.classList.contains('chat--collapsed')) toggleChat(false);
  els.chips.classList.add('chips--sent');
  ui.setBusy(true);
  els.status.textContent = 'pemandu · sedang menjawab';
  agent.ask(text).finally(() => {
    ui.setBusy(false);
    els.status.textContent = 'pemandu · siap';
  });
}

function startListening() {
  if (!listener.supported) {
    showBubble('Browser ini belum mendukung pengenalan suara.');
    return;
  }
  listener.setLang(agent?.lang ?? memory.data.lang);
  ui.setMicState(true);
  els.status.textContent = 'pemandu · mendengarkan';
  listener.start({
    onInterim: (text) => { els.input.value = text; },
    onResult: (text) => {
      els.input.value = '';
      ui.setMicState(false);
      if (text) send(text);
    },
    onError: () => {
      ui.setMicState(false);
      els.status.textContent = 'pemandu · siap';
      showBubble('Mikrofon tidak bisa dipakai. Coba ketik saja.');
    },
    onEnd: () => {
      ui.setMicState(false);
      els.status.textContent = 'pemandu · siap';
    },
  });
}

async function boot() {
  ui = new ChatUI({
    els,
    config,
    character: null,
    onSend: send,
    onVoiceToggle: toggleVoice,
    onMic: startListening,
  });
  ui.renderChips('id');
  voice.setEnabled(!memory.data.muted && voice.supported);
  ui.setVoiceState(voice.enabled, voice.supported);

  let stage = null;
  try {
    stage = new Stage(els.canvas, config.stage);
    stage.start();
    character = new Character(stage, config.character);
    stage.onResize = () => character.layout(stage.narrow);
    ui.character = character;
    setProgress(0.08, 'memuat karakter 3D…');
    await character.load(config.character.model, (ratio) => setProgress(0.08 + ratio * 0.88, `memuat karakter 3D… ${Math.round(ratio * 100)}%`));
    setProgress(1, 'siap');
  } catch (error) {
    console.warn('[stage] 3D tidak tersedia', error);
    els.stageWrap.classList.add('is-hidden');
    setProgress(1, 'mode tanpa 3D');
  }

  let localBrain = null;
  const transports = createTransports({
    mode: config.transport ?? 'auto',
    local: {
      name: 'browser',
      async *stream(args) {
        localBrain ??= createLocalBrain({ index: await loadKnowledge() });
        yield* localBrain.stream(args);
      },
    },
  });

  agent = new Agent({ character: character ?? new NullCharacter(), voice, memory, ui, actions, config, transports });

  hideLoader();
  ui.setBusy(false);

  const greeting = (config.greeting[memory.data.lang] ?? config.greeting.id)(memory.data);
  setTimeout(() => {
    const handle = ui.startAssistantMessage();
    handle.append(greeting);
    ui.endAssistantMessage(handle);
    character?.playGesture(memory.isReturning ? 'nod' : 'wave');
    character?.setEmote(memory.isReturning ? 'warm' : 'excited');
    if (!voice.supported) ui.setVoiceState(false, false);
  }, 620);

  els.canvas.addEventListener('click', () => {
    if (!character) return;
    character.playGesture('shrug');
    character.setEmote('surprised');
    const lines = ['Aduh.', 'Saya di sini, bukan patung.', 'Halo? Saya bisa bicara, lho.', 'Kalau ingin tahu sesuatu, tanya saja.'];
    showBubble(lines[Math.floor(Math.random() * lines.length)]);
  });

  els.collapseBtn.addEventListener('click', () => toggleChat());

  els.shareBtn?.addEventListener('click', async () => {
    const last = [...agent.history].reverse().find((turn) => turn.role === 'user')?.content;
    if (!last) {
      showBubble('Tanya sesuatu dulu, lalu tautannya bisa dibagikan.');
      return;
    }
    const link = askUrl(location.href, last);
    try {
      await navigator.clipboard.writeText(link);
      showBubble('Tautan pertanyaan disalin.');
    } catch {
      window.prompt('Salin tautan ini:', link);
    }
  });
  els.chat.addEventListener('click', (event) => {
    if (els.chat.classList.contains('chat--collapsed') && !event.target.closest('#btn-voice')) toggleChat(false);
  });
  document.querySelectorAll('[data-focus-chat]').forEach((button) => {
    button.addEventListener('click', () => {
      toggleChat(false);
      els.input.focus({ preventScroll: true });
      els.chat.classList.add('is-nudged');
      setTimeout(() => els.chat.classList.remove('is-nudged'), 900);
    });
  });
  document.querySelectorAll('[data-ask]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      send(button.dataset.ask);
    });
  });
  document.querySelectorAll('[data-card]').forEach((row) => {
    row.addEventListener('click', () => ui.showCard(row.dataset.card));
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === '/' && document.activeElement !== els.input) {
      event.preventDefault();
      els.input.focus();
    }
    if (event.key === 'Escape') {
      agent.cancel();
      ui.setBusy(false);
    }
  });

  if (window.innerWidth < 1100) {
    els.chat.classList.add('chat--collapsed');
    els.collapseBtn.setAttribute('aria-expanded', 'false');
  }
  if (new URLSearchParams(location.search).has('debug')) startDebugHud();

  const asked = parseAsk(location.search);
  if (asked) setTimeout(() => send(asked), 700);

  // Pages is https, and the service worker is what makes a second visit instant.
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url)).catch((error) => {
      console.warn('[sw] gagal mendaftar', error);
    });
  }
}

/** `?debug=1` shows the rig numbers: morphs found, mouth opening, bones bound. */
function startDebugHud() {
  const hud = document.createElement('pre');
  hud.style.cssText = 'position:fixed;left:8px;top:8px;z-index:999;margin:0;padding:8px 10px;background:rgba(0,0,0,.72);color:#8f8;font:11px/1.5 ui-monospace,monospace;border-radius:6px;pointer-events:none';
  document.body.append(hud);
  setInterval(() => {
    if (!character) return;
    hud.textContent = [
      `bones   ${Object.keys(character.bones).length}`,
      `morphs  ${character.morphs.length} (${character.morphs[0] ? Object.keys(character.morphs[0].mesh.morphTargetDictionary).join(',') : 'none'})`,
      `mouth   ${(character.lipsync.open ?? 0).toFixed(2)} (peak ${(character.mouthPeak ?? 0).toFixed(2)})`,
      `smile   ${character.smile.toFixed(2)}`,
      `speaking ${character.speaking}`,
    ].join('\n');
  }, 120);
}

class NullCharacter {
  setEmote() {}
  playGesture() {}
  speak() {}
  stopSpeaking() {}
  syncToChar() {}
  get speaking() { return false; }
  getHandScreenPosition() { return null; }
  getHeadScreenPosition() { return null; }
}

boot();
