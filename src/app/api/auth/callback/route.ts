import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import {
  CRM_SESSION_COOKIE,
  CRM_STATE_COOKIE,
  matchOrProvisionCrmUser,
  signCrmSession,
  type CommsMemberProfile,
} from '@/lib/auth/session';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code') || '';
  const state = req.nextUrl.searchParams.get('state') || '';
  const origin = req.nextUrl.origin;

  const cookieStore = await cookies();
  const savedState = cookieStore.get(CRM_STATE_COOKIE)?.value || '';

  const errorRedirect = (msg: string) => {
    const dest = new URL('/', origin);
    dest.searchParams.set('auth_error', msg);
    const res = NextResponse.redirect(dest.toString(), 302);
    res.cookies.delete(CRM_STATE_COOKIE);
    return res;
  };

  if (!code || !state || !savedState || state !== savedState) {
    return errorRedirect('Sign-in verification expired. Please try again.');
  }

  const commsUrl = String(
    process.env.AMDARI_COMMS_URL || process.env.NEXT_PUBLIC_COMMS_URL || 'http://localhost:3000'
  ).replace(/\/+$/, '');
  const ssoSecret = String(
    process.env.AMDARI_SSO_SECRET ||
      (process.env.NODE_ENV !== 'production' ? 'amdari-local-sso-dev-secret' : '')
  ).trim();

  if (!ssoSecret) {
    return errorRedirect('AMDARI_SSO_SECRET is not configured.');
  }

  try {
    const exchangeRes = await fetch(`${commsUrl}/api/sso/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ssoSecret}`,
      },
      body: JSON.stringify({
        code,
        redirectUri: `${origin}/api/auth/callback`,
      }),
      cache: 'no-store',
    });

    const data = (await exchangeRes.json()) as {
      ok?: boolean;
      error?: string;
      member?: CommsMemberProfile;
    };

    if (!exchangeRes.ok || !data.ok || !data.member) {
      return errorRedirect(data.error || 'Could not verify Amdari Comms session.');
    }

    const crmUser = await matchOrProvisionCrmUser(data.member);
    if (!crmUser) {
      return errorRedirect(
        `Signed in as ${data.member.name} (${data.member.email}), but no CRM role is assigned yet. Ask a Super Admin to add your email under People & roles.`
      );
    }

    const sessionToken = signCrmSession({
      userId: crmUser.id,
      commsMemberId: data.member.id,
      email: data.member.email,
      name: crmUser.name,
      commsAppRole: data.member.appRole,
    });

    const response = NextResponse.redirect(origin + '/', 302);
    response.cookies.delete(CRM_STATE_COOKIE);
    response.cookies.set(CRM_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 14 * 24 * 60 * 60,
    });
    return response;
  } catch (err) {
    console.error('Auth callback error:', err);
    return errorRedirect('Could not reach Amdari Comms to verify sign-in.');
  }
}
