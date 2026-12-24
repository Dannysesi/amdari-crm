import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { processZapierWebhook } from '@/lib/webhooks/zapier';

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export async function POST(req: NextRequest) {
  const expected = String(process.env.ZAPIER_WEBHOOK_SECRET || '').trim();
  if (!expected) {
    return NextResponse.json(
      { ok: false, error: 'ZAPIER_WEBHOOK_SECRET is not configured on Amdari CRM.' },
      { status: 500 }
    );
  }

  const authHeader = req.headers.get('authorization') || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const headerSecret = (req.headers.get('x-zapier-secret') || '').trim();
  const querySecret = (req.nextUrl.searchParams.get('secret') || '').trim();
  const provided = bearer || headerSecret || querySecret;

  if (!provided || !safeEqual(provided, expected)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized webhook secret.' }, { status: 401 });
  }

  try {
    const raw = (await req.json()) as unknown;
    const items = Array.isArray(raw) ? raw : [raw];
    const results = [];

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const res = await processZapierWebhook(item as Record<string, unknown>);
      results.push({
        event: res.event,
        action: res.action,
        leadId: res.lead.id,
        stageHint: res.lead.paidD ? 'Enrolled' : res.lead.held ? 'Held' : 'Active',
      });
    }

    return NextResponse.json({ ok: true, processed: results.length, results });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid webhook payload or internal error.';
    if (msg.includes('call.completed')) {
      return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    }
    console.error('Zapier webhook processing error:', err);
    return NextResponse.json(
      { ok: false, error: 'Invalid webhook payload or internal error.' },
      { status: 400 }
    );
  }
}
