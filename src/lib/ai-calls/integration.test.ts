import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLeadPayload,
  canSeeRecordings,
  sanitizeLeadForUser,
  signPayload,
  verifySignedRequest,
} from './client';
import type { CrmLead, CrmSettings, CrmUser } from '@/lib/db/crm-store';

test('HMAC signature matches docs/CRM_WEBHOOK.md test vector', () => {
  const sig = signPayload('test-secret', '1700000000', '{"event":"ping"}');
  assert.equal(sig, 'cd7e71ba36756efbc3413b1b978c6d70974f1afd9b6de4693a6d0fc5937eb6f9');
  const nowTs = 1700000010;
  assert.equal(
    verifySignedRequest('test-secret', '1700000000', sig, Buffer.from('{"event":"ping"}'), nowTs).ok,
    true
  );
  assert.equal(
    verifySignedRequest('test-secret', '1700000000', 'bad', Buffer.from('{"event":"ping"}'), nowTs).ok,
    false
  );
  assert.equal(
    verifySignedRequest('test-secret', '1700000000', sig, Buffer.from('{"event":"ping"}'), nowTs + 600).ok,
    false
  );
});

test('missing or empty noConsent counts as no consent', () => {
  const baseLead = {
    id: 'L-TEST1',
    first: 'Ada',
    last: 'Marsh',
    email: 'ada@example.com',
    phone: '+442079460123',
    src: 'Job Lab',
    region: 'EU',
    country: 'GB',
    comment: '',
    ba: '',
    caller: '',
    calendly: '',
    attendance: '',
    callStatus: '',
    path: 'Data Analytics',
    visa: '',
    earn: '',
    timeline: '',
    intent: '',
    pay: '',
    createdD: '2026-12-24T12:00:00Z',
    clarityD: null,
    callD: null,
    h: 1,
    emailMin: 3,
    opened: false,
    clicked: false,
    events: [],
    cc: '',
    ea: '',
    tag: '',
    promise: null,
    paidD: null,
    lastD: '2026-12-24T12:00:00Z',
    wa: {},
  } as CrmLead;

  assert.equal(buildLeadPayload(baseLead, []).noConsent, true);
  assert.equal(buildLeadPayload({ ...baseLead, noConsent: true }, []).noConsent, true);
  assert.equal(buildLeadPayload({ ...baseLead, noConsent: false }, []).noConsent, false);
});

test('sanitizeLeadForUser respects RULES.rec === admin', () => {
  const settings = {
    targets: {},
    rules: { att: 'ea', weekly: true, rec: 'admin', base26: null },
    library: [],
    rrPtr: { EU: 0, NA: 0 },
    seqn: 0,
  } as CrmSettings;

  const ba: CrmUser = { id: 'u1', email: 'ba@amdari.io', name: 'BA', role: 'ba', title: 'BA', active: true };
  const admin: CrmUser = { id: 'u2', email: 'a@amdari.io', name: 'Admin', role: 'admin', bi: true, title: 'Admin', active: true };

  const lead = {
    id: 'L-1',
    ai: {
      type: 'First call',
      st: 'Done',
      t: '2026-12-24T12:00:00Z',
      out: 'Interested',
      hasRecording: true,
      lines: [['Amdari', 'Secret transcript']],
    },
  } as CrmLead;

  assert.equal(canSeeRecordings(ba, settings), false);
  const forBa = sanitizeLeadForUser(lead, ba, settings);
  assert.equal(forBa.ai?.lines, undefined);
  assert.equal(forBa.ai?.hasRecording, false);

  assert.equal(canSeeRecordings(admin, settings), true);
  const forAdmin = sanitizeLeadForUser(lead, admin, settings);
  assert.deepEqual(forAdmin.ai?.lines, [['Amdari', 'Secret transcript']]);
  assert.equal(forAdmin.ai?.hasRecording, true);
});
