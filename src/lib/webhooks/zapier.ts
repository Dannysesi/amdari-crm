import crypto from 'node:crypto';
import {
  buildLeadPayload,
  dispatchLeadEvent,
  isDispatchEnabled,
} from '@/lib/ai-calls/client';
import {
  appendWebhookLog,
  loadCrmSnapshot,
  saveLead,
  saveSettings,
  type CrmLead,
  type CrmSnapshot,
  type CrmUser,
} from '@/lib/db/crm-store';

export function normPhone(raw: unknown): string {
  return String(raw || '').replace(/[^\d]/g, '');
}

export function normEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

function pickStr(obj: Record<string, unknown>, keys: string[], fallback = ''): string {
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      return String(v).trim();
    }
  }
  return fallback;
}

function inferRegion(payload: Record<string, unknown>, phone: string): 'EU' | 'NA' {
  const raw = pickStr(payload, ['region', 'Region', 'territory']).toUpperCase();
  if (raw === 'NA' || raw.includes('NORTH AMERICA') || raw === 'US' || raw === 'CA') return 'NA';
  if (raw === 'EU' || raw.includes('UK') || raw.includes('EUROPE')) return 'EU';
  const country = pickStr(payload, ['country', 'Country', 'location']).toLowerCase();
  if (/united states|usa|\bus\b|canada|\bca\b/.test(country)) return 'NA';
  const digits = normPhone(phone);
  if (digits.length === 11 && digits.startsWith('1')) return 'NA';
  return 'EU';
}

function splitName(payload: Record<string, unknown>): { first: string; last: string } {
  const first = pickStr(payload, ['first', 'firstName', 'first_name', 'First Name']);
  const last = pickStr(payload, ['last', 'lastName', 'last_name', 'Last Name']);
  if (first || last) {
    return { first: first || 'Lead', last: last || '' };
  }
  const full = pickStr(payload, ['fullName', 'full_name', 'name', 'Name', 'lead_name'], 'New Lead');
  const parts = full.split(/\s+/);
  return {
    first: parts[0] || 'New',
    last: parts.slice(1).join(' '),
  };
}

function dueByWorkingHours(created: Date): Date {
  const x = new Date(created.getTime());
  const h = x.getHours();
  if (h >= 12 && h < 21) {
    const d = new Date(x.getTime() + 2 * 36e5);
    if (d.getHours() >= 21 || d.getHours() < 12) {
      const over = d.getHours() >= 21 ? d.getHours() - 21 + d.getMinutes() / 60 : 0;
      const next = new Date(x);
      next.setDate(next.getDate() + 1);
      next.setHours(12 + Math.floor(over), Math.round((over % 1) * 60), 0, 0);
      return next;
    }
    return d;
  }
  if (h >= 21) x.setDate(x.getDate() + 1);
  x.setHours(14, 0, 0, 0);
  return x;
}

function thirdMonday(y: number, m: number): Date {
  const d = new Date(y, m, 1);
  return new Date(y, m, 15 + ((8 - d.getDay()) % 7));
}

function freeWeekEnd(now: Date): Date {
  const y = now.getFullYear();
  const m = now.getMonth();
  let start = thirdMonday(y, m);
  let end = new Date(start.getTime() + 4 * 864e5);
  end.setHours(21, 0, 0, 0);
  if (now > end) {
    const nm = m === 11 ? 0 : m + 1;
    const ny = m === 11 ? y + 1 : y;
    start = thirdMonday(ny, nm);
    end = new Date(start.getTime() + 4 * 864e5);
    end.setHours(21, 0, 0, 0);
  }
  return end;
}

function callerOf(users: CrmUser[], region: 'EU' | 'NA'): string {
  const explicit = users.find((u) => u.active && u.caller && u.region === region);
  if (explicit) return explicit.name;
  return region === 'NA' ? 'Miracle' : 'Alex';
}

function pickCC(users: CrmUser[], leads: CrmLead[], region: 'EU' | 'NA', sessionDateIso: string): CrmUser | null {
  const pool = users.filter((u) => u.active && u.role === 'cc' && u.region === region);
  if (!pool.length) return null;
  const dayKey = sessionDateIso.slice(0, 10);
  const scored = pool.map((u) => ({
    u,
    cnt: leads.filter((l) => l.cc === u.name && l.clarityD && l.clarityD.slice(0, 10) === dayKey).length,
  }));
  scored.sort((a, b) => a.cnt - b.cnt);
  return scored[0].u;
}

function normalizeSource(raw: string): string {
  const s = raw.toLowerCase();
  if (/free\s*intern|1\s*week/.test(s)) return '1 Week Free Internship';
  if (/calendly/.test(s)) return 'Clarity Calendly';
  if (/clarity|facebook|meta|fb/.test(s)) return 'Clarity FB';
  if (/job\s*lab|saturday/.test(s)) return 'Job Lab';
  if (/tech\s*career/.test(s)) return 'Tech Career';
  if (/webinar|session/.test(s)) return 'Session attendee';
  if (/organic|website/.test(s)) return 'Organic';
  return raw || 'Clarity FB';
}

function detectEventType(payload: Record<string, unknown>): string {
  const explicit = pickStr(payload, ['event', 'event_type', 'eventType', 'type']).toLowerCase();
  if (explicit) return explicit;
  if (payload.amountPaid !== undefined || payload.paymentStatus || payload.product || payload.paidAt) {
    return /abandon/i.test(String(payload.paymentStatus || payload.status || ''))
      ? 'checkout.abandoned'
      : 'payment.confirmed';
  }
  if (payload.callOutcome || payload.aiOutcome || payload.transcript) return 'call.completed';
  if (payload.clarityDate || payload.calendlyTime || payload.scheduledAt) return 'booking.created';
  return 'form.submitted';
}

function findMatchingLead(leads: CrmLead[], email: string, phone: string, explicitId: string): CrmLead | null {
  if (explicitId) {
    const byId = leads.find((l) => l.id === explicitId);
    if (byId) return byId;
  }
  const em = normEmail(email);
  if (em && !em.includes('***')) {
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

export async function processZapierWebhook(
  rawPayload: Record<string, unknown>,
  snap?: CrmSnapshot
): Promise<{
  ok: boolean;
  event: string;
  action: string;
  lead: CrmLead;
}> {
  const state = snap || (await loadCrmSnapshot());
  const event = detectEventType(rawPayload);
  const now = new Date();
  const nowIso = now.toISOString();

  const { first, last } = splitName(rawPayload);
  const email = pickStr(rawPayload, ['email', 'Email', 'lead_email']);
  const phone = pickStr(rawPayload, ['phone', 'Phone', 'phoneNumber', 'phone_number', 'whatsapp']);
  const explicitId = pickStr(rawPayload, ['leadId', 'lead_id', 'id']);
  const region = inferRegion(rawPayload, phone);
  const src = normalizeSource(pickStr(rawPayload, ['source', 'src', 'formName', 'form_name', 'Source'], 'Clarity FB'));

  let lead = findMatchingLead(state.leads, email, phone, explicitId);
  const hookId = 'WH-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);

  if (event === 'call.completed') {
    throw new Error('call.completed is no longer accepted on /api/webhooks/zapier. Use /api/webhooks/ai-calls.');
  }

  if (event === 'booking.created' || event === 'calendly.booked' || event === 'booking.rescheduled') {
    if (!lead) {
      const createdRes = await processZapierWebhook({ ...rawPayload, event: 'form.submitted', src: 'Clarity Calendly' }, state);
      lead = createdRes.lead;
    }
    const rawWhen = pickStr(rawPayload, ['clarityDate', 'calendlyTime', 'scheduledAt', 'start_time'], new Date(now.getTime() + 864e5).toISOString());
    const bookedIso = Number.isNaN(Date.parse(rawWhen)) ? new Date(now.getTime() + 864e5).toISOString() : new Date(rawWhen).toISOString();
    const ccName = pickStr(rawPayload, ['cc', 'consultant']);
    let ccUser = ccName
      ? state.users.find((u) => u.role === 'cc' && u.name.toLowerCase() === ccName.toLowerCase()) || null
      : null;
    if (!ccUser && !lead.cc) {
      ccUser = pickCC(state.users, state.leads, lead.region, bookedIso);
    }
    if (ccUser) {
      lead.cc = ccUser.name;
      if (ccUser.ea) lead.ea = ccUser.ea;
    }
    if (!lead.caller) lead.caller = callerOf(state.users, lead.region);
    lead.clarityD = bookedIso;
    if (!lead.firstC) lead.firstC = bookedIso;
    lead.calendly = 'on';
    lead.attendance = '';
    lead.rebooked = null;
    lead.conf = '';
    lead.lastD = nowIso;
    lead.events.push({
      d: nowIso,
      who: 'Calendly (Zapier)',
      txt: `Clarity booked for ${bookedIso.slice(0, 16).replace('T', ' ')}${lead.cc ? ' with ' + lead.cc : ''}`,
      cls: 'g',
    });

    await saveLead(lead);
    await appendWebhookLog({
      id: hookId,
      d: nowIso,
      way: 'Zapier → CRM',
      name: event,
      leadId: lead.id,
      leadName: `${lead.first} ${lead.last}`.trim(),
      source: 'Calendly',
      res: `Booked with ${lead.cc || 'consultant'}`,
    });
    return { ok: true, event, action: 'booking_updated', lead };
  }

  if (event === 'payment.confirmed' || event === 'checkout.abandoned') {
    if (!lead) {
      const createdRes = await processZapierWebhook({ ...rawPayload, event: 'form.submitted' }, state);
      lead = createdRes.lead;
    }
    const product = pickStr(rawPayload, ['product'], 'Career Accelerator');
    const prog = pickStr(rawPayload, ['programme', 'prog', 'program'], lead.path || 'Data Analytics Internship');
    const cur = (pickStr(rawPayload, ['currency', 'cur']) === '$' || lead.region === 'NA') ? '$' : '£';
    const tot = Number(rawPayload.totalAmount ?? rawPayload.tot ?? rawPayload.amount ?? 600) || 600;
    const isAbandoned = event === 'checkout.abandoned';
    const amt = isAbandoned ? 0 : Number(rawPayload.amountPaid ?? rawPayload.amt ?? rawPayload.amount ?? tot) || tot;
    const out = Math.max(0, tot - amt);
    const instCount = Number(rawPayload.instalments ?? rawPayload.n ?? (out > 0.01 ? 4 : 1)) || 1;
    const planLabel = instCount > 1 ? `${instCount} instalments` : 'One-time payment';
    const cohort = pickStr(rawPayload, ['cohort'], 'Next Cohort (' + (lead.region === 'NA' ? 'NA' : 'UK') + ')');

    if (isAbandoned) {
      lead.cart = { d: nowIso };
      lead.lastD = nowIso;
      lead.events.push({
        d: nowIso,
        who: 'Zapier (Checkout)',
        txt: `Started checkout for ${product} and left before paying`,
        cls: 'x',
      });
      await saveLead(lead);
      await appendWebhookLog({
        id: hookId,
        d: nowIso,
        way: 'Zapier → CRM',
        name: 'checkout.abandoned',
        leadId: lead.id,
        leadName: `${lead.first} ${lead.last}`.trim(),
        source: 'Checkout',
        res: `${product} (${cur}${tot})`,
        bad: true,
      });
      return { ok: true, event, action: 'checkout_abandoned', lead };
    }

    lead.sale = {
      product,
      prog,
      plan: planLabel,
      cohort,
      tot,
      amt,
      out,
      gender: pickStr(rawPayload, ['gender']),
      disc: pickStr(rawPayload, ['discovery', 'disc'], lead.discovery || src),
      infl: pickStr(rawPayload, ['influence', 'infl']),
      sess: pickStr(rawPayload, ['sessionOfInfluence', 'sess'], lead.cc ? `Clarity with ${lead.cc}` : ''),
      ref: pickStr(rawPayload, ['referrer', 'ref']),
      status: 'Completed payment',
      loc: lead.country,
      crm: 1,
      arr: Array.from({ length: instCount }, () => Math.round((tot / instCount) * 100) / 100),
    };
    lead.money = { tot, amt, out, n: instCount, plan: planLabel, cur };
    lead.paidD = pickStr(rawPayload, ['paidAt', 'paidD'], nowIso);
    lead.pay = 'Paid';
    lead.promise = null;
    lead.cart = null;
    if (out > 0.01) {
      const nextDue = new Date(now);
      nextDue.setMonth(nextDue.getMonth() + 1);
      lead.balance = nextDue.toISOString();
    } else {
      lead.balance = null;
    }
    if (!lead.ea) lead.ea = lead.region === 'NA' ? 'Taiwo' : 'Rita';
    lead.deal = {
      ba: lead.baWas || lead.ba,
      cc: lead.clarityD && lead.paidD >= lead.clarityD ? lead.cc : '',
      ea: lead.ea,
      caller: lead.caller || callerOf(state.users, lead.region),
      clarity: lead.clarityD && lead.paidD >= lead.clarityD ? lead.clarityD : null,
      landed: lead.createdD,
      paid: lead.paidD,
      ai: Boolean(lead.ai && lead.ai.st === 'Done'),
      up: 0,
    };
    lead.lastD = nowIso;
    lead.events.push({
      d: nowIso,
      who: 'Zapier (Payment)',
      txt: `Payment confirmed: ${product} (${cur}${amt} of ${cur}${tot}). Handed to Participant Support`,
      cls: 'g',
    });

    const payId = pickStr(rawPayload, ['paymentId', 'payment_id', 'stripePaymentId'], `pay-${lead.id}-${Date.now()}`);
    const payEventId = `${payId}:payment`;
    const payBody: Record<string, unknown> = {
      event: 'payment.confirmed',
      event_id: payEventId,
      occurred_at: nowIso,
      payment: {
        payment_id: payId,
        status: 'successful',
        amount_minor: Math.round(amt * 100),
        currency: cur === '$' ? 'USD' : 'GBP',
        paid_at: lead.paidD,
      },
      lead: buildLeadPayload(lead, state.campaigns),
    };
    if (isDispatchEnabled()) {
      lead.aiDispatch = {
        status: 'pending',
        eventId: payEventId,
        event: 'payment.confirmed',
        tries: 0,
        updatedAt: nowIso,
        payload: payBody,
      };
    } else {
      lead.aiDispatch = {
        status: 'skipped',
        eventId: payEventId,
        event: 'payment.confirmed',
        tries: 0,
        updatedAt: nowIso,
      };
    }

    await saveLead(lead);
    if (isDispatchEnabled()) {
      void dispatchLeadEvent(lead, payBody).catch(() => undefined);
    }
    await appendWebhookLog({
      id: hookId,
      d: nowIso,
      way: 'Zapier → CRM',
      name: 'payment.confirmed',
      leadId: lead.id,
      leadName: `${lead.first} ${lead.last}`.trim(),
      source: 'Payment',
      res: `${product} · ${cur}${amt}`,
    });
    return { ok: true, event, action: 'payment_confirmed', lead };
  }

  // Default: form.submitted / lead.created — deduplicate returning leads cleanly
  if (lead) {
    const patchPath = pickStr(rawPayload, ['careerPath', 'path', 'Career Path']);
    const patchVisa = pickStr(rawPayload, ['visa', 'sponsorship']);
    const patchTimeline = pickStr(rawPayload, ['timeline']);
    const patchEarn = pickStr(rawPayload, ['earn', 'affordability']);
    const patchComment = pickStr(rawPayload, ['comment', 'notes', 'challenge']);
    const patchCountry = pickStr(rawPayload, ['country', 'Country']);

    if (patchPath && !lead.path) lead.path = patchPath;
    if (patchVisa && !lead.visa) lead.visa = patchVisa;
    if (patchTimeline && !lead.timeline) lead.timeline = patchTimeline;
    if (patchEarn && !lead.earn) lead.earn = patchEarn;
    if (patchCountry && !lead.country) lead.country = patchCountry;
    if (patchComment) {
      lead.comment = lead.comment ? `${lead.comment} | ${patchComment}` : patchComment;
    }
    if (phone && !lead.phone) {
      lead.phone = phone;
      lead.phoneNorm = normPhone(phone);
    }
    lead.lastD = nowIso;
    lead.events.push({
      d: nowIso,
      who: 'Zapier → CRM',
      txt: `Filled in a repeat form (${src}). Matched and merged onto ${lead.id}`,
    });

    await saveLead(lead);
    await appendWebhookLog({
      id: hookId,
      d: nowIso,
      way: 'Zapier → CRM',
      name: 'form.submitted',
      leadId: lead.id,
      leadName: `${lead.first} ${lead.last}`.trim(),
      source: src,
      res: `Matched existing lead (${lead.id})`,
    });
    return { ok: true, event, action: 'merged_existing', lead };
  }

  // Brand-new lead from Zapier
  const baPool = state.users.filter((u) => u.active && u.role === 'ba' && u.region === region);
  const ptr = state.settings.rrPtr[region] || 0;
  const assignedBa = baPool.length ? baPool[ptr % baPool.length].name : '';
  const isFreeWeek = src === '1 Week Free Internship';
  const isCalendly = src === 'Clarity Calendly';
  const rawConsent = rawPayload.consent ?? rawPayload.callConsent;
  const hasExplicitConsent =
    rawConsent === true ||
    ['true', 'yes', '1'].includes(String(rawConsent ?? '').trim().toLowerCase());
  const noConsent = !hasExplicitConsent;
  const consentWording = pickStr(rawPayload, ['consentWording', 'consent_wording']);
  const consentAt = pickStr(rawPayload, ['consentAt', 'consent_at']);
  const consentSource = pickStr(rawPayload, ['consentSource', 'consent_source']);

  const id = 'L-' + crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const heldUntil = isFreeWeek ? freeWeekEnd(now).toISOString() : null;
  const due = !isFreeWeek ? dueByWorkingHours(now).toISOString() : null;

  let ccName = '';
  let eaName = '';
  let callerName = '';
  let clarityIso: string | null = null;

  if (isCalendly) {
    const rawClarity = pickStr(rawPayload, ['clarityDate', 'calendlyTime', 'scheduledAt'], new Date(now.getTime() + 864e5).toISOString());
    clarityIso = Number.isNaN(Date.parse(rawClarity))
      ? new Date(now.getTime() + 864e5).toISOString()
      : new Date(rawClarity).toISOString();
    const ccUser = pickCC(state.users, state.leads, region, clarityIso);
    if (ccUser) {
      ccName = ccUser.name;
      eaName = ccUser.ea || (region === 'NA' ? 'Taiwo' : 'Rita');
    }
    callerName = callerOf(state.users, region);
  }

  const interestList = Array.isArray(rawPayload.interests)
    ? rawPayload.interests.map(String)
    : pickStr(rawPayload, ['interests', 'helpWith'])
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  const newLead: CrmLead = {
    id,
    first,
    last,
    email,
    phone,
    phoneNorm: normPhone(phone),
    src,
    region,
    country: pickStr(rawPayload, ['country', 'Country']),
    comment: pickStr(rawPayload, ['comment', 'notes']),
    ba: isFreeWeek ? '' : assignedBa,
    caller: callerName,
    calendly: isCalendly ? 'on' : src === 'Clarity FB' ? 'not' : '',
    attendance: '',
    callStatus: '',
    path: pickStr(rawPayload, ['careerPath', 'path', 'Career Path']),
    visa: pickStr(rawPayload, ['visa', 'sponsorship']),
    earn: pickStr(rawPayload, ['earn', 'affordability']),
    timeline: pickStr(rawPayload, ['timeline']),
    intent: pickStr(rawPayload, ['intent', 'interest']),
    reason: pickStr(rawPayload, ['reason']),
    knowledge: pickStr(rawPayload, ['knowledge']),
    discovery: pickStr(rawPayload, ['discovery', 'campaign']),
    challenge: pickStr(rawPayload, ['challenge', 'help']),
    int: interestList,
    pay: '',
    createdD: nowIso,
    clarityD: clarityIso,
    firstC: clarityIso,
    callD: null,
    due,
    held: heldUntil,
    told: 1,
    h: Math.floor(Math.random() * 1e6),
    emailMin: 3,
    opened: false,
    clicked: false,
    events: [
      {
        d: nowIso,
        who: 'Zapier → CRM',
        txt: isFreeWeek
          ? `Landed from 1 Week Free Internship. On hold for Ummi until ${heldUntil?.slice(0, 10)}`
          : isCalendly
            ? `Booked Clarity via Calendly for ${clarityIso?.slice(0, 16).replace('T', ' ')} with ${ccName}`
            : `New lead assigned to ${assignedBa || 'team'} (round robin ${region})`,
        cls: 'g',
      },
    ],
    cc: ccName,
    ea: eaName,
    tag: '',
    promise: null,
    paidD: null,
    lastD: nowIso,
    wa: {},
    noConsent,
    consentWording: consentWording || undefined,
    consentAt: consentAt || undefined,
    consentSource: consentSource || undefined,
  };

  if (!isFreeWeek && baPool.length) {
    state.settings.rrPtr[region] = ptr + 1;
    await saveSettings(state.settings);
  }

  const matchedCamp = state.campaigns
    .filter((c) => c.src === src && c.reg === region && c.on)
    .pop();
  if (matchedCamp) newLead.camp6 = matchedCamp.id;

  const firstEventId = `${newLead.id}:first`;
  let dispatchBody: Record<string, unknown> | null = null;
  if (!isFreeWeek) {
    if (isDispatchEnabled()) {
      dispatchBody = {
        event: 'lead.created',
        event_id: firstEventId,
        occurred_at: nowIso,
        lead: buildLeadPayload(newLead, state.campaigns, nowIso),
      };
      newLead.aiDispatch = {
        status: 'pending',
        eventId: firstEventId,
        event: 'lead.created',
        tries: 0,
        updatedAt: nowIso,
        payload: dispatchBody,
      };
    } else {
      newLead.aiDispatch = {
        status: 'skipped',
        eventId: firstEventId,
        event: 'lead.created',
        tries: 0,
        updatedAt: nowIso,
      };
    }
  }

  await saveLead(newLead);
  if (dispatchBody) {
    void dispatchLeadEvent(newLead, dispatchBody).catch(() => undefined);
  }
  await appendWebhookLog({
    id: hookId,
    d: nowIso,
    way: 'Zapier → CRM',
    name: 'form.submitted',
    leadId: newLead.id,
    leadName: `${newLead.first} ${newLead.last}`.trim(),
    source: src,
    res: isFreeWeek
      ? 'Held for Free Internship (Ummi)'
      : `Assigned to ${assignedBa || 'round robin'} (${region})`,
  });

  return { ok: true, event, action: 'created', lead: newLead };
}
