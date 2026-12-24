import { NextRequest, NextResponse } from 'next/server';
import { sanitizeLeadForUser } from '@/lib/ai-calls/client';
import { getSignedInCrmSession } from '@/lib/auth/session';
import { loadCrmSnapshot } from '@/lib/db/crm-store';

export async function GET(req: NextRequest) {
  const session = await getSignedInCrmSession();
  if (!session) {
    return NextResponse.json({ ok: false, needsSignIn: true }, { status: 401 });
  }

  const snap = await loadCrmSnapshot();
  const me =
    snap.users.find((u) => u.active && u.id === session.userId) ||
    snap.users.find((u) => u.active && u.commsMemberId === session.commsMemberId) ||
    snap.users.find((u) => u.active && u.email.toLowerCase() === session.email.toLowerCase());

  if (!me) {
    return NextResponse.json({ ok: false, needsSignIn: true }, { status: 401 });
  }

  const isSuper = me.role === 'admin' || me.role === 'cx' || Boolean(me.manage);

  return NextResponse.json({
    ok: true,
    backend: snap.backend,
    me,
    users: snap.users.filter((u) => u.active),
    leads: snap.leads.map((l) => sanitizeLeadForUser(l, me, snap.settings)),
    webhooks: isSuper || me.bi ? snap.webhooks : [],
    campaigns: snap.campaigns,
    settings: snap.settings,
    zapier: isSuper || me.bi
      ? {
          endpoint: `${req.nextUrl.origin}/api/webhooks/zapier`,
          configured: Boolean(process.env.ZAPIER_WEBHOOK_SECRET),
        }
      : null,
  });
}
