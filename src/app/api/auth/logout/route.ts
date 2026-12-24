import { NextResponse } from 'next/server';
import { CRM_SESSION_COOKIE } from '@/lib/auth/session';

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(CRM_SESSION_COOKIE);
  return res;
}
