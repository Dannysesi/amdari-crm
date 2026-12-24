import { RetellWebClient } from 'retell-client-js-sdk';

const OUTCOME_TONE = {
  'Highly interested': 'ok',
  Interested: 'ok',
  'Needs more information': 'warm',
  Undecided: 'gr',
  'Asked for a person': 'hot',
  'Callback requested': 'cold',
  'Not interested': 'gr',
  'No answer': 'gr',
  'Wrong number': 'hot',
  'Onboarding explained': 'ok',
  'Needs help': 'hot',
};

const OUTCOME_OPTIONS = [
  'Highly interested',
  'Interested',
  'Needs more information',
  'Undecided',
  'Asked for a person',
  'Callback requested',
  'Not interested',
  'No answer',
  'Wrong number',
];

const STATUS_LABEL = {
  dialing: 'Calling',
  in_call: 'On the phone',
  queued: 'Queued',
  needs_review: 'Needs review',
  blocked: 'Blocked',
  failed: 'Failed',
  cancelled: 'Cancelled',
  done: 'Done',
};

const STATUS_TONE = {
  dialing: 'ok',
  in_call: 'ok',
  queued: 'cold',
  needs_review: 'hot',
  blocked: 'hot',
  failed: 'hot',
  cancelled: 'gr',
  done: 'ok',
};

const KNOW_TOPICS = [
  ['Programmes and Clarity sessions', 'Configurable below', 'warm'],
  ['Onboarding steps', 'Needs approved text', 'warm'],
  ['Fees', 'Passes to a person', 'cold'],
  ['Sponsorship', 'Passes to a person', 'cold'],
  ['Job guarantees', 'Never', 'hot'],
];

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);

const pill = (text, tone) =>
  `<span class="pill ${esc(tone || OUTCOME_TONE[text] || 'gr')}">${esc(text)}</span>`;

const fmtTime = (iso) => {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const fmtDur = (sec) => {
  if (!sec || sec <= 0) return 'None';
  const m = Math.ceil(sec / 60);
  return `${m} min`;
};

const fmtMoney = (v) => (v === null || v === undefined ? '–' : `$${Number(v).toFixed(2)}`);

const typeLabel = (t) =>
  t === 'onboarding'
    ? 'Onboarding call'
    : t === 'callback'
      ? 'Callback'
      : t === 'browser_test'
        ? 'Browser test'
        : 'First call';

export function createBiController({ getBoot, getLeads, getRole, getCanClose, closeBI, toast, modal, mclose }) {
  let tab = 'ov';
  let filterOutcome = '';
  let page = 1;
  let timer = null;
  let active = false;
  let cache = {};
  let callMode = 'simulate';
  let paused = false;
  let pauseReason = '';
  let unreachable = false;
  let browserClient = null;

  function setTab(next) {
    tab = next;
    page = 1;
    void loadAndRender(true);
  }

  function start() {
    active = true;
    stopPolling();
    timer = setInterval(() => {
      if (!active || document.visibilityState !== 'visible') return;
      const el = document.activeElement;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (document.querySelector('.modal')) return;
      void loadAndRender(false);
    }, 5000);
    void loadAndRender(true);
  }

  function stopPolling() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function stop() {
    active = false;
    stopPolling();
    if (browserClient) {
      try {
        browserClient.stopCall();
      } catch {
        // ignore
      }
      browserClient = null;
    }
  }

  async function apiGet(path) {
    const res = await fetch(`/api/ai-calls/${path}`, { cache: 'no-store' });
    if (res.status === 503) {
      unreachable = true;
      return null;
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data && data.unreachable) {
        unreachable = true;
        return null;
      }
      throw new Error(data.detail || data.error || `HTTP ${res.status}`);
    }
    unreachable = false;
    return res.json();
  }

  async function loadAndRender(force) {
    if (!active) return;
    const container = document.getElementById('bi');
    if (!container) return;
    if (!force && document.activeElement && container.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
      return;
    }

    try {
      if (tab === 'ov') {
        const d = await apiGet('overview');
        if (d) {
          cache.ov = d;
          callMode = d.call_mode || callMode;
          paused = Boolean(d.paused);
          pauseReason = d.pause_reason || '';
        }
      } else if (tab === 'calls') {
        const qs = new URLSearchParams({ page: String(page) });
        if (filterOutcome) qs.set('outcome', filterOutcome);
        const [d, ov] = await Promise.all([apiGet(`calls?${qs.toString()}`), apiGet('overview')]);
        if (d) cache.calls = d;
        if (ov) {
          callMode = ov.call_mode || callMode;
          paused = Boolean(ov.paused);
          pauseReason = ov.pause_reason || '';
        }
      } else if (tab === 'q') {
        const d = await apiGet('queue');
        if (d) {
          cache.q = d;
          paused = Boolean(d.paused);
        }
      } else if (tab === 'fu') {
        const d = await apiGet(`followups?page=${page}`);
        if (d) cache.fu = d;
      } else if (tab === 'on') {
        const d = await apiGet(`onboarding?page=${page}`);
        if (d) cache.on = d;
      } else if (tab === 'wh') {
        const d = await apiGet(`events?page=${page}`);
        if (d) cache.wh = d;
      } else if (tab === 'set') {
        const d = await apiGet('settings');
        if (d) {
          cache.set = d;
          callMode = d.call_mode || callMode;
          paused = Boolean(d.paused);
          pauseReason = d.pause_reason || '';
        }
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load AI call data');
    }

    render();
  }

  function tbl(head, rows) {
    if (!rows.length) return '<div class="card muted">Nothing here yet.</div>';
    return `<div class="tw" style="max-height:none"><table><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.join('')}</table></div>`;
  }

  function pager(data) {
    if (!data || !data.page_size) return '';
    const totalPages = Math.max(1, Math.ceil((data.total || 0) / data.page_size));
    if (totalPages <= 1) return '';
    return `<div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px">
      <button class="btn sm line" ${page <= 1 ? 'disabled' : ''} data-bi-page="${page - 1}">Previous</button>
      <span class="muted small">Page ${page} of ${totalPages}</span>
      <button class="btn sm line" ${page >= totalPages ? 'disabled' : ''} data-bi-page="${page + 1}">Next</button>
    </div>`;
  }

  function renderBody() {
    if (unreachable) {
      return '<div class="card" role="alert"><h3 style="margin-top:0">Call system not reachable</h3><p class="muted" style="margin:6px 0 0">The rest of the CRM continues working normally. This view will retry automatically every 5 seconds.</p></div>';
    }

    if (tab === 'ov') {
      const d = cache.ov;
      if (!d) return '<div class="card muted">Loading overview...</div>';
      const k = d.kpis || {};
      const outs = Array.isArray(d.outcomes) ? d.outcomes : [];
      const mx = Math.max(1, ...outs.map((o) => o.count || 0));
      const h = d.health || {};
      const kp = (v, label, sub) =>
        `<div class="kpi" style="cursor:default"><small>${esc(label)}</small><b>${esc(v)}</b><span>${esc(sub || '')}</span></div>`;
      const conn = [
        ['CRM (incoming)', Boolean(h.crm_inbound && h.crm_inbound.last_event_at), h.crm_inbound && h.crm_inbound.last_event_at ? `Last: ${fmtTime(h.crm_inbound.last_event_at)}` : 'No events yet'],
        ['CRM (outgoing)', h.crm_outbound && h.crm_outbound.status === 'connected', !h.crm_outbound || !h.crm_outbound.configured ? 'Not connected' : h.crm_outbound.last_delivered_at ? `Last: ${fmtTime(h.crm_outbound.last_delivered_at)}` : `${h.crm_outbound.pending_count || 0} pending`],
        ['Voice and phone line (Retell, Twilio)', Boolean(!h.paused && h.retell && h.retell.last_event_at), h.paused ? 'Paused' : h.retell && h.retell.last_event_at ? `Last: ${fmtTime(h.retell.last_event_at)}` : 'No Retell events yet'],
        ['Worker', Boolean(h.worker && h.worker.ok), h.worker && h.worker.last_heartbeat_at ? `Heartbeat: ${fmtTime(h.worker.last_heartbeat_at)}` : 'Offline'],
        ['Database', Boolean(h.database && h.database.ok), 'PostgreSQL'],
      ];
      return `<div class="grid g4" style="margin-bottom:18px">
        ${kp(k.calls_made ?? '–', 'Calls made, last 7 days')}
        ${kp(k.connected_pct === null || k.connected_pct === undefined ? '–' : `${k.connected_pct}%`, 'Connected to the right person')}
        ${kp(k.interested_count ?? '–', 'Interested or highly interested')}
        ${kp(k.asked_person_count ?? '–', 'Asked for a person')}
        ${kp(k.avg_connected_minutes === null || k.avg_connected_minutes === undefined ? '–' : `${Number(k.avg_connected_minutes).toFixed(1)} min`, 'Average connected call')}
        ${kp(k.followups_waiting ?? '–', 'Follow-ups waiting')}
        ${kp(fmtMoney(k.cost_per_call_usd), 'Cost per call')}
        ${kp(fmtMoney(k.cost_per_connected_usd), 'Cost per connected call')}
      </div>
      <div class="two">
        <div class="card"><h3>How calls end</h3><p class="sub">Click one to see the calls.</p>
          ${outs.map((o) => `<div class="pp" style="grid-template-columns:180px minmax(0,1fr) 40px;cursor:pointer" data-bi-filter="${esc(o.outcome)}"><span>${esc(o.outcome)}</span><div class="bar2"><i style="width:${((o.count || 0) / mx) * 100}%"></i></div><b>${esc(o.count || 0)}</b></div>`).join('')}
        </div>
        <div class="card"><h3>Connections</h3><p class="sub">Live checks from FastAPI.</p>
          ${conn.map(([name, ok, detail]) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)"><div><div>${esc(name)}</div><small class="muted">${esc(detail)}</small></div>${pill(ok ? 'Working' : detail === 'Not connected' ? 'Not connected' : detail === 'Paused' ? 'Paused' : 'Waiting', ok ? 'ok' : detail === 'Paused' ? 'hot' : 'gr')}</div>`).join('')}
        </div>
      </div>`;
    }

    if (tab === 'calls') {
      const d = cache.calls;
      if (!d) return '<div class="card muted">Loading calls...</div>';
      const items = d.items || [];
      return `<div class="toolbar">
        <select class="field" id="bi-out-filter" aria-label="Outcome">
          <option value="">All outcomes</option>
          ${OUTCOME_OPTIONS.map((o) => `<option value="${esc(o)}" ${o === filterOutcome ? 'selected' : ''}>${esc(o)}</option>`).join('')}
        </select>
        <span class="muted small">${esc(d.total || 0)} calls</span>
      </div>` +
      tbl(
        ['Lead', 'When', 'Length', 'Outcome', 'Summary'],
        items.map((c) => `<tr class="row" data-bi-call="${esc(c.id)}">
          <td><b>${esc(c.lead_name)}</b><br><small class="muted">${esc(c.external_id)} · ${esc(c.source || 'CRM')} · ${esc(c.region)}</small></td>
          <td class="small">${esc(fmtTime(c.ended_at || c.scheduled_at))}</td>
          <td class="small">${esc(fmtDur(c.duration_seconds))}</td>
          <td>${c.outcome ? pill(c.outcome) : pill(STATUS_LABEL[c.status] || c.status, STATUS_TONE[c.status] || 'gr')}</td>
          <td class="small">${esc(c.summary || '–')}</td>
        </tr>`)
      ) +
      pager(d);
    }

    if (tab === 'q') {
      const d = cache.q;
      if (!d) return '<div class="card muted">Loading queue...</div>';
      const activeRows = d.active || [];
      const blockedRows = d.blocked || [];
      const nowMs = Date.now();
      return `<div class="toolbar"><span class="muted small">${esc(d.max_lines || 3)} calls at a time. The rest wait their turn.</span></div>` +
      tbl(
        ['Person', 'Call', 'State', 'When', ''],
        activeRows.map((c) => {
          const isFuture = Date.parse(c.scheduled_at) > nowMs;
          const lbl = d.paused && c.status === 'queued' ? 'Paused' : STATUS_LABEL[c.status] || c.status;
          const tn = d.paused && c.status === 'queued' ? 'hot' : STATUS_TONE[c.status] || 'gr';
          return `<tr>
            <td><b>${esc(c.lead_name)}</b><br><small class="muted">${esc(c.external_id)} · ${esc(c.region)}</small></td>
            <td>${esc(typeLabel(c.type))}</td>
            <td>${pill(lbl, tn)}</td>
            <td class="small">${c.status === 'dialing' || c.status === 'in_call' ? 'Now' : isFuture ? esc(fmtTime(c.scheduled_at)) : 'Next free line'}</td>
            <td>${c.status === 'queued' ? `<button class="btn sm line" data-bi-cancel="${esc(c.id)}">Cancel</button>` : ''}</td>
          </tr>`;
        })
      ) +
      (blockedRows.length
        ? `<h3 style="margin:22px 0 10px">Not called</h3>` +
          tbl(
            ['Person', 'Reason'],
            blockedRows.map((c) => `<tr><td><b>${esc(c.lead_name)}</b><br><small class="muted">${esc(c.external_id)} · ${esc(c.region)}</small></td><td class="small">${esc(c.block_reason || c.summary || 'Blocked')}</td></tr>`)
          )
        : '');
    }

    if (tab === 'fu') {
      const d = cache.fu;
      if (!d) return '<div class="card muted">Loading follow-ups...</div>';
      const items = d.items || [];
      return `<p class="muted">What the call system suggests. Marking done updates the lead and sends <code>followup.done</code> to FastAPI.</p>` +
      tbl(
        ['Lead', 'Outcome', 'Suggested next step', 'Phone', 'Followed up'],
        items.map((c) => `<tr>
          <td><b>${esc(c.lead_name)}</b><br><small class="muted">${esc(c.external_id)} · ${esc(c.region)}</small></td>
          <td>${c.outcome ? pill(c.outcome) : pill(c.status)}</td>
          <td class="small">${esc(c.next_step)}</td>
          <td class="small">${c.phone_e164 ? `<a href="tel:${esc(c.phone_e164)}">${esc(c.phone_e164)}</a>` : '–'}</td>
          <td>${c.followed_up_at ? pill('Yes', 'ok') : `<button class="btn sm line" data-bi-followup="${esc(c.id)}">Mark done</button>`}</td>
        </tr>`)
      ) +
      pager(d);
    }

    if (tab === 'on') {
      const d = cache.on;
      if (!d) return '<div class="card muted">Loading onboarding calls...</div>';
      const items = d.items || [];
      return `<p class="muted">These calls start only after a confirmed payment event from the CRM.</p>` +
      tbl(
        ['Intern', 'When', 'Outcome', 'Summary'],
        items.map((c) => `<tr class="row" data-bi-call="${esc(c.id)}">
          <td><b>${esc(c.lead_name)}</b><br><small class="muted">${esc(c.programme || 'Programme')}</small></td>
          <td class="small">${esc(fmtTime(c.ended_at || c.scheduled_at))}</td>
          <td>${c.outcome ? pill(c.outcome) : pill(c.status)}</td>
          <td class="small">${esc(c.summary || '–')}</td>
        </tr>`)
      ) +
      pager(d);
    }

    if (tab === 'wh') {
      const d = cache.wh;
      const boot = getBoot();
      const hooks = (boot && boot.webhooks) || [];
      const failedDispatches = (getLeads() || []).filter((l) => l.aiDispatch && l.aiDispatch.status === 'failed');
      const zapCard = boot && boot.zapier
        ? `<div class="zap-card"><h3>Live Zapier Ingestion Endpoint</h3><p class="sub" style="margin:4px 0 6px">Events supported: <code>form.submitted</code>, <code>booking.created</code>, <code>payment.confirmed</code>, <code>checkout.abandoned</code>. AI call results arrive on <code>/api/webhooks/ai-calls</code>.</p><div class="zap-url"><b>POST</b> ${esc(boot.zapier.endpoint)} &nbsp;&middot;&nbsp; Header: <code>x-zapier-secret</code></div></div>`
        : '';
      const failedHtml = failedDispatches.length
        ? `<h3 style="margin:18px 0 10px">Failed AI dispatches</h3>` +
          tbl(
            ['Lead', 'Event', 'Tries', 'Error'],
            failedDispatches.map((l) => `<tr><td><b>${esc(l.first)} ${esc(l.last)}</b><br><small class="muted">${esc(l.id)}</small></td><td><code>${esc(l.aiDispatch.event)}</code></td><td>${esc(l.aiDispatch.tries)}</td><td class="small">${esc(l.aiDispatch.lastError || 'Failed')}</td></tr>`)
          )
        : '';
      const crmHooksHtml = `<h3 style="margin:18px 0 10px">CRM webhook log</h3>` +
        tbl(
          ['Time', 'From and to', 'Event', 'Lead', 'Result'],
          hooks.slice(0, 50).map((h) => `<tr><td class="small">${esc(fmtTime(h.d))}</td><td class="small">${esc(h.way)}</td><td><code>${esc(h.name)}</code></td><td class="small">${esc(h.leadName)} ${esc(h.leadId)}</td><td class="small" ${h.bad ? 'style="color:var(--hot-fg)"' : ''}>${esc(h.res)}</td></tr>`)
        );
      const apiEvents = d && d.items ? d.items : [];
      const apiEventsHtml = `<h3 style="margin:22px 0 10px">AI Call System event log</h3>` +
        tbl(
          ['Time', 'From and to', 'Event', 'Person', 'Result'],
          apiEvents.map((e) => `<tr><td class="small">${esc(fmtTime(e.created_at))}</td><td class="small">${esc(e.direction)}</td><td><code>${esc(e.name)}</code></td><td class="small">${esc(e.person || '–')}</td><td class="small">${e.is_problem ? pill(e.result, 'hot') : esc(e.result)}</td></tr>`)
        ) +
        pager(d);
      return zapCard + failedHtml + crmHooksHtml + apiEventsHtml;
    }

    if (tab === 'set') {
      const s = cache.set;
      if (!s) return '<div class="card muted">Loading settings...</div>';
      const countries = ['GB', 'IE', 'NG', 'US', 'CA'];
      const enabled = new Set(s.enabled_countries || []);
      const progInfo = s.programme_info || {};
      const sessions = Array.isArray(s.upcoming_sessions) ? s.upcoming_sessions : [];
      const nowMs = Date.now();
      return `<div class="two">
        <form class="card" id="bi-set-form">
          <h3>Calling rules</h3>
          <label class="small muted" style="display:block;margin:12px 0">Calls at the same time
            <select class="field" name="max_lines" style="width:100%">
              ${[1, 3, 5, 10].map((n) => `<option value="${n}" ${Number(s.max_lines) === n ? 'selected' : ''}>${n}</option>`).join('')}
            </select>
          </label>
          <label class="small muted" style="display:block;margin:12px 0">US and Canada calls start (Nigerian time)
            <select class="field" name="na_start" style="width:100%">
              ${['17:00', '18:00'].map((t) => `<option value="${t}" ${s.na_start === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </label>
          <label class="small muted" style="display:block;margin:12px 0">Enabled countries (live mode)
            <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:6px">
              ${countries.map((c) => `<label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" name="country" value="${c}" ${enabled.has(c) ? 'checked' : ''}>${c}</label>`).join('')}
            </div>
          </label>
          <label class="small muted" style="display:block;margin:12px 0">Opening line ({name} fills in automatically; must include AI and recorded)
            <textarea class="field" name="opening_line" style="width:100%;min-height:80px">${esc(s.opening_line || '')}</textarea>
          </label>
          <label class="small muted" style="display:block;margin:12px 0">Programme information (JSON object: programme name → approved text)
            <textarea class="field" name="programme_info" style="width:100%;min-height:90px;font-family:monospace;font-size:12.5px">${esc(JSON.stringify(progInfo, null, 2))}</textarea>
          </label>
          <label class="small muted" style="display:block;margin:12px 0">Upcoming sessions (JSON array of { title, start_at, label }; past sessions are never sent to the agent)
            <textarea class="field" name="upcoming_sessions" style="width:100%;min-height:90px;font-family:monospace;font-size:12.5px">${esc(JSON.stringify(sessions, null, 2))}</textarea>
          </label>
          ${sessions.length ? `<div class="small muted" style="margin-bottom:10px">Future sessions active: ${sessions.filter((x) => Date.parse(x.start_at) > nowMs).length} of ${sessions.length}</div>` : ''}
          <p class="small muted">UK and Europe calls run ${esc(s.eu_start)} to ${esc(s.eu_end)} Nigerian time. Every call also requires 09:00–20:00 in every timezone mapped to the phone number. The US and Canada stay switched off until Amdari's lawyer approves the consent wording.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
            <button class="btn" type="submit">Save settings</button>
            ${callMode !== 'live' ? '<button class="btn line" type="button" id="bi-browser-test-btn">Test in browser</button>' : ''}
          </div>
        </form>
        <div class="card">
          <h3>What it may talk about</h3>
          <div style="height:8px"></div>
          ${KNOW_TOPICS.map(([topic, lbl, tone]) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--line)"><span>${esc(topic)}</span>${pill(lbl, tone)}</div>`).join('')}
        </div>
      </div>`;
    }

    return '';
  }

  async function openCallModal(callId) {
    try {
      const c = await apiGet(`calls/${encodeURIComponent(callId)}`);
      if (!c) {
        toast('Call system not reachable');
        return;
      }
      const lines = Array.isArray(c.transcript) ? c.transcript : [];
      const recHtml = c.has_recording
        ? `<div style="margin:12px 0"><audio controls preload="none" style="width:100%" src="/api/ai-calls/calls/${encodeURIComponent(c.id)}/recording"></audio></div>`
        : '<p class="muted small" style="margin:10px 0">No recording</p>';
      const transHtml = lines.length
        ? `<div class="script">${lines.map((l) => (l.speaker ? `<b>${esc(l.speaker)}</b>  ` : '') + esc(l.text)).join('\n')}</div>`
        : '<p class="muted small">No transcript recorded.</p>';
      modal(
        `<h3>${esc(typeLabel(c.type))}: ${esc(c.lead_name)}</h3>
        <p style="margin:0 0 10px">${c.outcome ? pill(c.outcome) : pill(STATUS_LABEL[c.status] || c.status)} <span class="muted">${esc(fmtTime(c.ended_at || c.scheduled_at))}${c.duration_seconds ? `, ${esc(fmtDur(c.duration_seconds))}` : ''}${c.cost_usd !== null ? `, ${esc(fmtMoney(c.cost_usd))}` : ''}</span></p>
        <p>${esc(c.summary || '')}</p>
        <p class="small"><b>Next step:</b> ${esc(c.next_step || '–')}</p>
        ${recHtml}
        ${transHtml}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          ${c.status === 'done' && c.type !== 'browser_test' ? `<button class="btn line" id="bi-resend-crm" data-id="${esc(c.id)}">Send again to CRM</button>` : ''}
          <button class="btn line" onclick="mclose()">Close</button>
        </div>`
      );
      const rs = document.getElementById('bi-resend-crm');
      if (rs) {
        rs.onclick = async () => {
          const r = await fetch(`/api/ai-calls/calls/${encodeURIComponent(c.id)}/resend-to-crm`, { method: 'POST' });
          toast(r.ok ? 'Queued resend to CRM' : 'Could not resend to CRM');
        };
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load call');
    }
  }

  function openBrowserTestModal() {
    modal(`<h3>Test in browser</h3>
      <p class="muted small" style="margin-top:-4px">Runs a real Retell call in your browser without dialling a phone number. Excluded from KPIs and CRM sync.</p>
      <div class="toolbar" style="box-shadow:none;flex-direction:column;align-items:stretch;gap:10px">
        <select class="field" id="bt-agent"><option value="admissions">Admissions (Tobi)</option><option value="onboarding">Onboarding</option></select>
        <input class="field" id="bt-name" value="Ada" placeholder="First name">
        <input class="field" id="bt-form" value="Clarity Session" placeholder="Form name">
        <input class="field" id="bt-prog" value="Data Analytics" placeholder="Programme">
      </div>
      <div id="bt-status" class="small muted" style="margin:10px 0">Ready</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" id="bt-start">Start browser call</button>
        <button class="btn line" id="bt-hang" disabled>Hang up</button>
        <button class="btn line" id="bt-close">Close</button>
      </div>`);
    const statusEl = document.getElementById('bt-status');
    const startBtn = document.getElementById('bt-start');
    const hangBtn = document.getElementById('bt-hang');
    const closeBtn = document.getElementById('bt-close');

    if (closeBtn) {
      closeBtn.onclick = () => {
        if (browserClient) {
          browserClient.stopCall();
          browserClient = null;
        }
        mclose();
      };
    }
    if (hangBtn) {
      hangBtn.onclick = () => {
        if (browserClient) {
          browserClient.stopCall();
          browserClient = null;
        }
        if (statusEl) statusEl.textContent = 'Ended';
        hangBtn.disabled = true;
      };
    }
    if (startBtn) {
      startBtn.onclick = async () => {
        if (statusEl) statusEl.textContent = 'Connecting...';
        startBtn.disabled = true;
        try {
          const res = await fetch('/api/ai-calls/browser-test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              agent: document.getElementById('bt-agent').value,
              first_name: document.getElementById('bt-name').value,
              form_name: document.getElementById('bt-form').value,
              programme: document.getElementById('bt-prog').value,
            }),
          });
          const data = await res.json();
          if (!res.ok || !data.access_token) {
            throw new Error(data.detail || data.error || 'Could not start browser call');
          }
          browserClient = new RetellWebClient();
          browserClient.on('call_started', () => {
            if (statusEl) statusEl.textContent = 'On the call';
            if (hangBtn) hangBtn.disabled = false;
          });
          browserClient.on('call_ended', () => {
            if (statusEl) statusEl.textContent = 'Ended. Transcript arrives in a few seconds.';
            if (hangBtn) hangBtn.disabled = true;
            startBtn.disabled = false;
          });
          browserClient.on('error', () => {
            if (statusEl) statusEl.textContent = 'Voice connection error';
            startBtn.disabled = false;
          });
          await browserClient.startCall({
            accessToken: data.access_token,
            callId: data.provider_call_id,
            transport: data.transport,
            iceServers: data.ice_servers,
          });
        } catch (err) {
          if (statusEl) statusEl.textContent = err instanceof Error ? err.message : 'Failed';
          startBtn.disabled = false;
        }
      };
    }
  }

  function bindHandlers(el) {
    el.querySelectorAll('[data-bi-tab]').forEach((btn) => {
      btn.onclick = () => setTab(btn.getAttribute('data-bi-tab'));
    });
    el.querySelectorAll('[data-bi-page]').forEach((btn) => {
      btn.onclick = () => {
        page = Math.max(1, Number(btn.getAttribute('data-bi-page')) || 1);
        void loadAndRender(true);
      };
    });
    el.querySelectorAll('[data-bi-filter]').forEach((row) => {
      row.onclick = () => {
        filterOutcome = row.getAttribute('data-bi-filter') || '';
        setTab('calls');
      };
    });
    el.querySelectorAll('[data-bi-call]').forEach((row) => {
      row.onclick = () => void openCallModal(row.getAttribute('data-bi-call'));
    });
    el.querySelectorAll('[data-bi-cancel]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.getAttribute('data-bi-cancel');
        const r = await fetch(`/api/ai-calls/calls/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
        toast(r.ok ? 'Call cancelled' : 'Could not cancel call');
        void loadAndRender(true);
      };
    });
    el.querySelectorAll('[data-bi-followup]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.getAttribute('data-bi-followup');
        const r = await fetch(`/api/ai-calls/calls/${encodeURIComponent(id)}/follow-up`, { method: 'POST' });
        toast(r.ok ? 'Marked as followed up' : 'Could not mark followed up');
        void loadAndRender(true);
      };
    });

    const outFilter = el.querySelector('#bi-out-filter');
    if (outFilter) {
      outFilter.onchange = () => {
        filterOutcome = outFilter.value;
        page = 1;
        void loadAndRender(true);
      };
    }

    const pauseBtn = el.querySelector('#bi-pause-btn');
    if (pauseBtn) {
      pauseBtn.onclick = async () => {
        const endpoint = paused ? '/api/ai-calls/resume' : '/api/ai-calls/pause';
        const r = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: paused ? undefined : JSON.stringify({ reason: 'Paused from CRM' }),
        });
        toast(r.ok ? (paused ? 'Calls resumed' : 'Calls paused') : 'Action failed');
        void loadAndRender(true);
      };
    }

    const backBtn = el.querySelector('#bi-back-btn');
    if (backBtn) backBtn.onclick = () => closeBI();

    const btBtn = el.querySelector('#bi-browser-test-btn');
    if (btBtn) btBtn.onclick = () => openBrowserTestModal();

    const setForm = el.querySelector('#bi-set-form');
    if (setForm) {
      setForm.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(setForm);
        const opening = String(fd.get('opening_line') || '').trim();
        if (!opening.includes('{name}') || !opening.toLowerCase().includes('ai') || !opening.toLowerCase().includes('recorded')) {
          toast('Opening line must include {name}, AI, and recorded');
          return;
        }
        let programmeInfo = {};
        let upcomingSessions = [];
        try {
          programmeInfo = JSON.parse(String(fd.get('programme_info') || '{}'));
          upcomingSessions = JSON.parse(String(fd.get('upcoming_sessions') || '[]'));
        } catch {
          toast('Programme info and upcoming sessions must be valid JSON');
          return;
        }
        const countries = [...setForm.querySelectorAll('input[name="country"]:checked')].map((x) => x.value);
        const r = await fetch('/api/ai-calls/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            max_lines: Number(fd.get('max_lines')),
            na_start: `${fd.get('na_start')}:00`,
            enabled_countries: countries,
            opening_line: opening,
            programme_info: programmeInfo,
            upcoming_sessions: upcomingSessions,
          }),
        });
        if (r.ok) {
          cache.set = await r.json();
          toast('Settings saved');
        } else {
          const err = await r.json().catch(() => ({}));
          toast(err.detail || 'Could not save settings');
        }
      };
    }
  }

  function render() {
    const el = document.getElementById('bi');
    if (!el) return;
    const tabs = [
      ['ov', 'Overview'],
      ['calls', 'Calls'],
      ['q', 'Queue'],
      ['fu', 'Follow-ups'],
      ['on', 'Onboarding'],
      ['wh', 'Webhooks'],
      ['set', 'Setup'],
    ];
    const modeBadge = `<span class="pill ${callMode === 'live' ? 'ok' : callMode === 'test' ? 'cold' : 'warm'}" style="margin-left:8px;text-transform:uppercase;font-size:11px">${esc(callMode)}</span>`;
    const banner = paused
      ? `<div class="card" role="alert" style="background:var(--hot-bg,#fde8e6);color:var(--hot-fg,#b3261e);border:1px solid var(--hot-fg,#b3261e);margin-bottom:14px"><b>Calls paused:</b> ${esc(pauseReason || 'No new calls are going out.')}</div>`
      : '';

    el.innerHTML = `<header class="bih">
      <div class="who2"><div><b style="font:700 18px var(--display)">Amdari Call System${modeBadge}</b><br><small>BI and AI team · Powered by Retell &amp; Twilio</small></div></div>
      <div class="sp" style="flex:1"></div>
      <button class="btn sm ${paused ? 'ok' : 'line'}" id="bi-pause-btn">${paused ? 'Resume calls' : 'Pause calls'}</button>
      ${getRole() === 'bi' ? '' : '<button class="btn sm" id="bi-back-btn">Back to the CRM</button>'}
      <div class="who" id="who2"></div>
    </header>
    <div class="bim">
      ${banner}
      <div class="seg" style="margin-bottom:18px;flex-wrap:wrap">
        ${tabs.map(([k, lbl]) => `<button class="${k === tab ? 'on' : ''}" data-bi-tab="${k}">${esc(lbl)}</button>`).join('')}
      </div>
      ${renderBody()}
    </div>`;

    bindHandlers(el);
    if (getCanClose) getCanClose();
  }

  return { start, stop, render, setTab, openCallModal };
}
