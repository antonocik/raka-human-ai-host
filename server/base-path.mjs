/** '/' stays '/', 'repo' and '/repo/' both become '/repo'. */
export function normalizeBase(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed || trimmed === '/') return '/';
  return `/${trimmed.replace(/^\/+|\/+$/g, '')}`;
}

/**
 * Pages serves the app from /<repo>/, so the preview server has to strip that prefix
 * before routing. Returns null when the path is outside the base.
 */
export function stripBase(pathname, base) {
  if (base === '/') return pathname;
  if (pathname === base) return '/';
  if (pathname.startsWith(`${base}/`)) return pathname.slice(base.length);
  return null;
}
