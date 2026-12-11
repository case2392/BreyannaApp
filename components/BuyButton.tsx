"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  startCheckout,
  openBillingPortal,
  cancelMembership,
  pauseMembership,
} from "@/app/actions/checkout";
import { ReasonDialog } from "@/components/ReasonDialog";

// returnTo: where to come back after paying (e.g. "/sauna?slot=…" to finish a
// sauna booking). Defaults to the plans page.
export function BuyButton({
  planId,
  returnTo,
  label = "Get this plan",
  className = "btn-primary w-full",
  onGranted,
  offerId,
  giftId,
}: {
  planId: string;
  offerId?: string;
  // A "% off membership" gift card to apply.
  giftId?: string;
  returnTo?: string;
  label?: string;
  className?: string;
  onGranted?: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  function buy() {
    setError(null);
    startTransition(async () => {
      const res = await startCheckout(planId, returnTo, offerId, giftId);
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        return;
      }
      if (res.url) {
        // Real Stripe checkout — send the member to the secure payment page.
        window.location.href = res.url;
      } else {
        // Instant-grant fallback (Stripe not configured yet).
        onGranted?.();
        router.refresh();
      }
    });
  }

  return (
    <div>
      <button onClick={buy} disabled={pending} className={className}>
        {pending ? "One moment…" : label}
      </button>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}

// "Pause or cancel" for a member's plan. Monthly plans can be paused for
// 1–3 months or cancelled (they keep access to the end of the paid month);
// packs can be cancelled. A reason is always asked for.
export function CancelPlanButton({
  membershipId,
  monthly = false,
  paidThrough,
}: {
  membershipId: string;
  monthly?: boolean;
  paidThrough?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"PAUSE" | "CANCEL">(monthly ? "PAUSE" : "CANCEL");
  const [months, setMonths] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const router = useRouter();

  function confirm(reason: string) {
    setError(null);
    startTransition(async () => {
      if (mode === "PAUSE") {
        const res = await pauseMembership(membershipId, months, reason);
        if (!res.ok) return setError(res.error ?? "Something went wrong.");
        setDone(`Paused ✓ — from ${res.from} until ${res.until}. It starts again on its own.`);
      } else {
        const res = await cancelMembership(membershipId, reason);
        if (!res.ok) return setError(res.error ?? "Something went wrong.");
        setDone(monthly ? `Cancelled ✓ — you keep access until ${paidThrough}.` : "Cancelled ✓");
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      {done ? (
        <span className="text-xs font-medium text-green-700">{done}</span>
      ) : (
        <button
          onClick={() => setOpen(true)}
          disabled={pending}
          className="text-xs font-medium text-ink-500 hover:text-red-600"
        >
          {monthly ? "Pause or cancel" : "Cancel"}
        </button>
      )}
      {open && (
        <ReasonDialog
          title={monthly ? "Pause or cancel your membership" : "Cancel this plan?"}
          reasons={
            monthly
              ? ["Busy season", "Cost", "Injury / health", "Pregnancy / new baby", "Moving", "Not using it enough", "Other"]
              : ["Bought the wrong one", "Not using it", "Moving", "Other"]
          }
          confirmLabel={mode === "PAUSE" ? `Pause for ${months} month${months === 1 ? "" : "s"}` : "Cancel membership"}
          pending={pending}
          error={error}
          onConfirm={confirm}
          onClose={() => setOpen(false)}
        >
          {monthly ? (
            <div className="mt-4 space-y-2">
              <label className="flex items-start gap-2 rounded-xl border border-ink-200 p-3 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50">
                <input type="radio" checked={mode === "PAUSE"} onChange={() => setMode("PAUSE")} className="mt-1" />
                <span>
                  <b>Pause</b> — take a break and keep your price
                  <span className="mt-1 flex gap-1.5">
                    {[1, 2, 3].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => {
                          setMode("PAUSE");
                          setMonths(n);
                        }}
                        className={`rounded-full border px-2.5 py-0.5 text-xs ${
                          mode === "PAUSE" && months === n
                            ? "border-brand-500 bg-brand-500 text-white"
                            : "border-ink-200 text-ink-700"
                        }`}
                      >
                        {n} month{n === 1 ? "" : "s"}
                      </button>
                    ))}
                  </span>
                  <span className="mt-1 block text-xs text-ink-500">
                    Starts after {paidThrough}. No charges or class access while paused; it
                    starts again on its own.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 rounded-xl border border-ink-200 p-3 text-sm has-[:checked]:border-red-300 has-[:checked]:bg-red-50">
                <input type="radio" checked={mode === "CANCEL"} onChange={() => setMode("CANCEL")} className="mt-1" />
                <span>
                  <b>Cancel</b>
                  <span className="block text-xs text-ink-500">
                    You keep access until {paidThrough} and won&apos;t be charged again. If you
                    rejoin later, it&apos;s at the price at that time.
                  </span>
                </span>
              </label>
            </div>
          ) : (
            <p className="mt-2 text-sm text-ink-600">Any unused credits on it will be lost.</p>
          )}
        </ReasonDialog>
      )}
    </>
  );
}

export function ManageBillingButton() {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function open() {
    setError(null);
    startTransition(async () => {
      const res = await openBillingPortal();
      if (res.ok && res.url) window.location.href = res.url;
      else setError(res.error ?? "Unavailable.");
    });
  }

  return (
    <div>
      <button onClick={open} disabled={pending} className="btn-secondary text-sm">
        {pending ? "Opening…" : "Manage billing"}
      </button>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
