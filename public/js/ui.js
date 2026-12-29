import { projects } from './projects.js';
import { prefersReducedMotion, scrollBehavior, announcement } from './preferences.js';

const LINK_LABELS = [
  [/^mailto:/, 'Tulis surel'],
  [/wa\.me|whatsapp/i, 'WhatsApp'],
  [/instagram/i, 'Instagram'],
  [/linkedin/i, 'LinkedIn'],
];

function linkLabel(url) {
  for (const [re, label] of LINK_LABELS) if (re.test(url)) return label;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'Buka tautan';
  }
}

export class ChatUI {
  constructor({ els, config, character, onSend, onVoiceToggle, onMic }) {
    this.els = els;
    this.config = config;
    this.character = character;
    this.onSend = onSend;
    this.onMic = onMic;
    this.els.form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = this.els.input.value.trim();
      if (!value) return;
      this.els.input.value = '';
      this.onSend(value);
    });
    this.els.input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.els.input.blur();
    });
    this.els.voiceBtn?.addEventListener('click', onVoiceToggle);
    this.els.micBtn?.addEventListener('click', () => this.onMic?.());
    this.cardTimer = null;
    this.reducedMotion = prefersReducedMotion();
  }

  scrollLog() {
    const log = this.els.log;
    log.scrollTo({ top: log.scrollHeight, behavior: scrollBehavior(this.reducedMotion) });
  }

  addUserMessage(text) {
    const el = document.createElement('div');
    el.className = 'msg msg--user';
    const bubble = document.createElement('div');
    bubble.className = 'msg__bubble';
    bubble.textContent = text;
    el.append(bubble);
    this.els.log.append(el);
    this.scrollLog();
    return el;
  }

  startAssistantMessage() {
    const el = document.createElement('div');
    el.className = 'msg msg--host';
    const bubble = document.createElement('div');
    bubble.className = 'msg__bubble msg__bubble--stream';
    const textEl = document.createElement('span');
    textEl.className = 'msg__text';
    const caret = document.createElement('span');
    caret.className = 'msg__caret';
    bubble.append(textEl, caret);
    const meta = document.createElement('div');
    meta.className = 'msg__meta';
    el.append(bubble, meta);
    this.els.log.append(el);
    this.scrollLog();

    let typing = document.createElement('span');
    typing.className = 'msg__typing';
    typing.innerHTML = '<i></i><i></i><i></i>';
    bubble.prepend(typing);

    let buffer = '';
    return {
      el,
      bubble,
      append: (chunk) => {
        if (!chunk) return;
        if (typing) {
          typing.remove();
          typing = null;
        }
        buffer += chunk;
        textEl.textContent = buffer;
        this.scrollLog();
      },
      replace: (chunk) => {
        if (typing) {
          typing.remove();
          typing = null;
        }
        buffer = chunk;
        textEl.textContent = buffer;
        this.scrollLog();
      },
      setGrounded: (ok) => {
        bubble.dataset.grounded = String(Boolean(ok));
      },
      setStats: ({ ms, ttft, provider }) => {
        const bits = [];
        if (ttft) bits.push(`${ttft} ms ke kata pertama`);
        if (ms) bits.push(`${(ms / 1000).toFixed(1)} s total`);
        if (provider) bits.push(provider === 'local' ? 'otak lokal' : provider);
        meta.dataset.stats = bits.join(' · ');
      },
      setSources: (sources) => {
        if (!sources?.length) return;
        const wrap = document.createElement('div');
        wrap.className = 'sources';
        const label = document.createElement('span');
        label.className = 'sources__label';
        label.textContent = 'Sumber';
        wrap.append(label);
        for (const source of sources.slice(0, 3)) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'sources__chip';
          chip.textContent = source.title;
          chip.addEventListener('click', () => this.highlightSection(source.section));
          wrap.append(chip);
        }
        meta.append(wrap);
      },
      error: (message) => {
        el.classList.add('msg--error');
        el.title = message ?? '';
      },
    };
  }

  endAssistantMessage(handle, { aborted = false } = {}) {
    handle.bubble.classList.remove('msg__bubble--stream');
    const caret = handle.bubble.querySelector('.msg__caret');
    caret?.remove();
    const typing = handle.bubble.querySelector('.msg__typing');
    typing?.remove();
    if (aborted && !handle.bubble.textContent.trim()) {
      handle.bubble.textContent = 'Dibatalkan.';
    }
    this.announce(handle.bubble.textContent ?? '');
    const stats = handle.el.querySelector('.msg__meta')?.dataset.stats;
    if (stats) {
      const line = document.createElement('span');
      line.className = 'msg__stats';
      line.textContent = stats;
      handle.el.querySelector('.msg__meta')?.append(line);
    }
  }

  setBusy(busy) {
    this.els.root.classList.toggle('is-busy', busy);
    this.els.root.setAttribute('aria-busy', String(Boolean(busy)));
    this.els.input.disabled = busy;
    this.els.sendBtn.disabled = busy;
  }

  /** Streaming text would spam a live region, so only the finished reply is announced. */
  announce(text) {
    const live = this.els.srStatus;
    if (!live) return;
    live.textContent = announcement(text);
  }

  renderChips(lang = 'id') {
    const chips = this.config.suggestions[lang] ?? this.config.suggestions.id;
    this.els.chips.replaceChildren();
    for (const chip of chips) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip';
      button.textContent = chip.label;
      button.addEventListener('click', () => {
        this.els.chips.classList.add('chips--sent');
        this.onSend(chip.label);
      });
      this.els.chips.append(button);
    }
  }

  highlightSection(id) {
    if (!id || id === 'none') return;
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ behavior: scrollBehavior(this.reducedMotion), block: 'center' });
    target.classList.remove('is-focus');
    void target.offsetWidth;
    target.classList.add('is-focus');
    setTimeout(() => target.classList.remove('is-focus'), 2600);
  }

  showCard(id) {
    const project = projects[id];
    const layer = this.els.cardLayer;
    if (!project || !layer) return;
    clearTimeout(this.cardTimer);
    layer.innerHTML = '';
    layer.classList.remove('is-visible');

    const card = document.createElement('article');
    card.className = 'card';
    card.style.setProperty('--accent', project.accent);
    card.innerHTML = `
      <span class="card__kicker">${project.kicker}</span>
      <h3 class="card__title">${project.title}</h3>
      <p class="card__summary">${project.summary}</p>
      <div class="card__metrics">
        ${project.metrics.map(([value, label]) => `<div><strong>${value}</strong><span>${label}</span></div>`).join('')}
      </div>`;
    layer.append(card);
    layer.classList.add('is-visible');

    const place = () => {
      const hand = this.character?.getHandScreenPosition?.('R');
      if (!hand || window.innerWidth < 860) {
        layer.style.left = '';
        layer.style.top = '';
        return;
      }
      const rect = layer.getBoundingClientRect();
      const x = Math.min(window.innerWidth - rect.width - 24, Math.max(16, hand.x + 12));
      const y = Math.min(window.innerHeight - rect.height - 24, Math.max(16, hand.y - rect.height * 0.72));
      layer.style.left = `${x}px`;
      layer.style.top = `${y}px`;
    };
    requestAnimationFrame(place);
    setTimeout(place, 420);
    this.cardTimer = setTimeout(() => {
      layer.classList.remove('is-visible');
      setTimeout(() => layer.replaceChildren(), 400);
    }, 9000);
  }

  offerLink(url) {
    const hosts = this.els.log.querySelectorAll('.msg--host .msg__meta');
    const last = hosts[hosts.length - 1];
    if (!last) return;
    const anchor = document.createElement('a');
    anchor.className = 'msg__link';
    anchor.href = url;
    anchor.textContent = linkLabel(url);
    anchor.rel = 'noopener';
    if (!url.startsWith('mailto:')) anchor.target = '_blank';
    last.append(anchor);
    this.scrollLog();
  }

  startTour() {
    const order = ['layanan', 'karya', 'proses', 'harga', 'kontak'];
    order.forEach((id, index) => {
      setTimeout(() => this.highlightSection(id), index * 1700);
    });
  }

  setVoiceState(enabled, supported) {
    if (!this.els.voiceBtn) return;
    this.els.voiceBtn.classList.toggle('is-on', enabled);
    this.els.voiceBtn.setAttribute('aria-pressed', String(enabled));
    this.els.voiceBtn.textContent = !supported ? 'Suara tidak didukung' : enabled ? 'Suara: nyala' : 'Suara: mati';
  }

  setMicState(listening) {
    this.els.micBtn?.classList.toggle('is-listening', listening);
  }
}
