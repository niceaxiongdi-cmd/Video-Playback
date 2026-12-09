import { NextResponse, type NextRequest } from 'next/server';
import { authPage, isAuthPage } from './lib/auth-navigation';

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (isAuthPage(pathname) || pathname === '/api' || request.cookies.get('frame_access')?.value || request.cookies.get('frame_session')?.value) {
    return NextResponse.next();
  }
  return NextResponse.redirect(new URL(authPage('/login', pathname + search), request.nextUrl));
}

export const config = {
  matcher: ['/((?!api/|_next/|media/|.*\\..*).*)'],
};
