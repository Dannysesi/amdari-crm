import { NextRequest, NextResponse } from 'next/server';
import {
  canAccessBi,
  canSeeRecordings,
  checkOriginAllowed,
} from '@/lib/ai-calls/client';
import { getSignedInCrmSession } from '@/lib/auth/session';
import { loadCrmSnapshot, type CrmSnapshot, type CrmUser } from '@/lib/db/crm-store';

export async function requireBiRoute(
  req: NextRequest,
  options?: { mutate?: boolean; recording?: boolean }
): Promise<
  | { user: CrmUser; snap: CrmSnapshot; error?: undefined }
  | { user?: undefined; snap?: undefined; error: NextResponse }
> {
  if (options?.mutate && !checkOriginAllowed(req)) {
    return {
      error: NextResponse.json({ ok: false, error: 'Cross-site request blocked' }, { status: 403 }),
    };
  }

  const session = await getSignedInCrmSession();
  if (!session) {
    return { error: NextResponse.json({ ok: false, needsSignIn: true }, { status: 401 }) };
  }

  const snap = await loadCrmSnapshot();
  const user =
    snap.users.find((u) => u.active && u.id === session.userId) ||
    snap.users.find((u) => u.active && u.commsMemberId === session.commsMemberId) ||
    snap.users.find((u) => u.active && u.email.toLowerCase() === session.email.toLowerCase());

  if (!user) {
    return { error: NextResponse.json({ ok: false, needsSignIn: true }, { status: 401 }) };
  }

  if (!canAccessBi(user)) {
    return {
      error: NextResponse.json({ ok: false, error: 'Forbidden: BI or admin role required' }, { status: 403 }),
    };
  }

  if (options?.recording && !canSeeRecordings(user, snap.settings)) {
    return {
      error: NextResponse.json({ ok: false, error: 'Forbidden: recording access restricted' }, { status: 403 }),
    };
  }

  return { user, snap };
}

export async function proxyJsonResponse(res: Response): Promise<NextResponse> {
  const text = await res.text();
  try {
    const data = JSON.parse(text) as unknown;
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ detail: text || `API error ${res.status}` }, { status: res.status });
  }
}

export function unreachableResponse(): NextResponse {
  return NextResponse.json(
    { ok: false, unreachable: true, detail: 'Call system not reachable' },
    { status: 503 }
  );
}
