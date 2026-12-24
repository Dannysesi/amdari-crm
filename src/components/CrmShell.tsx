'use client';

import { useEffect, useState } from 'react';

interface BootResponse {
  ok?: boolean;
  needsSignIn?: boolean;
  backend?: 'firestore' | 'local';
  me?: {
    id: string;
    name: string;
    email: string;
    role: string;
    title: string;
  };
  users?: unknown[];
  leads?: unknown[];
  webhooks?: unknown[];
  campaigns?: unknown[];
  settings?: unknown;
  zapier?: { endpoint: string; configured: boolean } | null;
}

export default function CrmShell() {
  const [status, setStatus] = useState<'loading' | 'auth' | 'ready'>('loading');
  const [boot, setBoot] = useState<BootResponse | null>(null);
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get('auth_error') || '';
    if (err) {
      setAuthError(err);
      window.history.replaceState({}, '', window.location.pathname);
    }

    let cancelled = false;
    fetch('/api/crm/bootstrap', { cache: 'no-store' })
      .then(async (res) => {
        const data = (await res.json()) as BootResponse;
        if (cancelled) return;
        if (!res.ok || data.needsSignIn || !data.ok) {
          setStatus('auth');
          return;
        }
        setBoot(data);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('auth');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (status !== 'ready' || !boot) return;

    let unmount: (() => void) | undefined;
    let active = true;

    import('@/lib/client/crm-engine').then((mod) => {
      if (!active) return;
      unmount = mod.mountAmdariCrm(boot, {
        onNeedsSignIn: () => {
          setBoot(null);
          setStatus('auth');
        },
        onSignOut: () => {
          setBoot(null);
          setStatus('auth');
        },
      });
    });

    return () => {
      active = false;
      if (unmount) unmount();
    };
  }, [status, boot]);

  if (status === 'loading') {
    return (
      <div className="crm-auth">
        <div className="crm-auth-card" style={{ textAlign: 'center' }}>
          <div className="mark" style={{ margin: '0 auto 14px' }}>
            A
          </div>
          <h1 style={{ fontSize: '22px', color: '#fff', margin: '0 0 6px' }}>Amdari CRM</h1>
          <p style={{ margin: 0, color: '#A8BCC2', fontSize: '13.5px' }}>
            Checking your Amdari Comms session...
          </p>
        </div>
      </div>
    );
  }

  if (status === 'auth') {
    return (
      <div className="crm-auth">
        <div className="crm-auth-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
            <svg viewBox="0 0 222 54" style={{ height: '34px', width: 'auto', display: 'block' }} role="img" aria-label="Amdari">
              <circle cx="24.5" cy="26" r="20.5" fill="#fff" />
              <path
                d="M15.5 35.5L24.5 15.5L33.5 35.5"
                fill="none"
                stroke="#1D6B75"
                strokeWidth="3.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <g
                fill="none"
                stroke="#fff"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M56 37.5V13.5L66 27L76 13.5V37.5" />
                <path d="M90 13.5H104C112 13.5 112 13.5 112 21.5V31.5C112 37.5 112 37.5 106 37.5H97M90 22V37.5" />
                <path d="M134 37.5L145.5 13.5L157 37.5" />
                <path d="M177 37.5V13.5H191C199 13.5 199 26.5 191 26.5H182M189 26.5L198 37.5" />
                <path d="M214 13.5V37.5" />
              </g>
            </svg>
          </div>

          <div
            style={{
              fontSize: '11px',
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              color: 'var(--gold2)',
              fontWeight: 700,
              marginBottom: '6px',
            }}
          >
            Sales Intelligence · One Ecosystem
          </div>
          <h1 style={{ fontSize: '25px', color: '#fff', margin: '0 0 10px' }}>
            Welcome to Amdari CRM
          </h1>
          <p style={{ margin: '0 0 22px', color: '#B5CDD3', fontSize: '14px', lineHeight: 1.55 }}>
            Sign in with your <strong style={{ color: '#fff' }}>Amdari Comms</strong> account to open
            your sales pipeline, Clarity sessions, and live Zapier leads.
          </p>

          {authError ? (
            <div className="crm-auth-err" role="alert">
              {authError}
            </div>
          ) : null}

          <a href="/api/auth/comms" className="crm-sso-btn">
            Sign in with Amdari Comms
          </a>

          <p
            style={{
              margin: '18px 0 0',
              fontSize: '12px',
              color: '#7FA3AC',
              textAlign: 'center',
              lineHeight: 1.5,
            }}
          >
            Same email and password you already use on Amdari Comms. No separate credentials needed.
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div id="app">
        <aside className="rail">
          <div className="brand">
            <svg className="logo" viewBox="0 0 222 54" role="img" aria-label="Amdari">
              <circle cx="24.5" cy="26" r="20.5" fill="#fff" />
              <path
                d="M15.5 35.5L24.5 15.5L33.5 35.5"
                fill="none"
                stroke="#1D6B75"
                strokeWidth="3.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <g
                fill="none"
                stroke="#fff"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M56 37.5V13.5L66 27L76 13.5V37.5" />
                <path d="M90 13.5H104C112 13.5 112 13.5 112 21.5V31.5C112 37.5 112 37.5 106 37.5H97M90 22V37.5" />
                <path d="M134 37.5L145.5 13.5L157 37.5" />
                <path d="M177 37.5V13.5H191C199 13.5 199 26.5 191 26.5H182M189 26.5L198 37.5" />
                <path d="M214 13.5V37.5" />
              </g>
            </svg>
            <small>Sales intelligence</small>
          </div>
          <div className="navlbl">Workspace</div>
          <nav id="nav" style={{ display: 'grid', gap: '2px' }} />
          <div className="sp" />
          <div id="bil" className="bil" />
          <div className="foot">
            <div className="live">
              <span className="dot" />
              Live · <span id="dt" />
            </div>
            Zapier source of truth · Signed in via Amdari Comms.
          </div>
        </aside>
        <main>
          <div className="top">
            <button
              className="tbtn mbtn"
              aria-label="Open menu"
              onClick={() => document.body.classList.toggle('navopen')}
            >
              <svg className="ic" viewBox="0 0 24 24">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <div className="search">
              <svg className="ic" viewBox="0 0 24 24">
                <path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" />
              </svg>
              <input
                id="gs"
                placeholder="Search any lead by name"
                onInput={(e) => {
                  const fn = (window as unknown as { gsearch?: (v: string) => void }).gsearch;
                  if (fn) fn((e.target as HTMLInputElement).value);
                }}
                autoComplete="off"
              />
              <kbd>Ctrl K</kbd>
              <div id="sres" />
            </div>
            <button
              className="tbtn"
              id="bell"
              title="Alerts"
              aria-label="Alerts"
              onClick={() => {
                const w = window as unknown as { go?: (p: string) => void };
                if (w.go) w.go('alerts');
              }}
            />
            <button
              className="tbtn"
              id="thm"
              title="Light or dark"
              aria-label="Switch light or dark"
              onClick={() => {
                const w = window as unknown as { theme?: () => void };
                if (w.theme) w.theme();
              }}
            />
            <div className="who" id="who" />
          </div>
          <div id="pg" />
        </main>
      </div>
      <div id="bi" hidden />
      <div id="layer" />
      <div
        className="navscrim"
        onClick={() => document.body.classList.remove('navopen')}
      />
    </>
  );
}
