import { NextResponse } from 'next/server';
import { isFirebaseConfigured } from '@/lib/firebase/admin';
import { loadCrmSnapshot } from '@/lib/db/crm-store';

export async function GET() {
  try {
    const snap = await loadCrmSnapshot();
    return NextResponse.json({
      ok: true,
      app: 'amdari-crm',
      backend: snap.backend,
      firebaseConfigured: isFirebaseConfigured(),
      ssoConfigured: Boolean(process.env.AMDARI_COMMS_URL),
      zapierConfigured: Boolean(process.env.ZAPIER_WEBHOOK_SECRET),
      counts: {
        users: snap.users.length,
        leads: snap.leads.length,
        webhooks: snap.webhooks.length,
        campaigns: snap.campaigns.length,
      },
    });
  } catch (err) {
    console.error('CRM health check failed:', err);
    return NextResponse.json({ ok: false, error: 'Health check failed' }, { status: 500 });
  }
}
