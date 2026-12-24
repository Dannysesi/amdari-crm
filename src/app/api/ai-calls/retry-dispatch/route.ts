import { NextRequest, NextResponse } from 'next/server';
import {
  getAiCallsOutboundSecret,
  retryPendingDispatches,
  verifySignedRequest,
} from '@/lib/ai-calls/client';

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

  const result = await retryPendingDispatches();
  return NextResponse.json({ ok: true, ...result });
}
