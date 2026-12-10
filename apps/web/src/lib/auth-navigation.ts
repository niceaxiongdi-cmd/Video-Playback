export const sessionExpiredEvent = 'soraplay:session-expired';

export function isAuthPage(path: string) {
  return path === '/login' || path === '/register';
}

export function needsAccount(path: string) {
  return /^\/(?:profile|upload|admin|messages)(?:\/|$)/.test(path);
}

export function returnPath(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return undefined;
  const base = 'https://soraplay.local';
  const destination = new URL(value, base);
  if (destination.origin !== base || destination.pathname.startsWith('//') || isAuthPage(destination.pathname) ||
    /^(?:\/api|\/_next)(?:\/|$)/.test(destination.pathname)) return undefined;
  return `${destination.pathname}${destination.search}${destination.hash}`;
}

export function authPage(path: '/login' | '/register', next?: string) {
  return next && next !== '/' ? `${path}?${new URLSearchParams({ next })}` : path;
}
