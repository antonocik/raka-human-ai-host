const KEY = 'raka.visitor.v1';

const EMPTY = { name: '', visits: 0, lastSeen: 0, topics: [], lang: 'id', muted: false };

export class Memory {
  constructor() {
    this.data = { ...EMPTY };
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) this.data = { ...EMPTY, ...JSON.parse(raw) };
    } catch { /* private mode */ }
    this.data.visits += 1;
    this.data.lastSeen = Date.now();
    this.save();
  }

  get isReturning() {
    return this.data.visits > 1 && Boolean(this.data.name);
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch { /* storage full or blocked */ }
  }

  set(patch) {
    this.data = { ...this.data, ...patch };
    this.save();
    return this.data;
  }

  rememberName(text) {
    const match = /(?:nama saya|namaku|panggil saya|my name is|i am|i'm|call me)\s+([A-Za-z][A-Za-z'’-]{1,20})/i.exec(text);
    if (!match) return null;
    const name = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
    if (['Raka', 'Sagara', 'Not', 'Mau', 'Bisa'].includes(name)) return null;
    this.set({ name });
    return name;
  }

  rememberTopic(text) {
    const topic = text.replace(/\s+/g, ' ').trim().slice(0, 70);
    if (!topic) return;
    const topics = [topic, ...this.data.topics.filter((t) => t !== topic)].slice(0, 6);
    this.set({ topics });
  }

  snapshot() {
    return { name: this.data.name, visits: this.data.visits, topics: this.data.topics };
  }
}
