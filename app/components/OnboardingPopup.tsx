"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Loader2 } from "lucide-react";
import { api, readStoredUser, storeUser, StoredUser } from "../lib/api";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const IMAGE_MAX_BYTES = 1024 * 1024;

type ImageKey = "logo" | "signature" | "stamp";

const field =
  "w-full bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15";

/**
 * First-visit company setup (logo, policy, signature, stamp). Shown on the dashboard until it is
 * finished or skipped. Either button calls POST /auth/onboarding/complete, which sends the welcome email once.
 */
export default function OnboardingPopup() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [images, setImages] = useState<Record<ImageKey, string>>({ logo: "", signature: "", stamp: "" });
  const [estimateTerms, setEstimateTerms] = useState("");
  const [billingTerms, setBillingTerms] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "skip">("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (pathname !== "/dashboard") return setOpen(false);
    // Only accounts created with the new flow carry onboarding_done === false (older accounts are never prompted).
    setOpen(readStoredUser()?.onboarding_done === false);
  }, [pathname]);

  if (!open) return null;

  const added =
    Object.values(images).filter(Boolean).length + (estimateTerms.trim() ? 1 : 0) + (billingTerms.trim() ? 1 : 0);

  const onImage = (key: ImageKey, label: string) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) return setError(`The ${label} must be a PNG, JPG, WebP or GIF image.`);
    if (file.size > IMAGE_MAX_BYTES) return setError(`The ${label} must be under 1 MB.`);
    setError("");
    const reader = new FileReader();
    reader.onload = () => setImages((prev) => ({ ...prev, [key]: String(reader.result) }));
    reader.readAsDataURL(file);
  };

  const finish = async (skipped: boolean) => {
    setBusy(skipped ? "skip" : "save");
    setError("");
    try {
      if (!skipped && added > 0) {
        const body: Record<string, string> = {};
        if (images.logo) body.company_logo = images.logo;
        if (images.signature) body.signature = images.signature;
        if (images.stamp) body.stamp = images.stamp;
        if (estimateTerms.trim()) body.general_terms = estimateTerms.trim();
        if (billingTerms.trim()) body.billing_terms = billingTerms.trim();
        await api("/auth/profile", { method: "PUT", body: JSON.stringify(body) });
      }
      const me = await api<StoredUser>("/auth/onboarding/complete", {
        method: "POST",
        body: JSON.stringify({ skipped }),
      });
      storeUser(me);
      setOpen(false);
    } catch (err: any) {
      setError(err?.message || "Something went wrong. Try again.");
    } finally {
      setBusy("");
    }
  };

  const drop = (key: ImageKey, title: string, sub: string, compact = false) => (
    <label
      className={`relative grid place-items-center text-center gap-0.5 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 hover:border-amber-500 cursor-pointer text-slate-500 text-xs ${
        compact ? "min-h-[88px] p-3" : "min-h-[96px] p-4"
      }`}
    >
      {images[key] ? (
        <>
          <img src={images[key]} alt={title} className="max-h-14 max-w-full object-contain rounded [background:#fff]" />
          <span>Tap to replace</span>
        </>
      ) : (
        <>
          <b className="text-slate-800 text-[13px]">{title}</b>
          <span>{sub}</span>
        </>
      )}
      <input type="file" accept={IMAGE_TYPES.join(",")} className="sr-only" onChange={onImage(key, title.toLowerCase())} />
    </label>
  );

  return (
    <div className="fixed inset-0 z-[80] bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Set up your company"
        className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92vh] overflow-auto p-6"
      >
        <h2 className="text-xl font-black text-slate-900">Set up your company</h2>
        <p className="text-sm text-slate-500 font-medium mt-1">
          Add these now and they appear on every estimate and bill. You can change them any time in Profile.
        </p>

        {error && (
          <div className="mt-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-3 text-xs font-bold">{error}</div>
        )}

        <div className="flex items-baseline justify-between mt-5 mb-2">
          <h3 className="text-sm font-bold text-slate-900">Company logo</h3>
          <span className="text-[11px] font-bold text-slate-400">PNG, JPG or WebP · up to 1 MB</span>
        </div>
        {drop("logo", "Upload company logo", "Click to browse")}

        <div className="flex items-baseline justify-between mt-5 mb-2">
          <h3 className="text-sm font-bold text-slate-900">Policy and terms</h3>
          <span className="text-[11px] font-bold text-slate-400">Printed at the bottom of documents</span>
        </div>
        <div className="space-y-3">
          <label className="block">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Estimate terms</span>
            <textarea
              rows={3}
              maxLength={20000}
              value={estimateTerms}
              onChange={(e) => setEstimateTerms(e.target.value)}
              placeholder="e.g. 50% advance before work starts. Quote valid for 15 days."
              className={`${field} mt-1 resize-y`}
            />
          </label>
          <label className="block">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Billing terms</span>
            <textarea
              rows={3}
              maxLength={20000}
              value={billingTerms}
              onChange={(e) => setBillingTerms(e.target.value)}
              placeholder="e.g. Balance due within 7 days of handover."
              className={`${field} mt-1 resize-y`}
            />
          </label>
        </div>

        <div className="flex items-baseline justify-between mt-5 mb-2">
          <h3 className="text-sm font-bold text-slate-900">Signature and stamp</h3>
          <span className="text-[11px] font-bold text-slate-400">Printed on bills</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {drop("signature", "Signature", "Upload image", true)}
          {drop("stamp", "Company stamp", "Upload image", true)}
        </div>

        <div className="mt-6 pt-4 border-t border-slate-200 flex gap-3">
          <button
            type="button"
            onClick={() => finish(true)}
            disabled={!!busy}
            className="flex-1 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-sm font-bold disabled:opacity-60"
          >
            {busy === "skip" ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : "Skip now"}
          </button>
          <button
            type="button"
            onClick={() => finish(false)}
            disabled={!!busy}
            className="flex-1 h-11 rounded-xl bg-gradient-to-br from-stone-900 to-amber-700 hover:from-stone-950 hover:to-amber-600 text-white text-sm font-bold disabled:opacity-60"
          >
            {busy === "save" ? (
              <Loader2 className="w-4 h-4 animate-spin mx-auto" />
            ) : (
              <>Save and finish <span className="opacity-80 font-semibold">({added} of 5 added)</span></>
            )}
          </button>
        </div>
        <p className="mt-3 text-center text-xs text-slate-400 font-medium">Either way, we send you a welcome email next.</p>
      </div>
    </div>
  );
}
