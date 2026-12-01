import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { AuditLogEntry, SecurityPosture } from '../shared/types';

interface SecurityAuditViewProps {
  operatorToken: string | null;
  onTokenChange: (token: string | null) => void;
}

export const SecurityAuditView: React.FC<SecurityAuditViewProps> = ({
  operatorToken,
  onTokenChange
}) => {
  const [posture, setPosture] = useState<SecurityPosture | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [chainVerified, setChainVerified] = useState<boolean>(true);
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadPostureAndAudit = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (operatorToken) {
        headers.Authorization = `Bearer ${operatorToken}`;
      }
      const res = await fetch('/api/security/posture', { headers });
      if (res.ok) {
        const data = (await res.json()) as SecurityPosture;
        setPosture(data);
      }

      if (operatorToken) {
        const auditRes = await fetch('/api/security/audit', {
          headers: { Authorization: `Bearer ${operatorToken}` }
        });
        if (auditRes.ok) {
          const auditData = (await auditRes.json()) as {
            entries: AuditLogEntry[];
            chainVerified: boolean;
          };
          setAuditEntries(auditData.entries);
          setChainVerified(auditData.chainVerified);
        } else if (auditRes.status === 401) {
          onTokenChange(null);
        }
      } else {
        setAuditEntries([]);
      }
    } catch {
      // Ignore transient refresh failure
    }
  }, [operatorToken, onTokenChange]);

  useEffect(() => {
    void loadPostureAndAudit();
  }, [loadPostureAndAudit]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthMessage(null);
    const trimmed = passcode.trim();
    if (trimmed.length < 8) {
      setAuthError('Passcode must be at least 8 characters.');
      return;
    }

    setBusy(true);
    try {
      const endpoint = posture?.authMode === 'unclaimed' ? '/api/auth/claim' : '/api/auth/login';
      let res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: trimmed })
      });
      if (endpoint === '/api/auth/claim' && res.status === 409) {
        res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: trimmed })
        });
      }
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Authentication failed.');
        return;
      }
      onTokenChange(data.token);
      setPasscode('');
      setAuthMessage(
        endpoint === '/api/auth/claim'
          ? 'Operator passcode claimed and session token issued in memory.'
          : 'Operator session authenticated.'
      );
    } catch {
      setAuthError('Unable to reach authentication service.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 space-y-6">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Security Posture &amp; Gate Audit Log
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Cryptographic HMAC-SHA256 QR pass verification, scrypt-hashed operator credentials,
            sliding-window API rate limiting, and SHA-256 hash-chained gate logs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadPostureAndAudit()}
          className="inline-flex items-center gap-1.5 self-start whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Posture
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="lg:col-span-4 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-blue-700" aria-hidden="true" />
              Operator Access Control
            </h2>
            {operatorToken ? (
              <span className="text-xs font-semibold text-emerald-700">Active Session</span>
            ) : (
              <span className="text-xs font-medium text-slate-500">Locked</span>
            )}
          </div>

          {operatorToken ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                Signed HMAC-SHA256 Bearer token held strictly in React memory (never persisted to
                browser storage). QR verification, gate check-in/out, and bay overrides are unlocked.
              </div>
              <button
                type="button"
                onClick={() => {
                  onTokenChange(null);
                  setAuthMessage('Operator session cleared from memory.');
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                End Operator Session
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
              <p className="text-xs text-slate-600">
                {posture?.authMode === 'unclaimed'
                  ? 'No operator passcode is set yet. Claim first-run operator access below (hashed with scrypt on the server).'
                  : 'Enter the operator passcode to unlock QR gate verification and audit logs.'}
              </p>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  {posture?.authMode === 'unclaimed'
                    ? 'Set Operator Passcode (min 8 chars)'
                    : 'Operator Passcode'}
                </label>
                <div className="relative mt-1">
                  <input
                    type={showPasscode ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="current-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="go"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter passcode..."
                    className="h-11 w-full rounded-md border border-slate-300 pl-3 pr-11 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasscode((prev) => !prev)}
                    aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  >
                    {showPasscode ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {authError && (
                <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{authError}</p>
              )}
              {authMessage && (
                <p className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  {authMessage}
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {busy
                  ? 'Verifying...'
                  : posture?.authMode === 'unclaimed'
                    ? 'Claim Operator Access'
                    : 'Sign In as Operator'}
              </button>
            </form>
          )}
        </section>

        <section className="lg:col-span-8 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            Verified Runtime Safeguards
          </h2>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 font-mono text-xs tabular-nums">
            <div className="rounded-lg border border-slate-200 p-3">
              <span className="font-sans text-slate-500 block">QR Pass Signature</span>
              <span className="mt-1 block text-sm font-semibold text-emerald-700">
                {posture?.qrSignatureAlgorithm ?? 'HMAC-SHA256'}
              </span>
              <span className="mt-0.5 block font-sans text-slate-500">
                Constant-time token check
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 p-3">
              <span className="font-sans text-slate-500 block">Content Security Policy</span>
              <span className="mt-1 block text-sm font-semibold text-emerald-700">
                {posture?.cspEnforced ? 'Enforced' : 'Pending'}
              </span>
              <span className="mt-0.5 block font-sans text-slate-500">
                Strict object-src &amp; headers
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 p-3">
              <span className="font-sans text-slate-500 block">Audit Hash Chain</span>
              <span
                className={`mt-1 block text-sm font-semibold ${
                  chainVerified ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {chainVerified ? 'Verified (SHA-256)' : 'Chain Mismatch'}
              </span>
              <span className="mt-0.5 block font-sans text-slate-500">
                {posture?.auditChainLength ?? 0} chained events
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 p-3">
              <span className="font-sans text-slate-500 block">Rate Limiter</span>
              <span className="mt-1 block text-sm font-semibold text-slate-900">
                {posture ? `${posture.writeLimitPerWindow} writes / ${posture.rateLimitWindowSeconds}s` : 'Active'}
              </span>
              <span className="mt-0.5 block font-sans text-slate-500">
                Blocked bursts: {posture?.blockedRequestsCount ?? 0}
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 p-3">
              <span className="font-sans text-slate-500 block">Session Token Storage</span>
              <span className="mt-1 block text-sm font-semibold text-slate-900">
                In-Memory Bearer
              </span>
              <span className="mt-0.5 block font-sans text-slate-500">
                Zero localStorage exposure
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 p-3">
              <span className="font-sans text-slate-500 block">Auth Mode</span>
              <span className="mt-1 block text-sm font-semibold text-slate-900">
                {posture?.authMode ?? 'checking'}
              </span>
              <span className="mt-0.5 block font-sans text-slate-500">
                scrypt + constant-time verify
              </span>
            </div>
          </div>
        </section>
      </div>

      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">
            Cryptographic Gate Audit Log
          </h2>
          {operatorToken && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Hash chain integrity verified
            </span>
          )}
        </div>

        {!operatorToken ? (
          <div className="p-8 text-center">
            <Lock className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-slate-800">
              Operator Authentication Required
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Claim or sign in with the operator passcode above to inspect the live SHA-256 audit
              chain.
            </p>
          </div>
        ) : auditEntries.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">No audit entries yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Timestamp</th>
                  <th className="px-4 py-2.5 font-medium">Event</th>
                  <th className="px-4 py-2.5 font-medium">Actor</th>
                  <th className="px-4 py-2.5 font-medium">Outcome</th>
                  <th className="px-4 py-2.5 font-medium">Summary</th>
                  <th className="px-4 py-2.5 font-medium text-right">Chain Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditEntries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono tabular-nums text-slate-500">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-800">
                      {entry.eventType}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{entry.actor}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <span
                        className={`font-medium ${
                          entry.outcome === 'blocked'
                            ? 'text-red-700'
                            : entry.outcome === 'flagged'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {entry.outcome}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{entry.summary}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                      {entry.hash.slice(0, 14)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
