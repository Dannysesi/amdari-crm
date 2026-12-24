import fs from 'node:fs/promises';
import path from 'node:path';
import { getAdminFirestore, isFirebaseConfigured } from '@/lib/firebase/admin';

export type CrmRole =
  | 'admin'
  | 'cx'
  | 'ba'
  | 'ea'
  | 'cc'
  | 'alex'
  | 'cm'
  | 'ps'
  | 'fin'
  | 'bi';

export interface CrmUser {
  id: string;
  commsMemberId?: string;
  email: string;
  name: string;
  role: CrmRole;
  region?: 'EU' | 'NA' | '';
  caller?: boolean;
  ea?: string;
  bi?: boolean;
  manage?: boolean;
  title: string;
  active: boolean;
  thumb?: string;
}

export interface CrmLeadEvent {
  d: string;
  who: string;
  txt: string;
  cls?: string;
}

export interface CrmAiCall {
  type: 'First call' | 'Onboarding call';
  callId?: string;
  eventId?: string;
  n?: number;
  st: 'Queued' | 'Calling' | 'Done' | 'Not called' | 'Offline';
  t: string;
  want?: string;
  out?: string;
  sum?: string;
  worry?: string;
  dur?: number;
  hasRecording?: boolean;
  doNotCall?: boolean;
  callbackAt?: string | null;
  lines?: Array<[string, string]>;
  demo?: boolean;
}

export interface CrmAiDispatch {
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  eventId: string;
  event: 'lead.created' | 'payment.confirmed' | 'followup.done' | 'lead.do_not_call';
  tries: number;
  lastError?: string;
  updatedAt: string;
  payload?: Record<string, unknown>;
}

export interface CrmSale {
  product: string;
  prog: string;
  plan: string;
  cohort: string;
  tot: number;
  amt: number;
  out: number;
  gender?: string;
  disc?: string;
  infl?: string;
  sess?: string;
  ref?: string;
  status: string;
  loc?: string;
  camp?: string;
  crm?: number;
  arr: number[];
}

export interface CrmDeal {
  ba: string;
  cc: string;
  ea: string;
  caller: string;
  clarity: string | null;
  landed: string;
  paid: string;
  ai: boolean;
  up: number;
}

export interface CrmOnboardingStep {
  st: 'done' | 'missed' | 'flag' | 'wait' | 'na';
  d: string | null;
  by: string;
  n: string;
}

export interface CrmLead {
  id: string;
  first: string;
  last: string;
  email: string;
  phone: string;
  phoneNorm?: string;
  src: string;
  region: 'EU' | 'NA';
  country: string;
  comment: string;
  ccComment?: string;
  ba: string;
  was?: string;
  baWas?: string;
  caller: string;
  booker?: string;
  bkBy?: string;
  rebk?: string;
  winBy?: string;
  wins?: number;
  calendly: '' | 'on' | 'not';
  attendance: '' | 'Attended' | 'No-show';
  conf?: '' | 'Confirmed';
  resch?: number;
  rebooked?: string | null;
  callStatus: string;
  path: string;
  role?: string;
  visa: string;
  earn: string;
  timeline: string;
  intent: string;
  interest?: string;
  reason?: string;
  knowledge?: string;
  discovery?: string;
  session?: string;
  challenge?: string;
  help?: string;
  int?: string[];
  pay: string;
  createdD: string;
  clarityD: string | null;
  firstC?: string | null;
  callD: string | null;
  due?: string | null;
  held?: string | null;
  released?: string | null;
  told?: number;
  h: number;
  emailMin: number;
  opened: boolean;
  clicked: boolean;
  events: CrmLeadEvent[];
  cc: string;
  ea: string;
  tag: '' | 'Hot' | 'Warm' | 'Cold';
  promise: string | null;
  paidD: string | null;
  lastD: string;
  wa: Record<string, boolean>;
  ho?: Record<string, boolean>;
  want?: string;
  noConsent?: boolean;
  consentWording?: string;
  consentAt?: string;
  consentSource?: string;
  aiDispatch?: CrmAiDispatch;
  aiEventIds?: string[];
  phoneOk?: boolean;
  badNo?: boolean;
  bounced?: boolean;
  hotAt?: string | null;
  hotCall?: string | null;
  balance?: string | null;
  cart?: { d: string } | null;
  ai?: CrmAiCall | null;
  onb?: CrmAiCall | null;
  sale?: CrmSale | null;
  sales?: CrmSale[];
  money?: { tot: number; amt: number; out: number; n: number; plan: string; cur: '£' | '$' } | null;
  deal?: CrmDeal | null;
  hist?: CrmDeal[];
  ob?: Record<string, unknown> | null;
  camp6?: string;
  sim?: number;
  simCall?: number;
  simAtt?: number;
  simPaid?: number;
  sourcePayload?: Record<string, unknown>;
}

export interface CrmWebhookLog {
  id: string;
  d: string;
  way: string;
  name: string;
  leadId: string;
  leadName: string;
  source?: string;
  res: string;
  bad?: boolean;
}

export interface CrmCampaign {
  id: string;
  n: string;
  t: string;
  src: string;
  reg: 'EU' | 'NA';
  on: boolean;
  spend: number | null;
  link: string;
}

export interface CrmSettings {
  targets: Record<string, [number, number]>;
  rules: {
    att: 'ea' | 'split' | 'ba';
    weekly: boolean;
    rec: 'all' | 'admin';
    base26: number | null;
  };
  library: Array<{ n: string; k: string; u: string }>;
  rrPtr: { EU: number; NA: number };
  seqn: number;
}

export interface CrmSnapshot {
  backend: 'firestore' | 'local';
  users: CrmUser[];
  leads: CrmLead[];
  webhooks: CrmWebhookLog[];
  campaigns: CrmCampaign[];
  settings: CrmSettings;
}

const DEFAULT_USERS: CrmUser[] = [
  { id: 'u21', email: 'daniel@amdari.io', name: 'Daniel Olusesi', role: 'admin', bi: true, manage: true, title: 'Super admin, BI and Automation Lead', active: true },
  { id: 'u2', email: 'omowunmi@amdari.io', name: 'Omowunmi Sampson', role: 'admin', manage: true, title: 'Super admin', active: true },
  { id: 'u1', email: 'efemena@amdari.io', name: 'Efemena Ikpro', role: 'admin', manage: true, title: 'Super admin', active: true },
  { id: 'u3', email: 'adeiza@amdari.io', name: 'Adeiza Suleman', role: 'admin', manage: true, title: 'Super admin', active: true },
  { id: 'u22', email: 'divine@amdari.io', name: 'Divine', role: 'admin', bi: true, manage: true, title: 'Super admin, BI Analyst', active: true },
  { id: 'u4', email: 'blessing.enagbare@amdari.io', name: 'Blessing', role: 'cx', manage: true, title: 'Super admin, Customer Experience Operations Lead', active: true },
  { id: 'u5', email: 'faridah@amdari.io', name: 'Faridah', role: 'ba', region: 'EU', title: 'Booking advisor', active: true },
  { id: 'u8', email: 'miracle@amdari.io', name: 'Miracle', role: 'ba', region: 'NA', caller: true, title: 'Booking advisor and attendance caller', active: true },
  { id: 'u9', email: 'rita@amdari.io', name: 'Rita', role: 'ea', region: 'EU', title: 'Enrollment advisor', active: true },
  { id: 'u10', email: 'taiwoowolabi@amdari.io', name: 'Taiwo', role: 'ea', region: 'NA', title: 'Enrollment advisor', active: true },
  { id: 'u11', email: 'christiana@amdari.io', name: 'Christiana', role: 'cc', region: 'EU', ea: 'Rita', title: 'Career consultant', active: true },
  { id: 'u12', email: 'azeezat@amdari.io', name: 'Azeezat', role: 'cc', region: 'EU', ea: 'Rita', title: 'Career consultant', active: true },
  { id: 'u13', email: 'omowunmi.cc@amdari.io', name: 'Omowunmi', role: 'cc', region: 'EU', ea: 'Rita', title: 'Career consultant (also super admin)', active: true },
  { id: 'u14', email: 'angel@amdari.io', name: 'Angel', role: 'cc', region: 'NA', ea: 'Taiwo', title: 'Career consultant', active: true },
  { id: 'u15', email: 'blessing.cc@amdari.io', name: 'Blessing', role: 'cc', region: 'NA', ea: 'Taiwo', title: 'Career consultant (also CX lead)', active: true },
  { id: 'u16', email: 'alexandra@amdari.io', name: 'Alex', role: 'alex', region: 'EU', caller: true, title: 'Clarity attendance caller', active: true },
  { id: 'u17', email: 'ummilkhair@amdari.io', name: 'Ummi', role: 'cm', title: 'Community manager', active: true },
  { id: 'u18', email: 'participantsupport@amdari.io', name: 'Damilola Olorunse', role: 'ps', title: 'Participant Support Associate', active: true },
  { id: 'u19', email: 'rereloluwa@amdari.io', name: 'Rereloluwa', role: 'ps', title: 'Employability Associate', active: true },
  { id: 'u20', email: 'aminat@amdari.io', name: 'Aminat', role: 'ps', title: 'Employability Associate', active: true },
  { id: 'u23', email: 'finance@amdari.io', name: 'Adaeze', role: 'fin', title: 'Finance Associate', active: true },
  { id: 'u24', email: 'olumide@amdari.io', name: 'Olumide', role: 'bi', bi: true, title: 'Ads Specialist, data pipelines', active: true },
];

const DEFAULT_CAMPAIGNS: CrmCampaign[] = [
  { id: 'c0', n: 'Clarity FB, EU', t: 'Ad campaign', src: 'Clarity FB', reg: 'EU', on: true, spend: null, link: '' },
  { id: 'c1', n: 'Clarity FB, NA', t: 'Ad campaign', src: 'Clarity FB', reg: 'NA', on: true, spend: null, link: '' },
  { id: 'c2', n: 'Job Lab, EU', t: 'Ad campaign', src: 'Job Lab', reg: 'EU', on: true, spend: null, link: '' },
  { id: 'c3', n: 'Job Lab, NA', t: 'Ad campaign', src: 'Job Lab', reg: 'NA', on: true, spend: null, link: '' },
  { id: 'c4', n: '1 Week Free Internship, EU', t: 'Ad campaign', src: '1 Week Free Internship', reg: 'EU', on: true, spend: null, link: '' },
  { id: 'c5', n: '1 Week Free Internship, NA', t: 'Ad campaign', src: '1 Week Free Internship', reg: 'NA', on: true, spend: null, link: '' },
  { id: 'c6', n: 'Clarity Calendly, EU', t: 'Landing page', src: 'Clarity Calendly', reg: 'EU', on: true, spend: null, link: '' },
  { id: 'c7', n: 'Clarity Calendly, NA', t: 'Landing page', src: 'Clarity Calendly', reg: 'NA', on: true, spend: null, link: '' },
  { id: 'c8', n: 'Tech Career, EU', t: 'Landing page', src: 'Tech Career', reg: 'EU', on: true, spend: null, link: '' },
  { id: 'c9', n: 'Organic, EU', t: 'Landing page', src: 'Organic', reg: 'EU', on: true, spend: null, link: '' },
];

const DEFAULT_SETTINGS: CrmSettings = {
  targets: {
    booking: [0.4, 0.4],
    show: [0.6, 0.6],
    close: [0.2, 0.2],
    ea: [0.15, 0.15],
    call: [0.95, 0.95],
    mark: [0.95, 0.95],
  },
  rules: {
    att: 'ea',
    weekly: true,
    rec: 'all',
    base26: null,
  },
  library: [
    { n: 'Amdari Programme Brochure (PDF)', k: 'Brochure', u: '#' },
    { n: 'Intern Testimonials: roles landed', k: 'Testimonials', u: '#' },
    { n: 'Clarity booking link', k: 'Link', u: 'Add your Calendly link here' },
    { n: 'Saturday Job Lab link', k: 'Link', u: 'Add your session link here' },
  ],
  rrPtr: { EU: 0, NA: 0 },
  seqn: 0,
};

const LOCAL_DB_PATH = path.join(process.cwd(), '.data', 'crm-db.json');

interface LocalDbShape {
  users: CrmUser[];
  leads: CrmLead[];
  webhooks: CrmWebhookLog[];
  campaigns: CrmCampaign[];
  settings: CrmSettings;
}

async function readLocalDb(): Promise<LocalDbShape> {
  try {
    const raw = await fs.readFile(LOCAL_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalDbShape>;
    return {
      users: parsed.users && parsed.users.length ? parsed.users : structuredClone(DEFAULT_USERS),
      leads: parsed.leads || [],
      webhooks: parsed.webhooks || [],
      campaigns:
        parsed.campaigns && parsed.campaigns.length
          ? parsed.campaigns
          : structuredClone(DEFAULT_CAMPAIGNS),
      settings: parsed.settings
        ? {
            targets: { ...DEFAULT_SETTINGS.targets, ...parsed.settings.targets },
            rules: { ...DEFAULT_SETTINGS.rules, ...parsed.settings.rules },
            library: parsed.settings.library || structuredClone(DEFAULT_SETTINGS.library),
            rrPtr: parsed.settings.rrPtr || { EU: 0, NA: 0 },
            seqn: parsed.settings.seqn || 0,
          }
        : structuredClone(DEFAULT_SETTINGS),
    };
  } catch {
    const init: LocalDbShape = {
      users: structuredClone(DEFAULT_USERS),
      leads: [],
      webhooks: [],
      campaigns: structuredClone(DEFAULT_CAMPAIGNS),
      settings: structuredClone(DEFAULT_SETTINGS),
    };
    await writeLocalDb(init);
    return init;
  }
}

async function writeLocalDb(db: LocalDbShape): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_DB_PATH), { recursive: true });
  await fs.writeFile(LOCAL_DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

export async function loadCrmSnapshot(): Promise<CrmSnapshot> {
  if (!isFirebaseConfigured()) {
    const local = await readLocalDb();
    return { backend: 'local', ...local };
  }

  const db = getAdminFirestore();
  const [usersSnap, leadsSnap, hooksSnap, campsSnap, settingsSnap] = await Promise.all([
    db.collection('crm_users').get(),
    db.collection('crm_leads').orderBy('createdD', 'desc').get(),
    db.collection('crm_webhooks').orderBy('d', 'desc').limit(200).get(),
    db.collection('crm_campaigns').get(),
    db.collection('crm_settings').doc('main').get(),
  ]);

  let users = usersSnap.docs.map((d) => d.data() as CrmUser);
  let campaigns = campsSnap.docs.map((d) => d.data() as CrmCampaign);
  let settings = settingsSnap.exists
    ? (settingsSnap.data() as CrmSettings)
    : structuredClone(DEFAULT_SETTINGS);

  const batch = db.batch();
  let seeded = false;

  if (users.length === 0) {
    users = structuredClone(DEFAULT_USERS);
    for (const u of users) {
      batch.set(db.collection('crm_users').doc(u.id), stripUndefined(u));
    }
    seeded = true;
  }

  if (campaigns.length === 0) {
    campaigns = structuredClone(DEFAULT_CAMPAIGNS);
    for (const c of campaigns) {
      batch.set(db.collection('crm_campaigns').doc(c.id), stripUndefined(c));
    }
    seeded = true;
  }

  if (!settingsSnap.exists) {
    batch.set(db.collection('crm_settings').doc('main'), stripUndefined(settings));
    seeded = true;
  }

  if (seeded) {
    await batch.commit();
  }

  return {
    backend: 'firestore',
    users,
    leads: leadsSnap.docs.map((d) => d.data() as CrmLead),
    webhooks: hooksSnap.docs.map((d) => d.data() as CrmWebhookLog),
    campaigns,
    settings,
  };
}

export async function saveLead(lead: CrmLead): Promise<void> {
  if (!isFirebaseConfigured()) {
    const db = await readLocalDb();
    const idx = db.leads.findIndex((x) => x.id === lead.id);
    if (idx >= 0) db.leads[idx] = lead;
    else db.leads.unshift(lead);
    await writeLocalDb(db);
    return;
  }
  await getAdminFirestore().collection('crm_leads').doc(lead.id).set(stripUndefined(lead));
}

export async function deleteLead(leadId: string): Promise<void> {
  if (!isFirebaseConfigured()) {
    const db = await readLocalDb();
    db.leads = db.leads.filter((x) => x.id !== leadId);
    await writeLocalDb(db);
    return;
  }
  await getAdminFirestore().collection('crm_leads').doc(leadId).delete();
}

export async function saveLeadsBatch(leads: CrmLead[]): Promise<void> {
  if (!leads.length) return;
  if (!isFirebaseConfigured()) {
    const db = await readLocalDb();
    const byId = new Map(db.leads.map((l, idx) => [l.id, idx]));
    for (const lead of leads) {
      const i = byId.get(lead.id);
      if (i !== undefined) db.leads[i] = lead;
      else db.leads.unshift(lead);
    }
    await writeLocalDb(db);
    return;
  }
  const fsDb = getAdminFirestore();
  for (let i = 0; i < leads.length; i += 400) {
    const batch = fsDb.batch();
    for (const l of leads.slice(i, i + 400)) {
      batch.set(fsDb.collection('crm_leads').doc(l.id), stripUndefined(l));
    }
    await batch.commit();
  }
}

export async function saveUser(user: CrmUser): Promise<void> {
  if (!isFirebaseConfigured()) {
    const db = await readLocalDb();
    const idx = db.users.findIndex((x) => x.id === user.id);
    if (idx >= 0) db.users[idx] = user;
    else db.users.push(user);
    await writeLocalDb(db);
    return;
  }
  await getAdminFirestore().collection('crm_users').doc(user.id).set(stripUndefined(user));
}

export async function deleteUser(userId: string): Promise<void> {
  if (!isFirebaseConfigured()) {
    const db = await readLocalDb();
    db.users = db.users.filter((x) => x.id !== userId);
    await writeLocalDb(db);
    return;
  }
  await getAdminFirestore().collection('crm_users').doc(userId).delete();
}

export async function saveCampaign(camp: CrmCampaign): Promise<void> {
  if (!isFirebaseConfigured()) {
    const db = await readLocalDb();
    const idx = db.campaigns.findIndex((x) => x.id === camp.id);
    if (idx >= 0) db.campaigns[idx] = camp;
    else db.campaigns.push(camp);
    await writeLocalDb(db);
    return;
  }
  await getAdminFirestore().collection('crm_campaigns').doc(camp.id).set(stripUndefined(camp));
}

export async function saveSettings(settings: CrmSettings): Promise<void> {
  if (!isFirebaseConfigured()) {
    const db = await readLocalDb();
    db.settings = settings;
    await writeLocalDb(db);
    return;
  }
  await getAdminFirestore().collection('crm_settings').doc('main').set(stripUndefined(settings));
}

export async function appendWebhookLog(log: CrmWebhookLog): Promise<void> {
  if (!isFirebaseConfigured()) {
    const db = await readLocalDb();
    db.webhooks.unshift(log);
    if (db.webhooks.length > 250) db.webhooks.length = 250;
    await writeLocalDb(db);
    return;
  }
  await getAdminFirestore().collection('crm_webhooks').doc(log.id).set(stripUndefined(log));
}
