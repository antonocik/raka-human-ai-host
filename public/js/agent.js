import { DirectiveParser } from './directives.js';

const SENTENCE_END = /[.!?…](?:["'”’)\]]*)(?=\s|$)/g;

export class Agent {
  constructor({ character, voice, memory, ui, actions, config }) {
    this.character = character;
    this.voice = voice;
    this.memory = memory;
    this.ui = ui;
    this.actions = actions;
    this.config = config;
    this.history = [];
    this.busy = false;
    this.controller = null;
    this.speechChain = Promise.resolve();
    this.speechGen = 0;
    this.lang = 'id';

    this.voice.onBoundary = (chunk, charIndex) => this.character.syncToChar(charIndex);
  }

  cancel() {
    this.controller?.abort();
    this.controller = null;
    this.stopSpeech();
    this.busy = false;
  }

  /** Speech is queued; a generation token keeps a cancelled turn from talking over a new one. */
  stopSpeech() {
    this.speechGen += 1;
    this.voice.cancel();
    this.character.stopSpeaking();
    this.speechChain = Promise.resolve();
  }

  enqueueSpeech(sentence) {
    const clean = sentence.replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const gen = this.speechGen;
    this.speechChain = this.speechChain.then(async () => {
      if (gen !== this.speechGen) return;
      this.character.speak(clean, { rate: 1.02 });
      await this.voice.speak(clean);
      this.character.stopSpeaking();
    });
  }

  applyDirective({ kind, value }) {
    if (kind === 'emote') {
      this.character.setEmote(value);
      return;
    }
    if (kind === 'gesture') {
      this.character.playGesture(value);
      return;
    }
    if (kind === 'action') {
      if (value === 'none') return;
      this.actions.run(value);
    }
  }

  async ask(text) {
    const question = text.trim();
    if (!question) return;
    if (this.busy) this.cancel();

    this.busy = true;
    this.lang = /[a-z]/i.test(question) && /\b(the|what|how|who|can|your|price|cost|work|team)\b/i.test(question) ? 'en' : 'id';
    this.voice.setLang(this.lang);

    const name = this.memory.rememberName(question);
    this.memory.rememberTopic(question);

    this.ui.addUserMessage(question);
    const bubble = this.ui.startAssistantMessage();
    this.history.push({ role: 'user', content: question });

    const parser = new DirectiveParser();
    let spoken = '';
    let full = '';
    let sources = [];
    let provider = '';
    let firstTokenAt = 0;
    const startedAt = performance.now();

    this.controller = new AbortController();

    const handleText = (chunk, append = true) => {
      if (!chunk) return;
      full += chunk;
      if (append) bubble.append(chunk);
      else bubble.replace(chunk);
      spoken += chunk;
      let match;
      SENTENCE_END.lastIndex = 0;
      let cut = -1;
      while ((match = SENTENCE_END.exec(spoken)) !== null) cut = match.index + match[0].length;
      if (cut > 0) {
        const sentence = spoken.slice(0, cut);
        spoken = spoken.slice(cut);
        this.enqueueSpeech(sentence);
      }
    };

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        signal: this.controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          message: question,
          history: this.history.slice(-6),
          visitor: this.memory.snapshot(),
        }),
      });

      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.error ?? `HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const line = frame.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          let event;
          try { event = JSON.parse(line.slice(5).trim()); } catch { continue; }

          if (event.type === 'meta') {
            sources = event.sources ?? [];
            bubble.setSources(sources);
            continue;
          }
          if (event.type === 'delta') {
            if (!firstTokenAt) firstTokenAt = performance.now();
            if (event.provider) provider = event.provider;
            const { text: piece, directives } = parser.push(event.value);
            for (const directive of directives) this.applyDirective(directive);
            handleText(piece);
            continue;
          }
          if (event.type === 'grounding') {
            bubble.setGrounded(event.ok);
            continue;
          }
          if (event.type === 'replace') {
            this.stopSpeech();
            parser.reset();
            full = '';
            spoken = '';
            if (event.provider) provider = event.provider;
            const { text: piece, directives } = parser.push(event.value);
            for (const directive of directives) this.applyDirective(directive);
            handleText(piece, false);
            continue;
          }
          if (event.type === 'error') throw new Error(event.message);
          if (event.type === 'stats') {
            bubble.setStats({ ms: event.ms, ttft: Math.round(firstTokenAt - startedAt), provider });
          }
        }
      }

      const tail = parser.flush();
      for (const directive of tail.directives) this.applyDirective(directive);
      handleText(tail.text);
      if (spoken.trim()) this.enqueueSpeech(spoken);
    } catch (error) {
      if (error.name === 'AbortError') {
        this.ui.endAssistantMessage(bubble, { aborted: true });
        this.busy = false;
        return;
      }
      bubble.append(` Maaf, koneksi ke otak saya terputus. Coba lagi, atau surel ${this.config.brand.email}.`);
      bubble.error(error.message);
    }

    this.ui.endAssistantMessage(bubble, { sources });
    this.history.push({ role: 'assistant', content: full.replace(/\[\[[^\]]*\]\]/g, '').trim() });
    if (this.history.length > 12) this.history = this.history.slice(-12);
    this.busy = false;
    this.controller = null;
  }
}
