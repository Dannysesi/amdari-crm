import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { loadCrmSnapshot, saveUser, type CrmUser } from '@/lib/db/crm-store';

export const CRM_SESSION_COOKIE = 'amdari_crm_session';
export const CRM_STATE_COOKIE = 'amdari_crm_sso_state';

export interface CommsMemberProfile {
  id: string;
  email: string;
  name: string;
  firstName: string;
  role: string;
  department: string;
  appRole: string;
  thumb: string;
}

export interface CrmSessionPayload {
  userId: string;
  commsMemberId: string;
  email: string;
  name: string;
  commsAppRole: string;
  exp: number;
}

function getSessionSecret(): string {
  const s = String(process.env.CRM_SESSION_SECRET || '').trim();
  if (s) return s;
  if (process.env.NODE_ENV !== 'production') {
    return 'amdari-crm-local-session-secret';
  }
  return '';
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function signCrmSession(payload: Omit<CrmSessionPayload, 'exp'>): string {
  const secret = getSessionSecret();
  if (!secret) throw new Error('CRM_SESSION_SECRET is not configured.');
  const full: CrmSessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + 14 * 24 * 60 * 60,
  };
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyCrmSession(token: string): CrmSessionPayload | null {
  const secret = getSessionSecret();
  if (!secret || !token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as CrmSessionPayload;
    if (!data.userId || !data.exp || Math.floor(Date.now() / 1000) > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

export async function getSignedInCrmSession(): Promise<CrmSessionPayload | null> {
  const store = await cookies();
  const raw = store.get(CRM_SESSION_COOKIE)?.value || '';
  return verifyCrmSession(raw);
}

function normName(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function matchOrProvisionCrmUser(
  member: CommsMemberProfile
): Promise<CrmUser | null> {
  const snap = await loadCrmSnapshot();
  const emailLow = String(member.email || '').toLowerCase().trim();
  const memberNameNorm = normName(member.name);
  const firstNorm = normName(member.firstName || member.name.split(/\s+/)[0] || '');

  // Priority: exact commsMemberId -> exact email -> non-CC primary match by name
  let matched =
    snap.users.find((u) => u.active && u.commsMemberId === member.id) ||
    snap.users.find((u) => u.active && u.email.toLowerCase().trim() === emailLow);

  if (!matched) {
    matched = snap.users.find((u) => {
      if (!u.active) return false;
      const uNorm = normName(u.name);
      if (uNorm === memberNameNorm) return true;
      if (!uNorm.includes(' ') && firstNorm && uNorm === firstNorm) return true;
      return false;
    });
  }

  if (matched) {
    const updated: CrmUser = {
      ...matched,
      commsMemberId: member.id,
      email: member.email || matched.email,
      thumb: member.thumb || matched.thumb || '',
    };
    await saveUser(updated);
    return updated;
  }

  // Super Admins in Comms always get full admin access cleanly
  if (member.appRole === 'Super Admin') {
    const created: CrmUser = {
      id: 'u-' + member.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10),
      commsMemberId: member.id,
      email: member.email,
      name: member.name,
      role: 'admin',
      manage: true,
      bi: true,
      title: member.role || 'Super admin',
      active: true,
      thumb: member.thumb || '',
    };
    await saveUser(created);
    return created;
  }

  return null;
}
