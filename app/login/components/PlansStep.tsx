"use client";

import React, { useEffect, useState } from "react";
import { ArrowRight, X } from "lucide-react";
import SpaceLoader from "../../components/SpaceLoader";

export type PlanKey = "monthly" | "yearly";
export type PlanConfig = Record<PlanKey, { amount: number; days: number }>;
export type PayInfo = {
  user_id: string;
  name: string;
  email: string;
  phone?: string | null;
  plan?: string;
  error?: "payment_pending" | "access_expired";
};

type Applied = { code: string; pct: number; isFree: boolean; days: number };
type OpenCoupon = {
  code: string;
  discount_percent: number;
  is_free: boolean;
  free_days: number | null;
  valid_until: string | null;
  description: string;
};

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;
const discounted = (base: number, pct: number) => Math.floor((base * (100 - pct)) / 100);

// FastAPI returns `detail` as a string, or as an array of validation errors (422): always render text.
const errText = (detail: any, fallback: string): string => {
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
  return fallback;
};

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if ((window as any).Razorpay) return resolve(true);
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

/**
 * Plans + coupon + payment, on one page (shown only when PAYMENT_ENABLED).
 * Pick a plan, optionally apply a coupon (typed or chosen from "View all coupons"), see the new amount,
 * then pay with Razorpay (or activate free access with a 100% coupon).
 */
export default function PlansStep({
  info,
  plans,
  apiBase,
  onActivated,
  onBack,
}: {
  info: PayInfo;
  plans: PlanConfig;
  apiBase: string;
  /** Called with the new session once payment (or a free coupon) succeeds. */
  onActivated: (token: string, user: any) => void;
  onBack: () => void;
}) {
  const [plan, setPlan] = useState<PlanKey>(info.plan === "yearly" ? "yearly" : "monthly");
  const [code, setCode] = useState("");
  const [applied, setApplied] = useState<Applied | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");
  const [showList, setShowList] = useState(false);
  const [list, setList] = useState<OpenCoupon[] | null>(null);
  const [listError, setListError] = useState("");

  const base = plans[plan].amount;
  const pct = applied?.pct ?? 0;
  const total = discounted(base, pct);
  const isFree = !!applied?.isFree;
  const yearlySave = Math.round((1 - plans.yearly.amount / (plans.monthly.amount * 12)) * 100);

  const applyCode = async (raw: string) => {
    const value = raw.trim().toUpperCase();
    if (!value) {
      setError("Enter a coupon code first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${apiBase}/auth/validate-coupon`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: info.user_id, code: value, selected_plan: plan }),
      });
      const data = await res.json();
      if (!res.ok) {
        setApplied(null);
        setError(errText(data.detail, "This code is not valid or has expired."));
        return;
      }
      setCode(data.code);
      setApplied({ code: data.code, pct: data.discount_percent, isFree: !!data.is_free, days: data.days });
    } catch {
      setError("Connection error while applying the coupon.");
    } finally {
      setBusy(false);
    }
  };

  const removeCoupon = () => {
    setApplied(null);
    setCode("");
    setError("");
  };

  const openList = async () => {
    setShowList(true);
    setListError("");
    setList(null);
    try {
      const res = await fetch(`${apiBase}/auth/available-coupons?user_id=${encodeURIComponent(info.user_id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(errText(data.detail, "Could not load coupons."));
      setList(data);
    } catch (e: any) {
      setListError(e?.message || "Could not load coupons.");
      setList([]);
    }
  };

  useEffect(() => {
    if (!showList) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setShowList(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showList]);

  const proceed = async () => {
    setError("");
    setPaying(true);
    let checkoutOpen = false; // while Razorpay's window is open, its handler / ondismiss reset `paying`
    try {
      if (isFree && applied) {
        const res = await fetch(`${apiBase}/auth/redeem-coupon`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ user_id: info.user_id, code: applied.code }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(errText(data.detail, "Could not apply this coupon."));
          return;
        }
        onActivated(data.access_token, data.user);
        return;
      }

      if (!(await loadRazorpayScript())) {
        setError("Failed to load the payment window. Check your internet connection and try again.");
        return;
      }
      const orderRes = await fetch(`${apiBase}/auth/create-subscription-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: info.user_id, selected_plan: plan, coupon_code: applied?.code || null }),
      });
      const order = await orderRes.json();
      if (!orderRes.ok) {
        setError(errText(order.detail, "Failed to create the payment order. Please try again."));
        return;
      }

      const rzp = new (window as any).Razorpay({
        key: order.razorpay_key_id,
        amount: order.amount,
        currency: "INR",
        name: "SpaceIO CRM",
        description: `${plan === "monthly" ? "Monthly" : "Yearly"} Plan Subscription`,
        image: "/spaceio_logo.png",
        order_id: order.razorpay_order_id,
        handler: async (response: any) => {
          setPaying(true);
          try {
            const verifyRes = await fetch(`${apiBase}/auth/verify-payment`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                user_id: info.user_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_signature: response.razorpay_signature,
                selected_plan: plan,
              }),
            });
            const verified = await verifyRes.json();
            if (verifyRes.ok) onActivated(verified.access_token, verified.user);
            else setError(errText(verified.detail, "Payment verification failed. Please contact support."));
          } catch {
            setError("Payment verification server connection failed.");
          } finally {
            setPaying(false);
          }
        },
        prefill: { name: info.name, email: info.email, contact: info.phone || "" },
        theme: { color: "#b45309" },
        modal: {
          ondismiss: () => {
            setError("Payment was cancelled. You can try again when you are ready.");
            setPaying(false);
          },
        },
      });
      rzp.open();
      checkoutOpen = true;
    } catch {
      setError("Failed to open the payment window.");
    } finally {
      if (!checkoutOpen) setPaying(false);
    }
  };

  const planCard = (key: PlanKey) => {
    const selected = plan === key;
    const yearly = key === "yearly";
    const amt = plans[key].amount;
    return (
      <button
        key={key}
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={() => setPlan(key)}
        disabled={paying}
        className={`relative text-left rounded-2xl border-2 p-5 transition-all ${
          selected
            ? "border-amber-600 bg-amber-50 ring-4 ring-amber-500/10"
            : "border-slate-200 bg-white hover:border-slate-300"
        }`}
      >
        <span
          className={`absolute right-4 top-4 w-[18px] h-[18px] rounded-full border-2 ${
            selected ? "border-amber-600 bg-[radial-gradient(circle,#b45309_0_45%,transparent_50%)]" : "border-slate-300"
          }`}
        />
        <div className="text-sm font-black text-slate-900">
          {yearly ? "Yearly" : "Monthly"}
          {yearly && (
            <span className="ml-2 align-middle text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
              Save {yearlySave}%
            </span>
          )}
        </div>
        <div className="mt-2 text-3xl font-black text-slate-900 tabular-nums">
          {rupees(amt)} <span className="text-sm font-semibold text-slate-400">/ {yearly ? "year" : "month"}</span>
        </div>
        <div className="text-xs text-slate-500 font-semibold">
          {yearly ? `That is ${rupees(Math.round(amt / 12))} a month` : "Cancel anytime"}
        </div>
        <ul className="mt-3 space-y-1 text-xs text-slate-500 font-medium">
          {(yearly
            ? ["Everything in Monthly", "2 months free", "Priority support"]
            : ["Unlimited estimates and bills", "PDF quotations with your logo", "Client and project tracking"]
          ).map((p) => (
            <li key={p}>
              <span className="text-emerald-600 font-black">✓</span> {p}
            </li>
          ))}
        </ul>
      </button>
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-xl font-black text-slate-900">
          {info.error === "access_expired" ? "Renew your plan" : "Choose your plan"}
        </h3>
        <p className="text-sm text-slate-500 font-medium mt-1">
          Pick a plan, add a coupon if you have one, then continue to payment.
        </p>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-3.5 text-xs font-bold flex items-start gap-2">
          <span className="shrink-0">⚠️</span>
          <span>{error}</span>
        </div>
      )}

      <div role="radiogroup" aria-label="Subscription plans" className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {planCard("monthly")}
        {planCard("yearly")}
      </div>

      <div className="border-t border-dashed border-slate-300 pt-5">
        <div className="flex items-center justify-between mb-1.5">
          <label htmlFor="coupon-code" className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Coupon code
          </label>
          <button
            type="button"
            onClick={openList}
            className="text-xs font-bold text-amber-700 hover:text-amber-800 underline underline-offset-4"
          >
            View all coupons
          </button>
        </div>
        <div className="flex gap-2">
          <input
            id="coupon-code"
            type="text"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              if (applied) setApplied(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), applyCode(code))}
            maxLength={50}
            placeholder="Enter code"
            disabled={busy || paying}
            autoComplete="off"
            className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold uppercase tracking-wider focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15"
          />
          <button
            type="button"
            onClick={() => applyCode(code)}
            disabled={busy || paying || !code.trim()}
            className="h-11 px-5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-sm font-bold disabled:opacity-50 transition-colors"
          >
            {busy ? "Checking…" : "Apply"}
          </button>
        </div>
        {applied && (
          <div className="mt-3 flex items-center justify-between gap-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-3.5 py-2.5 text-xs font-bold">
            <span>
              ✓ <span className="font-mono">{applied.code}</span> applied ·{" "}
              {applied.isFree ? `${applied.days} days free access` : `${applied.pct}% off`}
            </span>
            <button type="button" onClick={removeCoupon} className="underline underline-offset-2">
              Remove
            </button>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-sm tabular-nums">
        <div className="flex justify-between text-slate-600 font-semibold">
          <span>{plan === "monthly" ? "Monthly" : "Yearly"} plan</span>
          <span>{rupees(base)}</span>
        </div>
        {applied && (
          <div className="flex justify-between text-emerald-700 font-bold">
            <span>Coupon discount ({applied.pct}%)</span>
            <span>− {rupees(base - total)}</span>
          </div>
        )}
        <div className="flex justify-between items-baseline border-t border-slate-200 pt-3 font-black text-slate-900">
          <span>Total payable</span>
          <span className="text-2xl">{isFree ? "₹0" : rupees(total)}</span>
        </div>
      </div>

      <button
        type="button"
        onClick={proceed}
        disabled={paying || busy}
        className="w-full flex items-center justify-center gap-2 bg-stone-900 hover:bg-stone-950 text-white font-bold py-3.5 px-4 rounded-xl text-sm shadow-md transition-all disabled:opacity-60 bg-gradient-to-br from-stone-900 to-amber-700 hover:from-stone-950 hover:to-amber-600"
      >
        {paying ? (
          <SpaceLoader fullPage={false} size="sm" />
        ) : isFree ? (
          <>
            <span>Activate free access</span>
            <ArrowRight className="w-4 h-4" />
          </>
        ) : (
          <>
            <span>Proceed to payment ·</span>
            {applied && <span className="line-through opacity-60 font-medium">{rupees(base)}</span>}
            <span>{rupees(total)}</span>
            <ArrowRight className="w-4 h-4" />
          </>
        )}
      </button>
      <p className="text-center text-xs text-slate-400 font-semibold">Secure payment by Razorpay</p>

      <button
        type="button"
        onClick={onBack}
        disabled={paying}
        className="w-full text-center text-xs font-bold text-slate-500 hover:text-slate-700 py-1"
      >
        Return to Sign In
      </button>

      {showList && (
        <div
          className="fixed inset-0 z-[80] bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowList(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Open coupons"
            className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-6 shadow-2xl max-h-[85vh] overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-lg font-black text-slate-900">Open coupons</h4>
                <p className="text-xs text-slate-500 font-medium mt-0.5">Tap one to apply it to your plan.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowList(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg border border-slate-200 bg-slate-50 text-slate-500 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {list === null && <div className="py-8 text-center text-sm text-slate-400 font-semibold">Loading…</div>}
            {listError && <p className="mt-4 text-xs font-bold text-rose-700">{listError}</p>}
            {list && list.length === 0 && !listError && (
              <p className="py-8 text-center text-sm text-slate-500 font-medium">
                There are no open coupons right now. If you have a code, type it in the box.
              </p>
            )}
            {list?.map((c) => (
              <button
                key={c.code}
                type="button"
                onClick={() => {
                  setShowList(false);
                  applyCode(c.code);
                }}
                className="mt-3 w-full flex items-center justify-between gap-3 text-left rounded-xl border border-dashed border-amber-300 bg-amber-50 hover:border-solid px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="font-mono font-extrabold text-sm tracking-wider text-amber-700">{c.code}</div>
                  <div className="text-xs text-slate-500 font-medium">
                    {c.description}
                    {c.valid_until ? ` · valid till ${new Date(c.valid_until).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}
                  </div>
                </div>
                <span className="text-xs font-bold text-amber-700 whitespace-nowrap">Apply →</span>
              </button>
            ))}
            <p className="mt-4 text-[11px] text-slate-400 font-medium">
              Only public offers are listed here. Private or partner codes still work when typed in.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
