/** Replace id-like path segments with :id so routes and endpoints compare across runs. */
export function pathPattern(pathname: string): string {
  return pathname
    .split('/')
    .map((seg) => {
      if (!seg) return seg;
      if (/^\d+$/.test(seg)) return ':id';
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return ':id';
      if (/^[A-Za-z0-9_-]{16,}$/.test(seg) && /\d/.test(seg)) return ':id';
      if (/^(ord|order|usr|user|cart)[_-][A-Za-z0-9]+$/i.test(seg)) return ':id';
      return seg;
    })
    .join('/');
}

/** Route pattern for navigation: path + hash route, ids replaced, query values dropped. */
export function routePattern(loc: { pathname: string; hash: string }): string {
  const hash = loc.hash.replace(/^#/, '').split('?')[0] ?? '';
  return pathPattern(loc.pathname) + (hash ? `#${pathPattern(hash)}` : '');
}

/** Match a request path against an allowlist entry ("/api/pay" or "/api/cart/*"). */
export function isAllowlisted(path: string, allow: string[]): boolean {
  return allow.some((a) => (a.endsWith('/*') ? path.startsWith(a.slice(0, -1)) : path === a));
}
