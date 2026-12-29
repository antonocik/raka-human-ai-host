const PREFERRED = {
  id: [/natural/i, /neural/i, /google/i, /gadis|ardi|damayanti|andika/i, /microsoft/i],
  en: [/natural/i, /neural/i, /google uk english male/i, /google us english/i, /daniel|alex|guy/i],
};

export class Voice {
  constructor({ lang = 'id', onStart, onEnd, onBoundary } = {}) {
    this.lang = lang;
    this.onStart = onStart ?? (() => {});
    this.onEnd = onEnd ?? (() => {});
    this.onBoundary = onBoundary ?? (() => {});
    this.supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
    this.enabled = this.supported;
    this.queue = [];
    this.current = null;
    this.voices = [];
    this.loadVoices();
    if (this.supported) {
      window.speechSynthesis.addEventListener?.('voiceschanged', () => this.loadVoices());
    }
  }

  loadVoices() {
    if (!this.supported) return;
    this.voices = window.speechSynthesis.getVoices();
  }

  pickVoice(lang) {
    if (!this.voices.length) this.loadVoices();
    const prefix = lang === 'en' ? 'en' : 'id';
    const candidates = this.voices.filter((v) => v.lang?.toLowerCase().startsWith(prefix));
    const pool = candidates.length ? candidates : this.voices;
    const prefs = PREFERRED[lang] ?? PREFERRED.id;
    for (const re of prefs) {
      const hit = pool.find((v) => re.test(v.name));
      if (hit) return hit;
    }
    return pool[0] ?? null;
  }

  setLang(lang) {
    this.lang = lang;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled) && this.supported;
    if (!this.enabled) this.cancel();
  }

  /**
   * Speak one chunk. Resolves when the chunk finishes, or after the estimated
   * duration when muted/unsupported so the mouth still moves in time.
   */
  speak(text, { rate = 1.02 } = {}) {
    const clean = text.replace(/\[\[[^\]]*\]\]/g, '').trim();
    if (!clean) return Promise.resolve();
    this.cancel();
    return new Promise((resolve) => {
      if (!this.enabled) {
        const estimate = Math.min(9000, 60 + clean.length * 62);
        this.onStart(clean, { silent: true });
        setTimeout(() => {
          this.onEnd(clean);
          resolve();
        }, estimate);
        return;
      }
      const utterance = new SpeechSynthesisUtterance(clean);
      const voice = this.pickVoice(this.lang);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang ?? (this.lang === 'en' ? 'en-US' : 'id-ID');
      utterance.rate = rate;
      utterance.pitch = 0.92;
      utterance.volume = 1;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        this.current = null;
        this.onEnd(clean);
        resolve();
      };
      utterance.onstart = () => this.onStart(clean, { silent: false });
      utterance.onboundary = (event) => {
        if (typeof event.charIndex === 'number') this.onBoundary(clean, event.charIndex);
      };
      utterance.onend = finish;
      utterance.onerror = finish;
      this.current = utterance;
      window.speechSynthesis.speak(utterance);
    });
  }

  cancel() {
    if (!this.supported) return;
    this.current = null;
    window.speechSynthesis.cancel();
  }
}

export class Listener {
  constructor({ lang = 'id-ID' } = {}) {
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    this.supported = Boolean(Recognition);
    this.lang = lang;
    this.recognition = null;
    if (this.supported) {
      this.recognition = new Recognition();
      this.recognition.lang = lang;
      this.recognition.interimResults = true;
      this.recognition.continuous = false;
    }
  }

  setLang(lang) {
    this.lang = lang === 'en' ? 'en-US' : 'id-ID';
    if (this.recognition) this.recognition.lang = this.lang;
  }

  start({ onInterim, onResult, onError, onEnd }) {
    if (!this.recognition) {
      onError?.(new Error('Speech recognition tidak didukung di browser ini.'));
      return;
    }
    this.recognition.onresult = (event) => {
      let final = '';
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal) final += result[0].transcript;
        else interim += result[0].transcript;
      }
      if (interim) onInterim?.(interim);
      if (final) onResult?.(final.trim());
    };
    this.recognition.onerror = (event) => onError?.(event);
    this.recognition.onend = () => onEnd?.();
    try {
      this.recognition.start();
    } catch (error) {
      onError?.(error);
    }
  }

  stop() {
    try { this.recognition?.stop(); } catch { /* already stopped */ }
  }
}
