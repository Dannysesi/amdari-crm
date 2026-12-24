import { NextRequest, NextResponse } from 'next/server';
import { aiCallsInternalFetch } from '@/lib/ai-calls/client';
import {
  proxyJsonResponse,
  requireBiRoute,
  unreachableResponse,
} from '@/lib/ai-calls/route-auth';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string; action: string }> }
) {
  const guard = await requireBiRoute(req, { mutate: true });
  if (guard.error) return guard.error;

  const { id, action } = await context.params;
  if (!['cancel', 'resend-to-crm', 'follow-up'].includes(action)) {
    return NextResponse.json({ detail: 'Not found' }, { status: 404 });
  }

  try {
    const res = await aiCallsInternalFetch(
      `/internal/calls/${encodeURIComponent(id)}/${action}`,
      guard.user.email,
      { method: 'POST' }
    );
    return proxyJsonResponse(res);
  } catch {
    return unreachableResponse();
  }
}
