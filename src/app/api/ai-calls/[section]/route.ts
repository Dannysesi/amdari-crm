import { NextRequest, NextResponse } from 'next/server';
import { aiCallsInternalFetch } from '@/lib/ai-calls/client';
import {
  proxyJsonResponse,
  requireBiRoute,
  unreachableResponse,
} from '@/lib/ai-calls/route-auth';

const ALLOWED_GET = new Set([
  'overview',
  'calls',
  'queue',
  'followups',
  'onboarding',
  'events',
  'settings',
  'health',
]);

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ section: string }> }
) {
  const guard = await requireBiRoute(req);
  if (guard.error) return guard.error;

  const { section } = await context.params;
  if (!ALLOWED_GET.has(section)) {
    return NextResponse.json({ detail: 'Not found' }, { status: 404 });
  }

  const query = req.nextUrl.searchParams.toString();
  const path = query ? `/internal/${section}?${query}` : `/internal/${section}`;
  try {
    const res = await aiCallsInternalFetch(path, guard.user.email);
    return proxyJsonResponse(res);
  } catch {
    return unreachableResponse();
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ section: string }> }
) {
  const guard = await requireBiRoute(req, { mutate: true });
  if (guard.error) return guard.error;

  const { section } = await context.params;
  if (!['pause', 'resume', 'browser-test'].includes(section)) {
    return NextResponse.json({ detail: 'Not found' }, { status: 404 });
  }

  const body = (await req.text()) || undefined;
  try {
    const res = await aiCallsInternalFetch(`/internal/${section}`, guard.user.email, {
      method: 'POST',
      body,
    });
    return proxyJsonResponse(res);
  } catch {
    return unreachableResponse();
  }
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ section: string }> }
) {
  const guard = await requireBiRoute(req, { mutate: true });
  if (guard.error) return guard.error;

  const { section } = await context.params;
  if (section !== 'settings') {
    return NextResponse.json({ detail: 'Not found' }, { status: 404 });
  }

  const body = await req.text();
  try {
    const res = await aiCallsInternalFetch('/internal/settings', guard.user.email, {
      method: 'PUT',
      body,
    });
    return proxyJsonResponse(res);
  } catch {
    return unreachableResponse();
  }
}
