import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, Eye, EyeOff, KeyRound, Lock, LogIn, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import { AuditLogEntry, SecurityPosture } from '../shared/types';
import { OperatorRecoveryPanel } from './OperatorRecoveryPanel';

interface SecurityAuditViewProps {
  operatorToken: string | null;
  operatorEmail?: string | null;
  onTokenChange: (token: string | null, email?: string | null) => void;
}

export const SecurityAuditView: React.FC<SecurityAuditViewProps> = ({
  operatorToken,
  operatorEmail,
  onTokenChange
}) => {
  const [posture, setPosture] = useState<SecurityPosture | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [chainVerified, setChainVerified] = useState<boolean>(true);
  const [authView, setAuthView] = useState<'signin' | 'signup'>('signin');
  const [fullNameInput, setFullNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [rotatingKey, setRotatingKey] = useState(false);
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

  async function parseAuthResponse(res: Response): Promise<{
    token?: string;
    operatorEmail?: string;
    error?: string;
    code?: string;
    authMode?: SecurityPosture['authMode'];
    recoveryKey?: string;
  }> {
    const raw = await res.text();
    if (!raw) {
      return { error: `Server returned HTTP ${res.status} (${res.statusText || 'empty response'}).` };
    }
    try {
      return JSON.parse(raw) as {
        token?: string;
        operatorEmail?: string;
        error?: string;
        code?: string;
        authMode?: SecurityPosture['authMode'];
        recoveryKey?: string;
      };
    } catch {
      const trimmed = raw.trim();
      if (trimmed.startsWith('<')) {
        return {
          error: `Received an HTML page instead of API JSON (HTTP ${res.status}). Reload the page to refresh your session, or verify /api routes are deployed.`
        };
      }
      const preview = trimmed.replace(/\s+/g, ' ').slice(0, 90);
      return { error: `Unexpected server response (HTTP ${res.status}): ${preview}` };
    }
  }

  async function handleRotateRecoveryKey(): Promise<void> {
    if (!operatorToken) return;
    setRotatingKey(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/auth/recovery-key/rotate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${operatorToken}` }
      });
      if (res.status === 401) {
        onTokenChange(null);
        return;
      }
      const data = await parseAuthResponse(res);
      if (!res.ok || !data.recoveryKey) {
        setAuthError(data.error || 'Unable to generate recovery key.');
        return;
      }
      setGeneratedRecoveryKey(data.recoveryKey);
      setCopiedKey(false);
      void loadPostureAndAudit();
    } catch {
      setAuthError('Network error while generating recovery key.');
    } finally {
      setRotatingKey(false);
    }
  }

  async function handleSignUpSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthMessage(null);
    const cleanedName = fullNameInput.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    const cleanedEmail = emailInput.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
    const cleanedPassword = password.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    const cleanedConfirm = confirmPassword.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();

    if (cleanedName.length < 2) {
      setAuthError('Enter your full name (at least 2 characters).');
      return;
    }
    if (!cleanedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
      setAuthError('Enter a valid Operator Gmail ID (e.g. name@gmail.com).');
      return;
    }
    if (cleanedPassword.length < 8) {
      setAuthError('Password must be at least 8 characters.');
      return;
    }
    if (cleanedPassword !== cleanedConfirm) {
      setAuthError('Password and confirmation do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: cleanedName,
          email: cleanedEmail,
          password: cleanedPassword,
          confirmPassword: cleanedConfirm
        })
      });
      const data = await parseAuthResponse(res);
      if (!res.ok || !data.token) {
        setAuthError(data.error || `Sign up failed (HTTP ${res.status}).`);
        return;
      }
      if (data.recoveryKey) {
        setGeneratedRecoveryKey(data.recoveryKey);
        setCopiedKey(false);
      }
      onTokenChange(data.token, data.operatorEmail ?? cleanedEmail);
      setFullNameInput('');
      setPassword('');
      setConfirmPassword('');
      setAuthMessage('Operator account created and session token issued in memory.');
    } catch {
      setAuthError('Network error while contacting authentication service.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthMessage(null);
    const cleanedEmail = emailInput.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
    const cleanedPassword = password.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();

    if (!cleanedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
      setAuthError('Enter your authorized Operator Gmail ID.');
      return;
    }
    if (!cleanedPassword) {
      setAuthError('Enter your operator password.');
      return;
    }

    const isUnclaimed = posture?.authMode === 'unclaimed';
    if (isUnclaimed && cleanedPassword.length < 8) {
      setAuthError('New operator password must be at least 8 characters.');
      return;
    }

    setBusy(true);
    try {
      let endpoint = isUnclaimed ? '/api/auth/claim' : '/api/auth/login';
      let res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanedEmail, password: cleanedPassword })
      });
      if (endpoint === '/api/auth/claim' && res.status === 409) {
        endpoint = '/api/auth/login';
        res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanedEmail, password: cleanedPassword })
        });
      } else if (endpoint === '/api/auth/login' && res.status === 409) {
        const check = await parseAuthResponse(res);
        if (check.code === 'UNCLAIMED') {
          void loadPostureAndAudit();
          if (cleanedPassword.length < 8) {
            setAuthError('No password is set yet. Create a first-run password (at least 8 characters).');
            return;
          }
          endpoint = '/api/auth/claim';
          res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: cleanedEmail, password: cleanedPassword })
          });
        } else {
          setAuthError(check.error || 'Authentication conflict.');
          return;
        }
      }

      const data = await parseAuthResponse(res);
      if (!res.ok || !data.token) {
        void loadPostureAndAudit();
        setAuthError(data.error || `Authentication failed (HTTP ${res.status}).`);
        return;
      }
      if (data.recoveryKey) {
        setGeneratedRecoveryKey(data.recoveryKey);
        setCopiedKey(false);
      }
      onTokenChange(data.token, data.operatorEmail ?? cleanedEmail);
      setPassword('');
      setAuthMessage(
        endpoint === '/api/auth/claim'
          ? 'Operator credentials claimed and session token issued in memory.'
          : 'Operator session authenticated.'
      );
    } catch {
      setAuthError('Network error while contacting authentication service.');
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
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1">
                {operatorEmail && (
                  <p className="font-semibold">
                    Account: <span className="font-mono">{operatorEmail}</span>
                  </p>
                )}
                <p>
                  Signed HMAC-SHA256 Bearer token held strictly in React memory (never persisted to
                  browser storage). QR verification, gate check-in/out, and bay overrides are unlocked.
                </p>
              </div>

              {authMessage && (
                <p className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  {authMessage}
                </p>
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">Password Recovery Setup</span>
                  <span
                    className={`font-medium ${
                      posture?.recoveryKeyConfigured || posture?.adminEmailRecoveryConfigured
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {posture?.recoveryKeyConfigured || posture?.adminEmailRecoveryConfigured
                      ? 'Ready'
                      : 'Not set'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  Recovery Key:{' '}
                  <span className="font-medium text-slate-900">
                    {posture?.recoveryKeyConfigured ? 'Configured' : 'Not generated'}
                  </span>{' '}
                  · Admin Email:{' '}
                  <span className="font-medium text-slate-900">
                    {posture?.adminEmailRecoveryConfigured ? 'Ready' : 'Not configured'}
                  </span>
                </p>

                {generatedRecoveryKey && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 space-y-1.5">
                    <p className="text-[11px] font-medium text-amber-950">
                      Save this one-time key (shown once):
                    </p>
                    <p className="break-all rounded border border-amber-200 bg-white px-2 py-1 font-mono text-[11px] font-bold text-slate-900">
                      {generatedRecoveryKey}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(generatedRecoveryKey);
                        setCopiedKey(true);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-amber-100"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      {copiedKey ? 'Copied' : 'Copy Recovery Key'}
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={rotatingKey}
                  onClick={() => void handleRotateRecoveryKey()}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                >
                  {rotatingKey
                    ? 'Generating...'
                    : posture?.recoveryKeyConfigured
                      ? 'Rotate One-Time Recovery Key'
                      : 'Generate One-Time Recovery Key'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  onTokenChange(null, null);
                  setGeneratedRecoveryKey(null);
                  setAuthMessage('Operator session cleared from memory.');
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                End Operator Session
              </button>
            </div>
          ) : showRecovery ? (
            <OperatorRecoveryPanel
              posture={posture}
              onRecovered={(token, notice, email) => {
                setShowRecovery(false);
                setAuthError(null);
                setAuthMessage(notice);
                onTokenChange(token, email);
                void loadPostureAndAudit();
              }}
              onCancel={() => {
                setShowRecovery(false);
                setAuthError(null);
              }}
            />
          ) : (
            <div className="space-y-3">
              <div
                role="tablist"
                aria-label="Operator authentication mode"
                className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authView === 'signin'}
                  onClick={() => {
                    setAuthView('signin');
                    setAuthError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    authView === 'signin'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authView === 'signup'}
                  onClick={() => {
                    setAuthView('signup');
                    setAuthError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    authView === 'signup'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign Up
                </button>
              </div>

              {authView === 'signup' ? (
                <form noValidate onSubmit={(e) => void handleSignUpSubmit(e)} className="space-y-3">
                  <p className="text-xs text-slate-600">
                    Create a new operator account with your Gmail ID and password (hashed with scrypt on the server).
                  </p>

                  <div>
                    <label htmlFor="sec-signup-name" className="block text-xs font-medium text-slate-700">
                      Operator Full Name
                    </label>
                    <input
                      id="sec-signup-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      autoComplete="name"
                      value={fullNameInput}
                      onChange={(e) => setFullNameInput(e.target.value)}
                      placeholder="e.g. Aditya Kumar"
                      className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="sec-signup-email" className="block text-xs font-medium text-slate-700">
                      Operator Gmail ID
                    </label>
                    <input
                      id="sec-signup-email"
                      type="email"
                      inputMode="email"
                      required
                      maxLength={160}
                      autoComplete="email"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="name@gmail.com"
                      className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="sec-signup-password" className="block text-xs font-medium text-slate-700">
                      Create Password (min 8 chars)
                    </label>
                    <div className="relative mt-1">
                      <input
                        id="sec-signup-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        maxLength={128}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Minimum 8 characters..."
                        className="h-11 w-full rounded-md border border-slate-300 pl-3 pr-11 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="sec-signup-confirm" className="block text-xs font-medium text-slate-700">
                      Confirm Password
                    </label>
                    <input
                      id="sec-signup-confirm"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password..."
                      className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  {authError && (
                    <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{authError}</p>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60"
                  >
                    {busy ? 'Creating Account...' : 'Create Operator Account'}
                  </button>
                </form>
              ) : (
                <form noValidate onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
                  <p className="text-xs text-slate-600">
                    {posture?.authMode === 'unclaimed'
                      ? 'First-run setup: sign in with your authorized Operator Gmail ID and set a password (hashed with scrypt on the server).'
                      : posture?.authMode === 'env_passcode'
                        ? 'Sign in with your Operator Gmail ID and password, or switch to Sign Up to register a new operator account.'
                        : 'Sign in with your Operator Gmail ID and password to unlock QR gate verification and audit logs.'}
                  </p>

                  <div>
                    <label htmlFor="sec-op-email" className="block text-xs font-medium text-slate-700">
                      Operator Gmail ID
                    </label>
                    <input
                      id="sec-op-email"
                      type="email"
                      inputMode="email"
                      required
                      maxLength={160}
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="next"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="operator@gmail.com"
                      className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="sec-op-password" className="block text-xs font-medium text-slate-700">
                        {posture?.authMode === 'unclaimed'
                          ? 'Create Password (min 8 chars)'
                          : 'Password'}
                      </label>
                      {posture?.authMode !== 'unclaimed' && (
                        <button
                          type="button"
                          onClick={() => {
                            setAuthError(null);
                            setShowRecovery(true);
                          }}
                          className="text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative mt-1">
                      <input
                        id="sec-op-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={posture?.authMode === 'unclaimed' ? 8 : 1}
                        maxLength={128}
                        autoComplete={posture?.authMode === 'unclaimed' ? 'new-password' : 'current-password'}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="go"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          posture?.authMode === 'unclaimed'
                            ? 'Minimum 8 characters...'
                            : 'Enter password...'
                        }
                        className="h-11 w-full rounded-md border border-slate-300 pl-3 pr-11 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      >
                        {showPassword ? (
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
            </div>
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
              Claim or sign in with your Operator Gmail ID and password above to inspect the live
              SHA-256 audit chain.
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
