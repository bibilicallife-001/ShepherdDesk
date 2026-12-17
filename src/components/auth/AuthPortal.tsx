import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  CalendarCheck2,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  Users,
} from 'lucide-react';
import { useAuth } from '../../state/AuthContext';
import { evaluatePasswordStrength } from '../../utils/validation';
import { ShepherdDeskLogo } from '../brand/ShepherdDeskLogo';
import { Modal } from '../ui/Modal';

type AuthMode = 'signin' | 'register' | 'reset';

const GoogleMark: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
    />
  </svg>
);

export const AuthPortal: React.FC = () => {
  const {
    status,
    firebaseUser,
    sessionError,
    isBusy,
    signInWithEmail,
    registerWithEmail,
    signInWithGoogle,
    resendVerificationEmail,
    checkEmailVerification,
    sendPasswordReset,
    signOut,
    clearSessionError,
  } = useAuth();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);

  const passwordStrength = useMemo(() => evaluatePasswordStrength(password), [password]);

  const activeError = localError || sessionError;

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setLocalError(null);
    setInfoMessage(null);
    clearSessionError();
  };

  const inputCls =
    'w-full min-h-[42px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3.5 py-2 text-sm text-[#111318] dark:text-[#FFFFFF] placeholder-[#68727D] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78]';

  // ── Email Verification Gate ───────────────────────────────────────────────
  if (status === 'email-unverified' && firebaseUser) {
    return (
      <div className="min-h-screen bg-[#F5F6F7] dark:bg-[#111318] text-[#111318] dark:text-[#FFFFFF] flex flex-col justify-center px-4 py-10">
        <div className="max-w-lg w-full mx-auto rounded-2xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-6 sm:p-8 space-y-6 shadow-xs">
          <ShepherdDeskLogo variant="full" showTagline />

          <div className="space-y-2">
            <div className="w-11 h-11 rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/25 border border-[#D4AF37]/30 flex items-center justify-center text-[#075B78] dark:text-[#4BA7C5]">
              <Mail className="w-5 h-5" />
            </div>
            <h1 className="font-heading text-xl font-bold tracking-tight">
              Verify your email address
            </h1>
            <p className="text-sm text-[#68727D] dark:text-[#9BA3AE] leading-relaxed">
              We sent a verification link to{' '}
              <span className="font-semibold text-[#111318] dark:text-[#FFFFFF]">
                {firebaseUser.email}
              </span>
              . Open the link in your inbox, then continue below to complete your profile and church
              workspace setup.
            </p>
          </div>

          {activeError && (
            <div className="rounded-lg border border-[#C74343]/30 bg-[#C74343]/10 px-3.5 py-2.5 text-xs text-[#C74343] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{activeError}</span>
            </div>
          )}

          {verificationNotice && (
            <div className="rounded-lg border border-[#218653]/30 bg-[#218653]/10 px-3.5 py-2.5 text-xs text-[#218653] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{verificationNotice}</span>
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={async () => {
                setLocalError(null);
                setVerificationNotice(null);
                try {
                  const verified = await checkEmailVerification();
                  if (!verified) {
                    setLocalError(
                      'Your email is not marked as verified yet. Please click the link in your email inbox (check spam if needed) and try again.'
                    );
                  }
                } catch {
                  // surfaced via AuthContext
                }
              }}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              {isBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>I have verified my email — Continue</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={async () => {
                setLocalError(null);
                setVerificationNotice(null);
                try {
                  await resendVerificationEmail();
                  setVerificationNotice('Verification link re-sent. Please check your inbox.');
                } catch {
                  // surfaced via AuthContext
                }
              }}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] hover:bg-[#EAF3F6] dark:hover:bg-white/5 text-sm font-medium transition-colors disabled:opacity-60"
            >
              <RefreshCw className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
              <span>Resend verification email</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void signOut()}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 text-xs font-semibold text-[#68727D] hover:text-[#111318] dark:text-[#9BA3AE] dark:hover:text-white"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out or use a different account</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Primary Authentication View ───────────────────────────────────────────
  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMessage(null);
    if (!email.trim() || !password) {
      setLocalError('Please enter both your email address and password.');
      return;
    }
    try {
      await signInWithEmail(email, password);
    } catch {
      // error stored in sessionError
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMessage(null);

    if (!firstName.trim() || !lastName.trim()) {
      setLocalError('First name and last name are required.');
      return;
    }
    if (!email.trim()) {
      setLocalError('A valid email address is required.');
      return;
    }
    if (!passwordStrength.meetsMinimum) {
      setLocalError(
        'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character.'
      );
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Password and confirmation password do not match.');
      return;
    }

    try {
      await registerWithEmail({
        firstName,
        lastName,
        email,
        password,
      });
    } catch {
      // handled in context
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMessage(null);
    if (!email.trim()) {
      setLocalError('Enter your registered email address to receive a reset link.');
      return;
    }
    try {
      await sendPasswordReset(email);
      setInfoMessage(
        'If an account exists for that email address, a password reset link has been sent.'
      );
    } catch {
      // handled in context
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F6F7] dark:bg-[#111318] text-[#111318] dark:text-[#FFFFFF] flex items-center justify-center px-4 py-8 lg:px-8">
      <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Institutional Context Panel */}
        <section className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-6 sm:p-8 flex flex-col justify-between shadow-xs relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#075B78] via-[#D4AF37] to-[#075B78]" aria-hidden="true" />
          <div className="space-y-6">
            <ShepherdDeskLogo variant="full" showTagline />

            <div className="space-y-3 pt-2">
              <p className="text-xs font-semibold text-[#075B78] dark:text-[#E5C158]">
                Church Leadership & Ministry Operations
              </p>
              <h1 className="font-heading text-2xl sm:text-[26px] font-bold tracking-tight leading-snug text-balance">
                Organize your church. Coordinate your ministry.
              </h1>
              <p className="text-sm text-[#68727D] dark:text-[#9BA3AE] leading-relaxed">
                ShepherdDesk helps church leaders manage services, coordinate ministry teams, assign
                responsibilities and keep church activities organized.
              </p>
            </div>

            <div className="space-y-4 pt-4 border-t border-[#E2E5E8] dark:border-[#2A303C]">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#EAF3F6] dark:bg-[#075B78]/25 border border-[#D4AF37]/30 flex items-center justify-center text-[#075B78] dark:text-[#4BA7C5] shrink-0 mt-0.5">
                  <CalendarCheck2 className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold">Services & Ministry Coordination</p>
                  <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] leading-relaxed">
                    Plan monthly and weekly gatherings, appoint service leaders, and keep team
                    checklists on schedule.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#EAF3F6] dark:bg-[#075B78]/25 border border-[#D4AF37]/30 flex items-center justify-center text-[#075B78] dark:text-[#4BA7C5] shrink-0 mt-0.5">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold">Leadership & Team Alignment</p>
                  <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] leading-relaxed">
                    Delegate ministry tasks with clear ownership, schedule leadership meetings, and
                    share internal notices in one place.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-[#E2E5E8] dark:border-[#2A303C] space-y-3">
            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
              Joining an existing church? Sign in with your verified account to access your
              church or request membership.
            </p>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <button
                type="button"
                onClick={() => setLegalModal('privacy')}
                className="font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => setLegalModal('terms')}
                className="font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
              >
                Terms of Service
              </button>
            </div>
          </div>
        </section>

        {/* Right Authentication Form Panel */}
        <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-6 sm:p-8 flex flex-col justify-center shadow-xs">
          {/* Mode Switch Tabs */}
          {mode !== 'reset' && (
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] mb-6">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === 'signin'
                    ? 'bg-white dark:bg-[#181C23] text-[#075B78] dark:text-[#4BA7C5] shadow-xs border border-[#E2E5E8] dark:border-[#2A303C]'
                    : 'text-[#68727D] dark:text-[#9BA3AE] hover:text-[#111318] dark:hover:text-white'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-white dark:bg-[#181C23] text-[#075B78] dark:text-[#4BA7C5] shadow-xs border border-[#E2E5E8] dark:border-[#2A303C]'
                    : 'text-[#68727D] dark:text-[#9BA3AE] hover:text-[#111318] dark:hover:text-white'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          <div className="mb-5">
            <h2 className="font-heading text-xl font-bold tracking-tight">
              {mode === 'signin'
                ? 'Sign in to ShepherdDesk'
                : mode === 'register'
                  ? 'Create your leader account'
                  : 'Reset your password'}
            </h2>
            <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE]">
              {mode === 'signin'
                ? 'Sign in to open your church workspace or complete setup.'
                : mode === 'register'
                  ? 'Create an account with email and password, or continue with Google.'
                  : 'Enter your email address and we will send a password reset link.'}
            </p>
          </div>

          {activeError && (
            <div
              role="alert"
              className="mb-4 rounded-lg border border-[#C74343]/30 bg-[#C74343]/10 px-3.5 py-2.5 text-xs text-[#C74343] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{activeError}</span>
            </div>
          )}

          {infoMessage && (
            <div className="mb-4 rounded-lg border border-[#218653]/30 bg-[#218653]/10 px-3.5 py-2.5 text-xs text-[#218653] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{infoMessage}</span>
            </div>
          )}

          {mode !== 'reset' && (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={async () => {
                  setLocalError(null);
                  setInfoMessage(null);
                  try {
                    await signInWithGoogle();
                  } catch {
                    // handled via sessionError
                  }
                }}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] hover:bg-[#EAF3F6] dark:hover:bg-white/5 text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] transition-colors disabled:opacity-60"
              >
                <GoogleMark />
                <span>Continue with Google</span>
              </button>

              <div className="relative my-5">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-[#E2E5E8] dark:border-[#2A303C]" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-white dark:bg-[#181C23] px-3 text-[#68727D] dark:text-[#9BA3AE]">
                    or continue with email
                  </span>
                </div>
              </div>
            </>
          )}

          {mode === 'signin' && (
            <form onSubmit={handleSignInSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">Email Address</label>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@church.org"
                  className={inputCls}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold">Password</label>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className={`${inputCls} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#68727D] hover:text-[#111318] dark:hover:text-white"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {isBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <span>Sign In</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">
                    First Name <span className="text-[#C74343]">*</span>
                  </label>
                  <input
                    type="text"
                    autoComplete="given-name"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="First name"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">
                    Last Name <span className="text-[#C74343]">*</span>
                  </label>
                  <input
                    type="text"
                    autoComplete="family-name"
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="Last name"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Email Address <span className="text-[#C74343]">*</span>
                </label>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@church.org"
                  className={inputCls}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Password <span className="text-[#C74343]">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create a strong password"
                    className={`${inputCls} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#68727D] hover:text-[#111318] dark:hover:text-white"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {password.length > 0 && (
                  <div className="mt-2 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#68727D] dark:text-[#9BA3AE]">Password strength</span>
                      <span
                        className={`font-semibold ${
                          passwordStrength.score >= 3
                            ? 'text-[#218653]'
                            : passwordStrength.score === 2
                              ? 'text-[#D99521]'
                              : 'text-[#C74343]'
                        }`}
                      >
                        {passwordStrength.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((level) => (
                        <div
                          key={level}
                          className={`h-1.5 rounded-full transition-colors ${
                            passwordStrength.score >= level
                              ? passwordStrength.score >= 3
                                ? 'bg-[#218653]'
                                : passwordStrength.score === 2
                                  ? 'bg-[#D99521]'
                                  : 'bg-[#C74343]'
                              : 'bg-[#E2E5E8] dark:bg-[#2A303C]'
                          }`}
                        />
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                      {(
                        [
                          ['minLength', '8+ characters'],
                          ['hasUppercase', 'Uppercase letter'],
                          ['hasLowercase', 'Lowercase letter'],
                          ['hasNumber', 'Number (0–9)'],
                          ['hasSpecial', 'Special symbol'],
                        ] as const
                      ).map(([key, label]) => {
                        const met = passwordStrength.checks[key];
                        return (
                          <span
                            key={key}
                            className={`inline-flex items-center gap-1 ${
                              met ? 'text-[#218653] font-medium' : ''
                            }`}
                          >
                            <Check className="w-3 h-3 shrink-0" />
                            <span>{label}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Confirm Password <span className="text-[#C74343]">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your password"
                    className={`${inputCls} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#68727D] hover:text-[#111318] dark:hover:text-white"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {confirmPassword.length > 0 && confirmPassword !== password && (
                  <p className="mt-1 text-xs text-[#C74343]">Passwords do not match.</p>
                )}
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {isBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <span>Create Account & Verify Email</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={handleResetSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">Registered Email</label>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@church.org"
                  className={inputCls}
                />
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Send Reset Link</span>}
              </button>

              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="w-full min-h-[40px] text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
              >
                Back to Sign In
              </button>
            </form>
          )}
        </section>
      </div>

      {/* Privacy Policy & Terms of Service Modal */}
      <Modal
        open={legalModal !== null}
        onClose={() => setLegalModal(null)}
        title={legalModal === 'privacy' ? 'Privacy Policy' : 'Terms of Service'}
        subtitle="ShepherdDesk · Church Leadership and Ministry Operations"
        size="md"
        footer={
          <button
            type="button"
            onClick={() => setLegalModal(null)}
            className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
          >
            Close
          </button>
        }
      >
        {legalModal === 'privacy' ? (
          <div className="space-y-3 text-xs text-[#68727D] dark:text-[#CBD5E1] leading-relaxed">
            <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
              How ShepherdDesk protects church and leader information
            </p>
            <p>
              ShepherdDesk collects only the account, contact, and church administration details
              you provide to organize church services, coordinate ministry teams, schedule meetings,
              and track delegated responsibilities.
            </p>
            <p>
              Each registered church maintains its own private workspace. Leadership records,
              service schedules, ministry groups, tasks, and internal announcements are accessible
              only to authorized leaders within that church according to their assigned role.
            </p>
            <p>
              Personal contact details are used strictly for account verification, leadership
              coordination, and workspace administration. ShepherdDesk does not sell personal or
              church records to third parties.
            </p>
          </div>
        ) : (
          <div className="space-y-3 text-xs text-[#68727D] dark:text-[#CBD5E1] leading-relaxed">
            <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
              Terms of Service for Church Workspaces
            </p>
            <p>
              By creating an account or initializing a church workspace in ShepherdDesk, you confirm
              that the information provided is accurate and that you are authorized to coordinate
              operations on behalf of your church.
            </p>
            <p>
              Church Overseers and appointed leaders are responsible for managing leadership
              appointments, ministry assignments, and internal communications appropriately within
              their congregation.
            </p>
            <p>
              ShepherdDesk is designed strictly for non-financial church leadership, service
              planning, and ministry coordination. Access permissions may be updated or revoked at
              any time by an authorized Church Overseer.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
};
