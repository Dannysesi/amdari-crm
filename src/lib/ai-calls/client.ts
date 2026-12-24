import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import {
  appendWebhookLog,
  loadCrmSnapshot,
  saveLead,
  type CrmCampaign,
  type CrmLead,
  type CrmSettings,
  type CrmSnapshot,
  type CrmUser,
} from '@/lib/db/crm-store';

export const MAX_SIGNATURE_AGE_SECONDS = 300;
export const MAX_DISPATCH_TRIES = 6;

export function signPayload(secret: string, timestamp: string, rawBody: string | Buffer): string {
  const bodyBuf = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  return crypto
    .createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), bodyBuf]))
    .digest('hex');
}

export function verifySignedRequest(
  secret: string,
  timestampHeader: string | null,
  signatureHeader: string | null,
  rawBody: Buffer,
  nowTs?: number
): { ok: boolean; reason: string } {
  if (!secret) return { ok: false, reason: 'Signing secret not configured' };
  if (!timestampHeader || !signatureHeader) {
    return { ok: false, reason: 'Missing signature headers' };
  }
  const ts = Number.parseInt(timestampHeader.trim(), 10);
  if (!Number.isFinite(ts) || String(ts) !== timestampHeader.trim()) {
    return { ok: false, reason: 'Invalid timestamp header' };
  }
  const current = nowTs ?? Date.now() / 1000;
  if (Math.abs(current - ts) > MAX_SIGNATURE_AGE_SECONDS) {
    return { ok: false, reason: 'Signature timestamp expired' };
  }
  const expected = signPayload(secret, timestampHeader.trim(), rawBody);
  const provided = signatureHeader.trim().toLowerCase();
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'Invalid signature' };
  }
  return { ok: true, reason: 'ok' };
}

export function isDispatchEnabled(): boolean {
  return String(process.env.AI_CALLS_DISPATCH || 'off').trim().toLowerCase() === 'on';
}

export function getAiCallsApiUrl(): string {
  return String(process.env.AI_CALLS_API_URL || '').trim().replace(/\/$/, '');
}

export function getAiCallsInternalKey(): string {
  return String(process.env.AI_CALLS_INTERNAL_KEY || '').trim();
}

export function getAiCallsInboundSecret(): string {
  return String(process.env.AI_CALLS_INBOUND_SECRET || '').trim();
}

export function getAiCallsOutboundSecret(): string {
  return String(process.env.AI_CALLS_OUTBOUND_SECRET || '').trim();
}

export function resolveFormName(lead: CrmLead, campaigns: CrmCampaign[]): string {
  const byCamp = lead.camp6 ? campaigns.find((c) => c.id === lead.camp6) : undefined;
  const raw = byCamp?.n || lead.src || 'enquiry';
  // Clean trailing region suffix like ", EU" so it reads naturally when spoken aloud.
  return raw.replace(/,\s*(EU|NA)$/i, '').trim() || 'enquiry';
}

export function buildLeadPayload(
  lead: CrmLead,
  campaigns: CrmCampaign[],
  eligibleAtOverride?: string
): Record<string, unknown> {
  return {
    leadId: lead.id,
    firstName: lead.first,
    lastName: lead.last || '',
    email: lead.email || '',
    phone: lead.phone || '',
    country: lead.country || '',
    region: lead.region,
    src: lead.src || '',
    formName: resolveFormName(lead, campaigns),
    path: lead.path || '',
    timeline: lead.timeline || '',
    submittedAt: lead.createdD,
    eligibleAt: eligibleAtOverride || lead.released || lead.createdD,
    held: Boolean(lead.held),
    // Strict rule: ONLY explicit false means consent. Missing/undefined/true => true (noConsent).
    noConsent: lead.noConsent === false ? false : true,
    consentWording: lead.consentWording || '',
    consentAt: lead.consentAt || null,
    consentSource: lead.consentSource || '',
  };
}

export function canSeeRecordings(user: CrmUser, settings: CrmSettings): boolean {
  if (settings.rules?.rec === 'all') return true;
  return user.role === 'admin' || user.role === 'cx' || Boolean(user.bi);
}

export function canAccessBi(user: CrmUser): boolean {
  return user.role === 'admin' || Boolean(user.bi);
}

export function sanitizeLeadForUser(
  lead: CrmLead,
  user: CrmUser,
  settings: CrmSettings
): CrmLead {
  if (canSeeRecordings(user, settings)) return lead;
  const copy: CrmLead = { ...lead };
  if (copy.ai) {
    copy.ai = { ...copy.ai, lines: undefined, hasRecording: false };
  }
  if (copy.onb) {
    copy.onb = { ...copy.onb, lines: undefined, hasRecording: false };
  }
  return copy;
}

export function checkOriginAllowed(req: NextRequest): boolean {
  const secFetch = req.headers.get('sec-fetch-site');
  if (secFetch && secFetch !== 'same-origin' && secFetch !== 'none') {
    return false;
  }
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === req.nextUrl.origin;
  } catch {
    return false;
  }
}

export async function aiCallsInternalFetch(
  apiPath: string,
  userEmail: string,
  init?: RequestInit
): Promise<Response> {
  const base = getAiCallsApiUrl();
  const key = getAiCallsInternalKey();
  if (!base || !key) {
    throw new Error('AI Call System is not configured');
  }
  const headers = new Headers(init?.headers);
  headers.set('X-Internal-Api-Key', key);
  headers.set('X-User-Email', userEmail);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(`${base}${apiPath}`, {
    ...init,
    headers,
    cache: 'no-store',
    signal: init?.signal ?? AbortSignal.timeout(10000),
  });
}

export async function sendSignedCrmEvent(
  eventBody: Record<string, unknown>,
  fetcher: typeof fetch = fetch
): Promise<{ status: 'sent' | 'pending' | 'failed'; error?: string }> {
  const base = getAiCallsApiUrl();
  const secret = getAiCallsInboundSecret();
  if (!base || !secret) {
    return { status: 'pending', error: 'AI_CALLS_API_URL or secret not configured' };
  }

  const raw = JSON.stringify(eventBody);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = signPayload(secret, ts, raw);

  try {
    const resp = await fetcher(`${base}/v1/webhooks/crm`, {
      method: 'POST',
      body: raw,
      headers: {
        'Content-Type': 'application/json',
        'X-Timestamp': ts,
        'X-Signature': sig,
      },
      signal: AbortSignal.timeout(10000),
    });
    if (resp.status >= 200 && resp.status < 300) {
      return { status: 'sent' };
    }
    if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
      return { status: 'failed', error: `HTTP ${resp.status}` };
    }
    return { status: 'pending', error: `HTTP ${resp.status}` };
  } catch (err) {
    return {
      status: 'pending',
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function dispatchLeadEvent(
  lead: CrmLead,
  eventBody: Record<string, unknown>,
  fetcher: typeof fetch = fetch
): Promise<CrmLead> {
  const nowIso = new Date().toISOString();
  const event = String(eventBody.event) as
    | 'lead.created'
    | 'payment.confirmed'
    | 'followup.done'
    | 'lead.do_not_call';
  const eventId = String(eventBody.event_id);
  const prevTries = lead.aiDispatch?.eventId === eventId ? lead.aiDispatch.tries : 0;

  const outcome = await sendSignedCrmEvent(eventBody, fetcher);
  const tries = prevTries + 1;
  const finalStatus: 'sent' | 'pending' | 'failed' =
    outcome.status === 'pending' && tries >= MAX_DISPATCH_TRIES ? 'failed' : outcome.status;

  lead.aiDispatch = {
    status: finalStatus,
    eventId,
    event,
    tries,
    lastError: outcome.error,
    updatedAt: nowIso,
    payload: finalStatus === 'pending' ? eventBody : undefined,
  };
  await saveLead(lead);

  await appendWebhookLog({
    id: 'WH-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12),
    d: nowIso,
    way: 'CRM → Calls',
    name: event,
    leadId: lead.id,
    leadName: `${lead.first} ${lead.last}`.trim(),
    source: lead.src,
    res:
      finalStatus === 'sent'
        ? 'Accepted'
        : finalStatus === 'failed'
          ? `Dispatch failed (${outcome.error || 'error'})`
          : `Pending retry (${outcome.error || 'unreachable'})`,
    bad: finalStatus !== 'sent',
  });

  return lead;
}

export async function retryPendingDispatches(
  snap?: CrmSnapshot,
  fetcher: typeof fetch = fetch
): Promise<{ checked: number; sent: number; failed: number }> {
  const state = snap || (await loadCrmSnapshot());
  let checked = 0;
  let sent = 0;
  let failed = 0;

  for (const lead of state.leads) {
    const d = lead.aiDispatch;
    if (!d || d.status !== 'pending' || !d.payload) continue;
    checked += 1;
    const updated = await dispatchLeadEvent(lead, d.payload, fetcher);
    if (updated.aiDispatch?.status === 'sent') sent += 1;
    else if (updated.aiDispatch?.status === 'failed') failed += 1;
  }
  return { checked, sent, failed };
}
