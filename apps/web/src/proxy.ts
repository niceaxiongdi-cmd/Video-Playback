import { NextResponse, type NextRequest } from 'next/server';
import { authPage } from './lib/auth-navigation';

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (request.cookies.get('frame_access')?.value || request.cookies.get('frame_session')?.value) {
    return NextResponse.next();
  }
  return NextResponse.redirect(new URL(authPage('/login', pathname + search), request.nextUrl));
}

export const config = {
  matcher: ['/profile/:path*', '/upload/:path*', '/admin/:path*', '/messages/:path*', '/cinema/:path*'],
};
