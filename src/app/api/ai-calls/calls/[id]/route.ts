import { NextRequest, NextResponse } from 'next/server';
import { aiCallsInternalFetch, canSeeRecordings } from '@/lib/ai-calls/client';
import { requireBiRoute, unreachableResponse } from '@/lib/ai-calls/route-auth';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await requireBiRoute(req);
  if (guard.error) return guard.error;

  const { id } = await context.params;
  try {
    const res = await aiCallsInternalFetch(
      `/internal/calls/${encodeURIComponent(id)}`,
      guard.user.email
    );
    if (!res.ok) {
      const txt = await res.text();
      return NextResponse.json({ detail: txt || 'Call not found' }, { status: res.status });
    }
    const data = (await res.json()) as Record<string, unknown>;
    if (!canSeeRecordings(guard.user, guard.snap.settings)) {
      data.transcript = null;
      data.has_recording = false;
    }
    return NextResponse.json(data);
  } catch {
    return unreachableResponse();
  }
}
