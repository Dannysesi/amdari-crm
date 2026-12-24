import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { CRM_STATE_COOKIE } from '@/lib/auth/session';

export async function GET(req: NextRequest) {
  const commsUrl = String(
    process.env.AMDARI_COMMS_URL || process.env.NEXT_PUBLIC_COMMS_URL || 'http://localhost:3000'
  ).replace(/\/+$/, '');

  const state = crypto.randomBytes(16).toString('base64url');
  const callbackUrl = `${req.nextUrl.origin}/api/auth/callback`;

  const authUrl = new URL(`${commsUrl}/api/sso/authorize`);
  authUrl.searchParams.set('redirect_uri', callbackUrl);
  authUrl.searchParams.set('state', state);

  const response = NextResponse.redirect(authUrl.toString(), 302);
  response.cookies.set(CRM_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 300,
  });

  return response;
}
