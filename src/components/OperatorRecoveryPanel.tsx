import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Mail } from 'lucide-react';
import { SecurityPosture } from '../shared/types';

interface OperatorRecoveryPanelProps {
  posture: SecurityPosture | null;
  onRecovered: (token: string, notice: string, email?: string) => void;
  onCancel: () => void;
}

type RecoveryMethod = 'recovery_key' | 'email_code';

export const OperatorRecoveryPanel: React.FC<OperatorRecoveryPanelProps> = ({
  posture,
  onRecovered,
  onCancel
}) => {
  const [method, setMethod] = useState<RecoveryMethod>(
    posture?.adminEmailRecoveryConfigured && !posture?.recoveryKeyConfigured
      ? 'email_code'
      : 'recovery_key'
  );

  // Recovery key state
  const [recoveryAccountEmail, setRecoveryAccountEmail] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [showRecoveryKey, setShowRecoveryKey] = useState(false);

  // Admin email state
  const [adminEmail, setAdminEmail] = useState('');
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [resetCode, setResetCode] = useState('');
  const [emailInfo, setEmailInfo] = useState<string | null>(null);

  // Shared new password state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function parseResponse<T>(res: Response): Promise<T & { error?: string }> {
    const raw = await res.text();
    if (!raw) {
      return { error: `Server returned HTTP ${res.status} (${res.statusText || 'empty response'}).` } as T & {
        error?: string;
      };
    }
    try {
      return JSON.parse(raw) as T & { error?: string };
    } catch {
      const trimmed = raw.trim();
      if (trimmed.startsWith('<')) {
        return {
          error: `Received an HTML page instead of API JSON (HTTP ${res.status}). Reload the page to refresh your session, or verify /api routes are deployed.`
        } as T & { error?: string };
      }
      const preview = trimmed.replace(/\s+/g, ' ').slice(0, 90);
      return { error: `Unexpected server response (HTTP ${res.status}): ${preview}` } as T & {
        error?: string;
      };
    }
  }

  async function handleRequestEmailCode(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setEmailInfo(null);

    const trimmedEmail = adminEmail.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Enter your authorized operator Gmail ID.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/auth/recover/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmedEmail })
      });
      const data = await parseResponse<{ message?: string; challengeToken?: string }>(res);
      if (!res.ok || !data.challengeToken) {
        setError(data.error || `Unable to send recovery code (HTTP ${res.status}).`);
        return;
      }
      setChallengeToken(data.challengeToken);
      setEmailInfo(
        data.message ||
          'If that Gmail ID matches the authorized operator account, a 6-digit recovery code has been sent.'
      );
    } catch {
      setError('Network error while contacting recovery service.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);

    const cleanedNew = newPassword.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    const cleanedConfirm = confirmPassword.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (cleanedNew.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (cleanedNew !== cleanedConfirm) {
      setError('New password and confirmation do not match.');
      return;
    }

    if (method === 'recovery_key') {
      const cleanedKey = recoveryKey.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
      if (cleanedKey.length < 6) {
        setError('Enter your operator recovery key.');
        return;
      }
    } else {
      if (!challengeToken || !adminEmail.trim() || resetCode.trim().length < 6) {
        setError('Request a recovery code and enter the 6-digit code sent to your Gmail.');
        return;
      }
    }

    setBusy(true);
    try {
      const cleanedRecoveryEmail = recoveryAccountEmail.replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
      const payload =
        method === 'recovery_key'
          ? {
              method: 'recovery_key',
              ...(cleanedRecoveryEmail ? { email: cleanedRecoveryEmail } : {}),
              recoveryKey: recoveryKey.replace(/[\u200B-\u200D\uFEFF]/g, '').trim(),
              newPassword: cleanedNew
            }
          : {
              method: 'email_code',
              email: adminEmail.trim(),
              resetCode: resetCode.trim(),
              challengeToken,
              newPassword: cleanedNew
            };

      const res = await fetch('/api/auth/recover/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await parseResponse<{
        token?: string;
        operatorEmail?: string;
        envOverrideActive?: boolean;
      }>(res);
      if (!res.ok || !data.token) {
        setError(data.error || `Password reset failed (HTTP ${res.status}).`);
        return;
      }

      const notice = data.envOverrideActive
        ? 'Portal password reset for this running server session. Also update OPERATOR_PASSWORD (or OPERATOR_PASSCODE) in Secrets / Environment Variables so it persists across restarts.'
        : 'Operator password reset successfully and signed in.';

      onRecovered(data.token, notice, data.operatorEmail);
    } catch {
      setError('Network error while resetting operator password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Recover Operator Password</h2>
          <p className="text-xs text-slate-500">
            Verify with a recovery key or an authorized Gmail reset code.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back
        </button>
      </div>

      {/* Recovery Method Tabs */}
      <div
        role="tablist"
        aria-label="Recovery method"
        className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={method === 'recovery_key'}
          onClick={() => {
            setMethod('recovery_key');
            setError(null);
          }}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            method === 'recovery_key'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
          Recovery Key
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={method === 'email_code'}
          onClick={() => {
            setMethod('email_code');
            setError(null);
          }}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            method === 'email_code'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Mail className="h-3.5 w-3.5" aria-hidden="true" />
          Operator Gmail
        </button>
      </div>

      {method === 'recovery_key' && (
        <form noValidate onSubmit={(e) => void handleResetSubmit(e)} className="space-y-3">
          {posture && !posture.recoveryKeyConfigured && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              No recovery key is configured on this server yet. Add{' '}
              <span className="font-mono font-semibold">OPERATOR_RECOVERY_KEY</span> in Settings →
              Secrets (or Environment Variables), or generate one inside Security &amp; Audit while
              signed in.
            </div>
          )}

          <div>
            <label htmlFor="rec-email" className="block text-xs font-medium text-slate-700">
              Operator Gmail ID <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="rec-email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={recoveryAccountEmail}
              onChange={(e) => setRecoveryAccountEmail(e.target.value)}
              placeholder="operator@gmail.com"
              className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="rec-key" className="block text-xs font-medium text-slate-700">
              Operator Recovery Key
            </label>
            <div className="relative mt-1">
              <input
                id="rec-key"
                type={showRecoveryKey ? 'text' : 'password'}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                placeholder="PKP-REC-... or configured recovery key"
                className="h-11 w-full rounded-md border border-slate-300 pl-3 pr-11 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowRecoveryKey((prev) => !prev)}
                aria-label={showRecoveryKey ? 'Hide recovery key' : 'Show recovery key'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                {showRecoveryKey ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="rec-new-pass" className="block text-xs font-medium text-slate-700">
              New Password (min 8 chars)
            </label>
            <div className="relative mt-1">
              <input
                id="rec-new-pass"
                type={showNewPassword ? 'text' : 'password'}
                autoComplete="new-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 characters..."
                className="h-11 w-full rounded-md border border-slate-300 pl-3 pr-11 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((prev) => !prev)}
                aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                {showNewPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="rec-confirm-pass" className="block text-xs font-medium text-slate-700">
              Confirm New Password
            </label>
            <input
              id="rec-confirm-pass"
              type={showNewPassword ? 'text' : 'password'}
              autoComplete="new-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password..."
              className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {error && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {busy ? 'Resetting Password...' : 'Verify Recovery Key & Reset Password'}
          </button>
        </form>
      )}

      {method === 'email_code' && (
        <div className="space-y-3">
          {posture && !posture.adminEmailRecoveryConfigured && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              Email recovery is locked to the authorized operator Gmail. Add{' '}
              <span className="font-mono font-semibold">RESEND_API_KEY</span> in Secrets /
              Environment Variables so 6-digit recovery codes can be delivered.
            </div>
          )}

          <form noValidate onSubmit={(e) => void handleRequestEmailCode(e)} className="space-y-2.5">
            <div>
              <label htmlFor="rec-admin-email" className="block text-xs font-medium text-slate-700">
                Operator Gmail ID
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  id="rec-admin-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="operator@gmail.com"
                  className="h-10 flex-1 rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="whitespace-nowrap shrink-0 rounded-md bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {busy && !challengeToken ? 'Sending...' : challengeToken ? 'Resend Code' : 'Send Code'}
                </button>
              </div>
            </div>
          </form>

          {emailInfo && (
            <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>{emailInfo}</span>
            </div>
          )}

          {challengeToken && (
            <form
              noValidate
              onSubmit={(e) => void handleResetSubmit(e)}
              className="space-y-3 border-t border-slate-100 pt-3"
            >
              <div>
                <label htmlFor="rec-email-code" className="block text-xs font-medium text-slate-700">
                  6-Digit Recovery Code
                </label>
                <input
                  id="rec-email-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={12}
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  placeholder="Enter 6-digit code from Gmail"
                  className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm tracking-widest text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="rec-email-new-pass" className="block text-xs font-medium text-slate-700">
                  New Password (min 8 chars)
                </label>
                <div className="relative mt-1">
                  <input
                    id="rec-email-new-pass"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters..."
                    className="h-11 w-full rounded-md border border-slate-300 pl-3 pr-11 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="rec-email-confirm-pass"
                  className="block text-xs font-medium text-slate-700"
                >
                  Confirm New Password
                </label>
                <input
                  id="rec-email-confirm-pass"
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password..."
                  className="mt-1 h-11 w-full rounded-md border border-slate-300 px-3 text-base sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? 'Resetting Password...' : 'Verify Code & Reset Password'}
              </button>
            </form>
          )}

          {error && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
