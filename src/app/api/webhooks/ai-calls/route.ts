import { NextRequest, NextResponse } from 'next/server';
import { getAiCallsOutboundSecret, verifySignedRequest } from '@/lib/ai-calls/client';
import { applyCallCompleted } from '@/lib/webhooks/call-completed';

export async function POST(req: NextRequest) {
  const rawBuf = Buffer.from(await req.arrayBuffer());
  const check = verifySignedRequest(
    getAiCallsOutboundSecret(),
    req.headers.get('x-timestamp'),
    req.headers.get('x-signature'),
    rawBuf
  );
  if (!check.ok) {
    return NextResponse.json({ ok: false, error: check.reason }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBuf.toString('utf8')) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  if (payload.event !== 'call.completed') {
    return NextResponse.json({ ok: false, error: 'Unsupported event' }, { status: 422 });
  }

  const res = await applyCallCompleted(payload);
  if (res.action === 'lead_not_found') {
    return NextResponse.json(res, { status: 404 });
  }
  return NextResponse.json(res, { status: 200 });
}
