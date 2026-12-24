import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  buildLeadPayload,
  checkOriginAllowed,
  dispatchLeadEvent,
  isDispatchEnabled,
} from '@/lib/ai-calls/client';
import { getSignedInCrmSession } from '@/lib/auth/session';
import {
  appendWebhookLog,
  deleteLead,
  deleteUser,
  loadCrmSnapshot,
  saveCampaign,
  saveLead,
  saveLeadsBatch,
  saveSettings,
  saveUser,
  type CrmCampaign,
  type CrmLead,
  type CrmRole,
  type CrmUser,
} from '@/lib/db/crm-store';
import { processZapierWebhook } from '@/lib/webhooks/zapier';

export async function POST(req: NextRequest) {
  if (!checkOriginAllowed(req)) {
    return NextResponse.json({ ok: false, error: 'Cross-site request blocked.' }, { status: 403 });
  }
  const session = await getSignedInCrmSession();
  if (!session) {
    return NextResponse.json({ ok: false, needsSignIn: true }, { status: 401 });
  }

  const snap = await loadCrmSnapshot();
  const me =
    snap.users.find((u) => u.active && u.id === session.userId) ||
    snap.users.find((u) => u.active && u.commsMemberId === session.commsMemberId);

  if (!me) {
    return NextResponse.json({ ok: false, needsSignIn: true }, { status: 401 });
  }

  const isAdmin = me.role === 'admin' || me.role === 'cx' || Boolean(me.manage);

  try {
    const body = (await req.json()) as { action?: string; payload?: Record<string, unknown> };
    const action = String(body?.action || '');
    const payload = body?.payload || {};

    if (action === 'saveLead') {
      const lead = payload.lead as CrmLead | undefined;
      if (!lead || !lead.id) {
        return NextResponse.json({ ok: false, error: 'Missing lead.' }, { status: 400 });
      }
      const prev = snap.leads.find((x) => x.id === lead.id);
      const nowIso = new Date().toISOString();
      const eventsToDispatch: Array<Record<string, unknown>> = [];

      if (prev && isDispatchEnabled()) {
        // Held lead released: eligibleAt is release time so it is not blocked as "Old lead".
        if (prev.held && !lead.held) {
          const eligibleAt = lead.released || nowIso;
          lead.released = eligibleAt;
          const evId = `${lead.id}:released`;
          const body = {
            event: 'lead.created',
            event_id: evId,
            occurred_at: nowIso,
            lead: buildLeadPayload(lead, snap.campaigns, eligibleAt),
          };
          lead.aiDispatch = {
            status: 'pending',
            eventId: evId,
            event: 'lead.created',
            tries: 0,
            updatedAt: nowIso,
            payload: body,
          };
          eventsToDispatch.push(body);
        }

        // Manual "Do Not Contact" set in CRM (never fired when set by AI call.completed).
        if (prev.callStatus !== 'Do Not Contact' && lead.callStatus === 'Do Not Contact') {
          const evId = `${lead.id}:dnc:${Date.now()}`;
          eventsToDispatch.push({
            event: 'lead.do_not_call',
            event_id: evId,
            occurred_at: nowIso,
            leadId: lead.id,
          });
        }

        // Advisor marked followed up in CRM.
        if (!prev.callD && lead.callD) {
          const evId = `${lead.id}:followup:${Date.now()}`;
          eventsToDispatch.push({
            event: 'followup.done',
            event_id: evId,
            occurred_at: nowIso,
            leadId: lead.id,
            advisor: me.email,
          });
        }
      }

      await saveLead(lead);
      for (const body of eventsToDispatch) {
        void dispatchLeadEvent(lead, body).catch(() => undefined);
      }
      return NextResponse.json({ ok: true, lead });
    }

    if (action === 'saveLeads') {
      const leads = Array.isArray(payload.leads) ? (payload.leads as CrmLead[]) : [];
      await saveLeadsBatch(leads);
      return NextResponse.json({ ok: true, count: leads.length });
    }

    if (action === 'mergeLeads') {
      const keep = payload.keep as CrmLead | undefined;
      const dropId = String(payload.dropId || '');
      if (!keep || !keep.id || !dropId) {
        return NextResponse.json({ ok: false, error: 'Missing merge targets.' }, { status: 400 });
      }
      await saveLead(keep);
      await deleteLead(dropId);
      return NextResponse.json({ ok: true });
    }

    if (action === 'zapierIngest') {
      if (!isAdmin && !me.bi) {
        return NextResponse.json({ ok: false, error: 'Only admins and BI can trigger test leads.' }, { status: 403 });
      }
      const res = await processZapierWebhook(payload, snap);
      return NextResponse.json(res);
    }

    if (action === 'logWebhook') {
      await appendWebhookLog({
        id: 'WH-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12),
        d: new Date().toISOString(),
        way: String(payload.way || 'CRM'),
        name: String(payload.name || 'event'),
        leadId: String(payload.leadId || ''),
        leadName: String(payload.leadName || ''),
        source: String(payload.source || ''),
        res: String(payload.res || ''),
        bad: Boolean(payload.bad),
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'addUser') {
      if (!isAdmin) {
        return NextResponse.json({ ok: false, error: 'Only Super Admins can manage people.' }, { status: 403 });
      }
      const name = String(payload.name || '').trim();
      const email = String(payload.email || '').trim().toLowerCase();
      const role = String(payload.role || 'ba') as CrmRole;
      const region = String(payload.region || '') as 'EU' | 'NA' | '';
      const ea = String(payload.ea || '').trim();
      const title = String(payload.title || '').trim();

      if (!name || !email) {
        return NextResponse.json({ ok: false, error: 'Name and Comms work email are required.' }, { status: 400 });
      }

      const user: CrmUser = {
        id: 'u-' + crypto.randomUUID().replace(/-/g, '').slice(0, 8),
        email,
        name,
        role,
        region,
        ea,
        bi: role === 'bi' || role === 'admin',
        manage: role === 'admin' || role === 'cx',
        caller: role === 'alex',
        title: title || role.toUpperCase(),
        active: true,
      };
      await saveUser(user);
      return NextResponse.json({ ok: true, user });
    }

    if (action === 'removeUserAndTransfer') {
      if (!isAdmin) {
        return NextResponse.json({ ok: false, error: 'Only Super Admins can remove people.' }, { status: 403 });
      }
      const fromId = String(payload.fromId || '');
      const toId = String(payload.toId || '');
      const fromU = snap.users.find((u) => u.id === fromId);
      const toU = snap.users.find((u) => u.id === toId);
      if (!fromU || !toU || fromU.id === toU.id) {
        return NextResponse.json({ ok: false, error: 'Choose valid source and target users.' }, { status: 400 });
      }
      const field = fromU.role === 'ba' ? 'ba' : fromU.role === 'ea' ? 'ea' : 'cc';
      const touched: CrmLead[] = [];
      const nowIso = new Date().toISOString();
      for (const l of snap.leads) {
        if (l[field] === fromU.name) {
          l[field] = toU.name;
          l.lastD = nowIso;
          l.events.push({
            d: nowIso,
            who: 'CRM',
            txt: `Transferred from ${fromU.name} to ${toU.name}`,
          });
          touched.push(l);
        }
      }
      await saveLeadsBatch(touched);
      await deleteUser(fromU.id);
      return NextResponse.json({ ok: true, moved: touched.length });
    }

    if (action === 'saveCampaign') {
      if (!isAdmin && !me.bi) {
        return NextResponse.json({ ok: false, error: 'Not allowed.' }, { status: 403 });
      }
      const camp = payload.campaign as CrmCampaign | undefined;
      if (!camp || !camp.id) {
        return NextResponse.json({ ok: false, error: 'Missing campaign.' }, { status: 400 });
      }
      await saveCampaign(camp);
      return NextResponse.json({ ok: true, campaign: camp });
    }

    if (action === 'saveSettings') {
      if (!isAdmin) {
        return NextResponse.json({ ok: false, error: 'Only Super Admins can change CRM rules and targets.' }, { status: 403 });
      }
      const next = {
        ...snap.settings,
        ...(payload.settings as Partial<typeof snap.settings>),
      };
      await saveSettings(next);
      return NextResponse.json({ ok: true, settings: next });
    }

    return NextResponse.json({ ok: false, error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err) {
    console.error('CRM action error:', err);
    return NextResponse.json({ ok: false, error: 'Could not save CRM change.' }, { status: 500 });
  }
}
