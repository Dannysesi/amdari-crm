import { NextRequest, NextResponse } from 'next/server';
import { aiCallsInternalFetch } from '@/lib/ai-calls/client';
import { requireBiRoute, unreachableResponse } from '@/lib/ai-calls/route-auth';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await requireBiRoute(req, { recording: true });
  if (guard.error) return guard.error;

  const { id } = await context.params;
  try {
    const res = await aiCallsInternalFetch(
      `/internal/calls/${encodeURIComponent(id)}/recording`,
      guard.user.email
    );
    if (!res.ok || !res.body) {
      return NextResponse.json({ detail: 'No recording' }, { status: res.status === 404 ? 404 : 502 });
    }
    return new NextResponse(res.body, {
      status: 200,
      headers: {
        'Content-Type': res.headers.get('content-type') || 'audio/mpeg',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch {
    return unreachableResponse();
  }
}
