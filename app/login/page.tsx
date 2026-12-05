"use client";

import React, { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Lock,
  Mail,
  User as UserIcon,
  Phone,
  ArrowRight,
  Eye,
  EyeOff,
  ChevronLeft
} from 'lucide-react';
import SpaceLoader from '../components/SpaceLoader';
import PlansStep, { PayInfo, PlanConfig } from './components/PlansStep';
import GoogleButton from './components/GoogleButton';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1';

/** Switches served by GET /auth/config (set by PAYMENT_ENABLED / EMAIL_VERIFICATION_ENABLED / GOOGLE_CLIENT_ID on the server). */
type AuthConfig = {
  payment_enabled: boolean;
  email_verification_enabled: boolean;
  google_client_id: string | null;
  plans: PlanConfig;
};

const DEFAULT_CONFIG: AuthConfig = {
  payment_enabled: true,
  email_verification_enabled: true,
  google_client_id: null,
  plans: { monthly: { amount: 49900, days: 30 }, yearly: { amount: 499900, days: 365 } },
};

type AuthView = 'login' | 'signup' | 'verify_email' | 'plans' | 'forgot_request' | 'forgot_confirm';

type FieldKey = 'email' | 'password' | 'confirmPassword' | 'name' | 'phone' | 'otpCode' | 'resetToken' | 'newPassword' | 'confirmNewPassword';

type DebouncedInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  /** Debounced: called once the user pauses typing (updates parent state / triggers re-render). */
  onValueChange: (v: string) => void;
  /** Immediate, no re-render: keeps the latest typed value available for submit. */
  onLiveChange?: (v: string) => void;
  transform?: (v: string) => string;
  delay?: number;
};

/**
 * Keeps keystrokes in local state so only this input re-renders while typing.
 * The parent form is updated after `delay` ms of inactivity (and on unmount).
 */
function DebouncedInput({ value, onValueChange, onLiveChange, transform, delay = 300, ...rest }: DebouncedInputProps) {
  const [local, setLocal] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<string | null>(null);
  const lastEmitted = useRef(value);
  const latest = useRef({ onValueChange });
  latest.current = { onValueChange };

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current !== null) {
      lastEmitted.current = pending.current;
      latest.current.onValueChange(pending.current);
      pending.current = null;
    }
  }, []);

  // Pick up programmatic changes from the parent (e.g. logo upload, form reset)
  useEffect(() => {
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      pending.current = null;
      setLocal(value);
    }
  }, [value]);

  useEffect(() => flush, [flush]);

  return (
    <input
      {...rest}
      value={local}
      onChange={(e) => {
        const v = transform ? transform(e.target.value) : e.target.value;
        setLocal(v);
        onLiveChange?.(v);
        pending.current = v;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(flush, delay);
      }}
      onBlur={(e) => {
        flush();
        rest.onBlur?.(e);
      }}
    />
  );
}

const inputCls =
  "w-full bg-white border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-sm font-semibold text-slate-700 focus:border-amber-400 focus:ring-2 focus:ring-amber-100 transition-all outline-none";
const labelCls = "block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5";
const primaryBtn =
  "w-full flex items-center justify-center gap-2 bg-stone-900 hover:bg-stone-950 text-white border border-stone-950 font-bold py-3 px-4 rounded-xl text-sm shadow-md hover:shadow-lg transition-all disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-amber-500/40";

function Divider({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 my-5 text-[10px] font-bold uppercase tracking-widest text-slate-400">
      <span className="h-px flex-1 bg-slate-200" />
      {children}
      <span className="h-px flex-1 bg-slate-200" />
    </div>
  );
}

function FieldError({ msg }: { msg?: string }) {
  return msg ? <p className="mt-1 text-[11px] font-bold text-rose-600">{msg}</p> : null;
}

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawRedirect = searchParams.get('redirect');
  const redirectPath =
    rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') && !rawRedirect.startsWith('/login')
      ? rawRedirect
      : '/dashboard';
  const logoutReason = searchParams.get('reason');

  const [config, setConfig] = useState<AuthConfig>(DEFAULT_CONFIG);
  const [authView, setAuthView] = useState<AuthView>('login');

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Input states
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [payInfo, setPayInfo] = useState<PayInfo | null>(null);

  // OTP & password reset inputs
  const [otpCode, setOtpCode] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");

  // Always-current values (updated on every keystroke without re-rendering); used by submit handlers
  const valuesRef = useRef<Record<FieldKey, string>>({
    email: "", password: "", confirmPassword: "", name: "", phone: "",
    otpCode: "", resetToken: "", newPassword: "", confirmNewPassword: "",
  });
  const live = (k: FieldKey) => (v: string) => { valuesRef.current[k] = v; };
  const resetFields = (...keys: FieldKey[]) => { keys.forEach((k) => { valuesRef.current[k] = ""; }); };

  const goView = (v: AuthView) => {
    setErrorMsg("");
    setSuccessMsg("");
    setFieldErrors({});
    setAuthView(v);
  };

  useEffect(() => {
    if (logoutReason === 'idle') setErrorMsg("You were signed out after a period of inactivity. Please sign in again.");
    else if (logoutReason === 'expired') setErrorMsg("Your session has ended (it expired or you signed in on another device). Please sign in again.");
  }, [logoutReason]);

  // Which steps are on, and whether Google sign-in is available
  useEffect(() => {
    fetch(`${API_BASE_URL}/auth/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => { if (c && c.plans) setConfig(c); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    // If already logged in, check if access has expired
    const token = localStorage.getItem("decocrm_auth_token");
    const rawUser = localStorage.getItem("decocrm_user");
    if (token) {
      if (rawUser) {
        try {
          const u = JSON.parse(rawUser);
          if (u.access_end && new Date(u.access_end) < new Date() && u.role !== 'Admin') {
            localStorage.removeItem("decocrm_auth_token");
            localStorage.removeItem("decocrm_user");
            setErrorMsg("Your account access has expired. Please sign in below to select a plan and renew your subscription.");
            return;
          }
        } catch (e) {}
      }
      router.replace(redirectPath);
    }
  }, [router, redirectPath]);

  /** Store the session and go to the app. New accounts always land on the dashboard (company setup popup). */
  const finishSession = async (token: string, knownUser?: any, isNewAccount = false): Promise<boolean> => {
    let me = knownUser;
    if (!me) {
      // Login/refresh return only the token; load the profile from the user API.
      const meRes = await fetch(`${API_BASE_URL}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      if (!meRes.ok) {
        setErrorMsg("Signed in, but could not load your profile. Please try again.");
        return false;
      }
      me = await meRes.json();
    }
    localStorage.setItem("decocrm_auth_token", token);
    localStorage.setItem("decocrm_user", JSON.stringify(me));
    localStorage.setItem("decocrm_last_active", String(Date.now()));
    setSuccessMsg("Signed in! Redirecting...");
    router.replace(isNewAccount ? '/dashboard' : redirectPath);
    return true;
  };

  const showPlans = (info: PayInfo) => {
    setPayInfo(info);
    setErrorMsg("");
    setSuccessMsg("");
    setAuthView('plans');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const { email, password } = valuesRef.current;
    setLoading(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      if (res.ok) {
        await finishSession(data.access_token);
      } else if (res.status === 402 && data.detail && (data.detail.error === "payment_pending" || data.detail.error === "access_expired")) {
        showPlans({
          user_id: data.detail.user_id, name: data.detail.name, email: data.detail.email,
          phone: data.detail.phone, plan: data.detail.plan, error: data.detail.error,
        });
        setErrorMsg(data.detail.error === "access_expired"
          ? "Your account access has expired. Choose a plan to renew."
          : "Payment pending. Choose a plan to finish setting up your account.");
      } else if (res.status === 403 && data.detail === "email_unverified") {
        setErrorMsg("Your email address is unverified. We've sent a new verification code to your email.");
        setAuthView('verify_email');
        fetch(`${API_BASE_URL}/auth/resend-verification`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        }).catch(() => {});
      } else {
        setErrorMsg(errText(data.detail, "Invalid email or password. Please try again."));
      }
    } catch (err) {
      console.error("Auth error:", err);
      setErrorMsg("Unable to connect to the authentication server. Please verify the backend is active.");
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    const { email, password, confirmPassword, name, phone } = valuesRef.current;
    const errs: Record<string, string> = {};
    if (name.trim().length < 2) errs.name = "Enter your full name.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) errs.email = "Enter a valid email address.";
    if (!/^\+?\d{10,15}$/.test(phone.replace(/[\s-]/g, ''))) errs.phone = "Enter a valid phone number (10 to 15 digits).";
    if (password.length < 8) errs.password = "Use at least 8 characters.";
    if (confirmPassword !== password) errs.confirmPassword = "Passwords do not match.";
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;

    setLoading(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch(`${API_BASE_URL}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          password,
          phone: phone.replace(/[\s-]/g, ''),
          selected_plan: 'monthly',
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(errText(data.detail, "Registration failed. Email might already exist."));
        return;
      }
      // The server decides the next step from PAYMENT_ENABLED / EMAIL_VERIFICATION_ENABLED.
      if (data.next_step === 'verify_email') {
        setSuccessMsg("Account created! A 6-digit verification code has been sent to your email.");
        setAuthView('verify_email');
      } else if (data.next_step === 'plans') {
        showPlans({ user_id: data.user.id, name: data.user.name, email: data.user.email, phone: data.user.phone, plan: 'monthly', error: 'payment_pending' });
      } else if (data.access_token) {
        await finishSession(data.access_token, undefined, true);
      }
    } catch (err) {
      console.error("Auth error:", err);
      setErrorMsg("Unable to connect to the authentication server. Please verify the backend is active.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async (credential: string) => {
    setLoading(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch(`${API_BASE_URL}/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential })
      });
      const data = await res.json();
      if (res.ok) {
        if (data.access_token) {
          await finishSession(data.access_token);
        } else {
          showPlans({ user_id: data.user_id, name: data.name, email: data.email, phone: data.phone, plan: data.plan, error: 'payment_pending' });
        }
      } else if (res.status === 402 && data.detail && (data.detail.error === "payment_pending" || data.detail.error === "access_expired")) {
        showPlans({
          user_id: data.detail.user_id, name: data.detail.name, email: data.detail.email,
          phone: data.detail.phone, plan: data.detail.plan, error: data.detail.error,
        });
      } else {
        setErrorMsg(errText(data.detail, "Google sign-in failed. Please try again."));
      }
    } catch (err) {
      setErrorMsg("Unable to connect to the authentication server. Please verify the backend is active.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const { email, otpCode } = valuesRef.current;
    setLoading(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const res = await fetch(`${API_BASE_URL}/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: otpCode })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(errText(data.detail, "Invalid or expired verification code."));
      }

      resetFields('password', 'confirmPassword', 'otpCode');
      setPassword("");
      setConfirmPassword("");
      setOtpCode("");
      if (data.next_step === 'dashboard' && data.access_token) {
        await finishSession(data.access_token, undefined, true);
      } else {
        showPlans({ user_id: data.user_id, name: data.name, email: data.email, phone: data.phone, plan: data.plan, error: 'payment_pending' });
        setSuccessMsg("Email address verified! Choose a plan to continue.");
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to verify email code.");
    } finally {
      setLoading(false);
    }
  };

  const handleResendCode = async () => {
    const { email } = valuesRef.current;
    if (!email) return;
    setErrorMsg("");
    try {
      await fetch(`${API_BASE_URL}/auth/resend-verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      setSuccessMsg("If that email is registered and unverified, a new code is on its way.");
    } catch {
      setErrorMsg("Could not resend the code. Check your connection and try again.");
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const { email } = valuesRef.current;
    setLoading(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const res = await fetch(`${API_BASE_URL}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(errText(data.detail, "Failed to submit password reset request."));
      }
      setSuccessMsg("Password reset code triggered! If your email is registered, you will receive a code.");
      setAuthView('forgot_confirm');
    } catch (err: any) {
      setErrorMsg(err.message || "Unable to request password reset.");
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const { email, resetToken, newPassword, confirmNewPassword } = valuesRef.current;
    if (newPassword !== confirmNewPassword) {
      setErrorMsg("Passwords do not match. Please re-enter.");
      return;
    }
    setLoading(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const res = await fetch(`${API_BASE_URL}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          token: resetToken,
          new_password: newPassword
        })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(errText(data.detail, "Failed to reset password."));
      }
      setSuccessMsg("Password has been reset successfully! Please sign in with your new password.");
      setAuthView('login');
      resetFields('password', 'newPassword', 'confirmNewPassword', 'resetToken');
      setPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setResetToken("");
    } catch (err: any) {
      setErrorMsg(err.message || "Unable to reset password.");
    } finally {
      setLoading(false);
    }
  };

  const backToSignIn = (
    <button
      type="button"
      onClick={() => { goView('login'); resetFields('otpCode', 'resetToken', 'newPassword', 'confirmNewPassword'); setOtpCode(""); setResetToken(""); setNewPassword(""); setConfirmNewPassword(""); }}
      className="w-full text-center text-xs font-bold text-slate-500 hover:text-slate-750 flex items-center justify-center gap-1 mt-4"
    >
      <ChevronLeft className="w-3.5 h-3.5" />
      <span>Back to Sign In</span>
    </button>
  );

  const passwordToggle = (
    <button
      type="button"
      onClick={() => setShowPassword(!showPassword)}
      aria-label={showPassword ? "Hide password" : "Show password"}
      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded-md focus:outline-none transition-colors"
    >
      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
    </button>
  );

  const nextAfterSignup = config.email_verification_enabled
    ? "email verification"
    : config.payment_enabled ? "plans and payment" : "your dashboard";

  const cardWidth = authView === 'plans' ? 'sm:max-w-2xl' : authView === 'signup' ? 'sm:max-w-xl' : 'sm:max-w-md';

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-amber-50/20 flex flex-col justify-center py-12 sm:px-6 lg:px-8">

      <div className="sm:mx-auto sm:w-full sm:max-w-2xl">
        <div className="flex justify-center items-center gap-3">
          <img
            src="/spaceio_logo.png"
            alt="SpaceIO Logo"
            className="w-10 h-10 object-contain rounded-xl shadow-md"
          />
          <div className="border-l border-slate-200 pl-3">
            <span className="text-xl font-black text-slate-900 tracking-tight leading-none block">SpaceIO</span>
            <span className="text-[10px] text-emerald-700 font-bold uppercase tracking-wider mt-0.5 block">Interior design CRM</span>
          </div>
        </div>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-2xl">
        <div className={`mx-auto w-full ${cardWidth} bg-white/80 backdrop-blur-md py-8 px-4 shadow-card border border-slate-200/50 sm:rounded-2xl sm:px-10`}>

          {errorMsg && authView !== 'plans' && (
            <div className="mb-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-3.5 text-xs font-bold flex items-start gap-2">
              <span className="shrink-0 text-[14px]">⚠️</span>
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl p-3.5 text-xs font-bold flex items-start gap-2">
              <span className="shrink-0 text-[14px]">✨</span>
              <span>{successMsg}</span>
            </div>
          )}

          {authView === 'plans' && payInfo ? (
            /* VIEW: PLANS + COUPON + PAYMENT (only reachable when PAYMENT_ENABLED) */
            <PlansStep
              info={payInfo}
              plans={config.plans}
              apiBase={API_BASE_URL}
              onActivated={(token, user) => { finishSession(token, user, true); }}
              onBack={() => { setPayInfo(null); goView('login'); }}
            />
          ) : authView === 'verify_email' ? (
            /* VIEW: EMAIL VERIFICATION OTP SCREEN (only reachable when EMAIL_VERIFICATION_ENABLED) */
            <div className="space-y-6">
              <div className="text-center">
                <span className="text-3xl">✉️</span>
                <h3 className="text-lg font-black text-slate-900 mt-2">Check your email</h3>
                <p className="text-xs text-slate-500 font-semibold mt-1">We sent a 6-digit code to <span className="text-stone-900 font-bold">{email}</span>. It expires in 15 minutes.</p>
              </div>

              <form onSubmit={handleVerifyEmail} className="space-y-5">
                <div>
                  <label className={`${labelCls} text-center`}>6-Digit Code</label>
                  <DebouncedInput
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={otpCode}
                    onValueChange={setOtpCode}
                    onLiveChange={live('otpCode')}
                    transform={(v) => v.replace(/\D/g, '')}
                    placeholder="e.g. 123456"
                    className="w-full text-center text-lg font-mono font-black bg-white border border-slate-200 rounded-xl px-4 py-3 text-slate-700 tracking-[0.4em] focus:border-amber-400 focus:ring-2 focus:ring-amber-100 transition-all outline-none"
                  />
                </div>

                <button type="submit" disabled={loading} className={primaryBtn}>
                  {loading ? (
                    <SpaceLoader fullPage={false} size="sm" />
                  ) : (
                    <>
                      <span>{config.payment_enabled ? 'Verify & choose plan' : 'Verify & continue'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              <p className="text-center text-xs font-semibold text-slate-500">
                Did not get it?{' '}
                <button type="button" onClick={handleResendCode} className="font-bold text-amber-700 underline underline-offset-2">Resend code</button>
                {' · '}
                <button type="button" onClick={() => goView('signup')} className="font-bold text-amber-700 underline underline-offset-2">Change email</button>
              </p>

              {backToSignIn}
            </div>
          ) : authView === 'signup' ? (
            /* VIEW: SIGN UP */
            <div>
              <div className="mb-5">
                <h3 className="text-xl font-black text-slate-900">Create your account</h3>
                <p className="text-sm text-slate-500 font-medium mt-1">It takes under a minute.</p>
              </div>

              {config.google_client_id && (
                <>
                  <GoogleButton
                    clientId={config.google_client_id}
                    text="signup_with"
                    onCredential={handleGoogle}
                    onError={setErrorMsg}
                  />
                  <Divider>or use email</Divider>
                </>
              )}

              <form onSubmit={handleSignup} noValidate className="space-y-4">
                <div>
                  <label className={labelCls}>Full name <span className="text-rose-500">*</span></label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <DebouncedInput type="text" value={name} onValueChange={setName} onLiveChange={live('name')}
                      placeholder="e.g. Rajesh Kumar" autoComplete="name" className={inputCls} />
                  </div>
                  <FieldError msg={fieldErrors.name} />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Email <span className="text-rose-500">*</span></label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <DebouncedInput type="email" value={email} onValueChange={setEmail} onLiveChange={live('email')}
                        placeholder="you@studio.in" autoComplete="email" className={inputCls} />
                    </div>
                    <FieldError msg={fieldErrors.email} />
                  </div>
                  <div>
                    <label className={labelCls}>Phone number <span className="text-rose-500">*</span></label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <DebouncedInput type="tel" value={phone} onValueChange={setPhone} onLiveChange={live('phone')}
                        placeholder="e.g. 9820012345" autoComplete="tel" className={inputCls} />
                    </div>
                    <FieldError msg={fieldErrors.phone} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Password <span className="text-rose-500">*</span></label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <DebouncedInput type={showPassword ? "text" : "password"} value={password} onValueChange={setPassword}
                        onLiveChange={live('password')} placeholder="At least 8 characters" autoComplete="new-password"
                        className={`${inputCls} pr-10`} />
                      {passwordToggle}
                    </div>
                    <FieldError msg={fieldErrors.password} />
                  </div>
                  <div>
                    <label className={labelCls}>Re-enter password <span className="text-rose-500">*</span></label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <DebouncedInput type={showPassword ? "text" : "password"} value={confirmPassword} onValueChange={setConfirmPassword}
                        onLiveChange={live('confirmPassword')} placeholder="Repeat password" autoComplete="new-password"
                        className={inputCls} />
                    </div>
                    <FieldError msg={fieldErrors.confirmPassword} />
                  </div>
                </div>

                <button type="submit" disabled={loading} className={primaryBtn}>
                  {loading ? (
                    <SpaceLoader fullPage={false} size="sm" />
                  ) : (
                    <>
                      <span>Create account</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              <p className="mt-3 text-center text-xs text-slate-400 font-semibold">Next: <span className="text-slate-600 font-bold">{nextAfterSignup}</span></p>
              <p className="mt-5 text-center text-xs font-semibold text-slate-500">
                Already have an account?{' '}
                <button type="button" onClick={() => goView('login')} className="font-bold text-amber-700 underline underline-offset-2">Sign in</button>
              </p>
            </div>
          ) : authView === 'forgot_request' ? (
            /* VIEW: FORGOT PASSWORD EMAIL REQUEST */
            <div className="space-y-6">
              <div className="text-center">
                <span className="text-3xl">🔑</span>
                <h3 className="text-lg font-black text-slate-900 mt-2">Reset Password</h3>
                <p className="text-xs text-slate-500 font-semibold mt-1">Enter your registered email address and we'll send you a 6-digit OTP code to verify and set a new password.</p>
              </div>

              <form onSubmit={handleRequestReset} className="space-y-5">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <DebouncedInput
                      type="email"
                      required
                      value={email}
                      onValueChange={setEmail}
                      onLiveChange={live('email')}
                      placeholder="e.g. hello@withspaceio.in"
                      className="w-full bg-white border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-sm font-semibold text-slate-700 focus:border-amber-400 focus:ring-2 focus:ring-amber-100 transition-all outline-none"
                    />
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full flex items-center justify-center gap-2 bg-stone-900 hover:bg-stone-950 text-white font-bold py-3 px-4 rounded-xl text-sm shadow-md hover:shadow-lg transition-all disabled:opacity-60 focus:outline-none"
                  >
                    {loading ? (
                      <SpaceLoader fullPage={false} size="sm" />
                    ) : (
                      <>
                        <span>Send Reset Code</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </form>

              <button
                onClick={() => {
                  setAuthView('login');
                  setErrorMsg("");
                  setSuccessMsg("");
                }}
                className="w-full text-center text-xs font-bold text-slate-500 hover:text-slate-750 flex items-center justify-center gap-1 mt-4"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Back to Sign In</span>
              </button>
            </div>
          ) : authView === 'forgot_confirm' ? (
            /* VIEW: PASSWORD RESET TOKEN & NEW PASSWORD FORM */
            <div className="space-y-6">
              <div className="text-center">
                <span className="text-3xl">🔒</span>
                <h3 className="text-lg font-black text-slate-900 mt-2">Set New Password</h3>
                <p className="text-xs text-slate-500 font-semibold mt-1">We have sent a reset verification code to <span className="font-bold text-stone-900">{email}</span>. Fill in the code and your new credentials below.</p>
              </div>

              <form onSubmit={handleConfirmReset} className="space-y-5">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5 text-center">
                    6-Digit Verification Code
                  </label>
                  <DebouncedInput
                    type="text"
                    required
                    maxLength={6}
                    value={resetToken}
                    onValueChange={setResetToken}
                    onLiveChange={live('resetToken')}
                    transform={(v) => v.replace(/\D/g, '')}
                    placeholder="e.g. 123456"
                    className="w-full text-center text-base font-mono font-bold bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-slate-700 tracking-[0.3em] focus:border-amber-400 focus:ring-2 focus:ring-amber-100 transition-all outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <DebouncedInput
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={6}
                      value={newPassword}
                      onValueChange={setNewPassword}
                      onLiveChange={live('newPassword')}
                      placeholder="••••••••"
                      className="w-full bg-white border border-slate-200 rounded-xl pl-10 pr-10 py-2.5 text-sm font-semibold text-slate-700 focus:border-amber-400 focus:ring-2 focus:ring-amber-100 transition-all outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded-md focus:outline-none"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <DebouncedInput
                      type={showPassword ? "text" : "password"}
                      required
                      value={confirmNewPassword}
                      onValueChange={setConfirmNewPassword}
                      onLiveChange={live('confirmNewPassword')}
                      placeholder="••••••••"
                      className="w-full bg-white border border-slate-200 rounded-xl pl-10 pr-10 py-2.5 text-sm font-semibold text-slate-700 focus:border-amber-400 focus:ring-2 focus:ring-amber-100 transition-all outline-none"
                    />
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full flex items-center justify-center gap-2 bg-stone-900 hover:bg-stone-950 text-white font-bold py-3 px-4 rounded-xl text-sm shadow-md hover:shadow-lg transition-all disabled:opacity-60 focus:outline-none"
                  >
                    {loading ? (
                      <SpaceLoader fullPage={false} size="sm" />
                    ) : (
                      <>
                        <span>Reset Password</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </form>

              <button
                onClick={() => {
                  setAuthView('login');
                  setErrorMsg("");
                  setSuccessMsg("");
                  resetFields('resetToken', 'newPassword', 'confirmNewPassword');
                  setResetToken("");
                  setNewPassword("");
                  setConfirmNewPassword("");
                }}
                className="w-full text-center text-xs font-bold text-slate-500 hover:text-slate-750 flex items-center justify-center gap-1 mt-4"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Back to Sign In</span>
              </button>
            </div>
          ) : (
            /* VIEW: SIGN IN */
            <div>
              <div className="mb-5">
                <h3 className="text-xl font-black text-slate-900">Welcome back</h3>
                <p className="text-sm text-slate-500 font-medium mt-1">Sign in to manage your projects, estimates and bills.</p>
              </div>

              <form onSubmit={handleLogin} className="space-y-5">
                <div>
                  <label className={labelCls}>Email Address</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <DebouncedInput type="email" required value={email} onValueChange={setEmail} onLiveChange={live('email')}
                      placeholder="e.g. hello@withspaceio.in" autoComplete="email" className={inputCls} />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">Password</label>
                    <button type="button" onClick={() => goView('forgot_request')}
                      className="text-[11px] font-black text-amber-600 hover:text-amber-700 transition-colors">
                      Forgot Password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <DebouncedInput type={showPassword ? "text" : "password"} required value={password} onValueChange={setPassword}
                      onLiveChange={live('password')} placeholder="••••••••" autoComplete="current-password"
                      className={`${inputCls} pr-10`} />
                    {passwordToggle}
                  </div>
                </div>

                <button type="submit" disabled={loading} className={primaryBtn}>
                  {loading ? (
                    <SpaceLoader fullPage={false} size="sm" />
                  ) : (
                    <>
                      <span>Sign In</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              {config.google_client_id && (
                <>
                  <Divider>or</Divider>
                  <GoogleButton
                    clientId={config.google_client_id}
                    text="continue_with"
                    onCredential={handleGoogle}
                    onError={setErrorMsg}
                  />
                </>
              )}

              <p className="mt-6 mb-2 text-center text-xs font-semibold text-slate-500">New to SpaceIO?</p>
              <button
                type="button"
                onClick={() => goView('signup')}
                className="w-full flex items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-bold py-3 px-4 rounded-xl text-sm transition-all"
              >
                Sign up
              </button>
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="mt-8 text-center text-xs text-slate-400 font-bold flex justify-center items-center gap-1.5" style={{ animationDelay: '0.1s' }}>
          <span>Powered by</span>
          <img src="/spaceio_logo.png" alt="SpaceIO Logo" className="h-4 object-contain opacity-60 hover:opacity-100 transition-opacity" />
          <span className="text-slate-500">SpaceIO CRM</span>
        </div>
      </div>
    </div>
  );
}

// FastAPI returns `detail` as a string, or as an array of validation errors (422): always render text.
const errText = (detail: any, fallback: string): string => {
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail) && detail[0]?.msg) {
    const field = Array.isArray(detail[0].loc) ? String(detail[0].loc[detail[0].loc.length - 1]) : '';
    return field ? `${field}: ${detail[0].msg}` : String(detail[0].msg);
  }
  return fallback;
};

export default function LoginPage() {
  return (
    <Suspense fallback={
      <SpaceLoader loading={true} text="Loading Authentication..." />
    }>
      <LoginFormContent />
    </Suspense>
  );
}

