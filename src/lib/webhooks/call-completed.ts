import crypto from 'node:crypto';
import {
  appendWebhookLog,
  loadCrmSnapshot,
  saveLead,
  type CrmAiCall,
  type CrmLead,
  type CrmSnapshot,
} from '@/lib/db/crm-store';

function normPhone(raw: unknown): string {
  return String(raw || '').replace(/[^\d]/g, '');
}

function normEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

function findLead(
  leads: CrmLead[],
  leadId: string,
  email: string,
  phone: string
): CrmLead | null {
  if (leadId) {
    const byId = leads.find((l) => l.id === leadId);
    if (byId) return byId;
  }
  const em = normEmail(email);
  if (em) {
    const byEmail = leads.find((l) => normEmail(l.email) === em);
    if (byEmail) return byEmail;
  }
  const ph = normPhone(phone);
  if (ph.length >= 7) {
    const byPhone = leads.find((l) => {
      const lp = l.phoneNorm || normPhone(l.phone);
      return lp.length >= 7 && (lp === ph || lp.endsWith(ph.slice(-9)) || ph.endsWith(lp.slice(-9)));
    });
    if (byPhone) return byPhone;
  }
  return null;
}

export async function applyCallCompleted(
  rawPayload: Record<string, unknown>,
  snap?: CrmSnapshot
): Promise<{
  ok: boolean;
  action: 'updated' | 'duplicate_ignored' | 'older_ignored' | 'lead_not_found';
  leadId?: string;
}> {
  const state = snap || (await loadCrmSnapshot());
  const eventId = String(rawPayload.event_id || '').trim();
  const leadId = String(rawPayload.leadId || rawPayload.lead_id || '').trim();
  const email = String(rawPayload.email || '').trim();
  const phone = String(rawPayload.phone || '').trim();
  const nowIso = new Date().toISOString();
  const hookId = 'WH-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);

  const lead = findLead(state.leads, leadId, email, phone);
  if (!lead) {
    await appendWebhookLog({
      id: hookId,
      d: nowIso,
      way: 'Calls → CRM',
      name: 'call.completed',
      leadId,
      leadName: leadId || 'Unknown lead',
      res: 'Lead not found',
      bad: true,
    });
    return { ok: false, action: 'lead_not_found' };
  }

  // 1. Dedupe by event_id: must NOT add a second timeline entry or restart Hot Lead timer.
  const seen = Array.isArray(lead.aiEventIds) ? lead.aiEventIds : [];
  if (eventId && seen.includes(eventId)) {
    return { ok: true, action: 'duplicate_ignored', leadId: lead.id };
  }

  const callType: 'First call' | 'Onboarding call' =
    String(rawPayload.callType || '').trim() === 'Onboarding call'
      ? 'Onboarding call'
      : 'First call';
  const calledAt = String(rawPayload.calledAt || nowIso).trim();
  const existingCall: CrmAiCall | null | undefined =
    callType === 'Onboarding call' ? lead.onb : lead.ai;

  // 2. Ignore an older result than the one already stored, while still logging it.
  const incomingMs = Date.parse(calledAt);
  const existingMs = existingCall?.t ? Date.parse(existingCall.t) : NaN;
  if (!Number.isNaN(incomingMs) && !Number.isNaN(existingMs) && incomingMs < existingMs) {
    if (eventId) lead.aiEventIds = [...seen, eventId].slice(-50);
    await saveLead(lead);
    await appendWebhookLog({
      id: hookId,
      d: nowIso,
      way: 'Calls → CRM',
      name: 'call.completed',
      leadId: lead.id,
      leadName: `${lead.first} ${lead.last}`.trim(),
      res: 'Ignored (older call timestamp)',
    });
    return { ok: true, action: 'older_ignored', leadId: lead.id };
  }

  const out = String(rawPayload.outcome || '').trim();
  const sum = String(rawPayload.summary || out).trim();
  const worry = String(rawPayload.worry || '').trim();
  const dur = Number(rawPayload.duration ?? 0) || 0;
  const doNotCall = Boolean(rawPayload.doNotCall) || /Not interested/i.test(out);
  const callbackAt = rawPayload.callbackAt ? String(rawPayload.callbackAt) : null;
  const hasRecording = Boolean(rawPayload.hasRecording);
  const lines = Array.isArray(rawPayload.transcript)
    ? (rawPayload.transcript as Array<[string, string]>)
    : undefined;

  const aiRecord: CrmAiCall = {
    type: callType,
    callId: rawPayload.callId ? String(rawPayload.callId) : undefined,
    eventId: eventId || undefined,
    n: Number(rawPayload.attempt || 1) || 1,
    st: 'Done',
    out,
    sum,
    worry,
    dur,
    t: Number.isNaN(incomingMs) ? nowIso : new Date(incomingMs).toISOString(),
    hasRecording,
    doNotCall,
    callbackAt,
    lines,
  };

  if (callType === 'Onboarding call') {
    lead.onb = aiRecord;
  } else {
    lead.ai = aiRecord;
  }

  // Set Do Not Contact for EITHER call type without echoing lead.do_not_call back to FastAPI.
  if (doNotCall) {
    lead.callStatus = 'Do Not Contact';
  }
  if (/Wrong number/i.test(out)) {
    lead.badNo = true;
  }
  if (callType === 'First call' && /Highly|person/i.test(out) && !lead.hotAt) {
    lead.hotAt = nowIso;
  }

  if (eventId) {
    lead.aiEventIds = [...seen, eventId].slice(-50);
  }
  lead.lastD = nowIso;
  lead.events.push({
    d: nowIso,
    who: callType === 'Onboarding call' ? 'Onboarding call (AI)' : 'AI call',
    txt: `${out}${dur ? `, ${dur} min` : ''}. ${sum}`,
    cls: /No answer|Wrong|Needs help/i.test(out) ? 'x' : '',
  });

  await saveLead(lead);
  await appendWebhookLog({
    id: hookId,
    d: nowIso,
    way: 'Calls → CRM',
    name: 'call.completed',
    leadId: lead.id,
    leadName: `${lead.first} ${lead.last}`.trim(),
    source: callType,
    res: out,
    bad: /Wrong|Needs help/i.test(out),
  });

  return { ok: true, action: 'updated', leadId: lead.id };
}
