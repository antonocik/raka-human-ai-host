const KINDS = new Set(['emote', 'gesture', 'action']);

/**
 * Streaming-safe parser for [[emote:...]] [[gesture:...]] [[action:...]].
 * Text and directives come out in order, and a tag split across two network chunks
 * is never shown to the visitor.
 */
export class DirectiveParser {
  constructor() {
    this.buffer = '';
  }

  reset() {
    this.buffer = '';
  }

  push(chunk) {
    this.buffer += chunk;
    return this.drain(false);
  }

  flush() {
    return this.drain(true);
  }

  drain(final) {
    const directives = [];
    let text = '';
    for (;;) {
      const start = this.buffer.indexOf('[[');
      if (start === -1) {
        const hold = final ? 0 : Math.min(2, this.buffer.length - this.buffer.replace(/\[+$/, '').length);
        text += this.buffer.slice(0, this.buffer.length - hold);
        this.buffer = this.buffer.slice(this.buffer.length - hold);
        break;
      }
      text += this.buffer.slice(0, start);
      const end = this.buffer.indexOf(']]', start);
      if (end === -1) {
        if (final) this.buffer = '';
        else this.buffer = this.buffer.slice(start);
        break;
      }
      const raw = this.buffer.slice(start + 2, end).trim();
      this.buffer = this.buffer.slice(end + 2);
      const at = raw.indexOf(':');
      if (at < 0) continue;
      const kind = raw.slice(0, at).toLowerCase();
      const value = raw.slice(at + 1).trim().toLowerCase();
      if (KINDS.has(kind) && value) directives.push({ kind, value });
    }
    return { text, directives };
  }
}
