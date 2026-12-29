export function prefersReducedMotion(matchMedia = globalThis.matchMedia) {
  try {
    return Boolean(matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

/** Reduced motion still needs to move the viewport, just without the animation. */
export function scrollBehavior(reduced) {
  return reduced ? 'auto' : 'smooth';
}

/** One short line for the live region; long streams would flood a screen reader. */
export function announcement(text, max = 240) {
  const clean = String(text ?? '').replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}
