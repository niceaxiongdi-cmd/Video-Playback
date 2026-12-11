import type { AuthChannel } from '@platform/shared';

export const sessionExpiredEvent = 'soraplay:session-expired';

export function isAuthPage(path: string) {
  return path === '/login' || path === '/register' || path === '/forgot-password';
}

export function needsAccount(path: string) {
  return /^\/(?:profile|upload|admin|messages|cinema)(?:\/|$)/.test(path);
}

export function returnPath(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return undefined;
  const base = 'https://soraplay.local';
  const destination = new URL(value, base);
  if (destination.origin !== base || destination.pathname.startsWith('//') || isAuthPage(destination.pathname) ||
    /^(?:\/api|\/_next)(?:\/|$)/.test(destination.pathname)) return undefined;
  return `${destination.pathname}${destination.search}${destination.hash}`;
}

export function authPage(path: '/login' | '/register' | '/forgot-password', next?: string, mode?: AuthChannel) {
  const query = new URLSearchParams();
  if (next && next !== '/') query.set('next', next);
  if (mode) query.set('mode', mode);
  return query.size ? `${path}?${query}` : path;
}
