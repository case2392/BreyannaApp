"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { upgradeMyMembership } from "@/app/actions/checkout";

const $ = (c: number) => `$${Number.isInteger(c / 100) ? c / 100 : (c / 100).toFixed(2)}`;

// "Upgrade" on plans above their current monthly membership: shows exactly
// what they pay today and from their renewal date, then upgrades.
export function UpgradeButton({
  membershipId,
  planId,
  planName,
  fromName,
  todayCents,
  monthlyCents,
  renewsLabel,
}: {
  membershipId: string;
  planId: string;
  planName: string;
  fromName: string;
  todayCents: number;
  monthlyCents: number;
  renewsLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  if (msg?.ok)
    return <p className="rounded-xl bg-green-50 px-3 py-2 text-xs font-medium text-green-800">🎉 {msg.text}</p>;

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn-primary w-full">
        Upgrade · +{$(todayCents)}/mo
      </button>
    );

  return (
    <div className="rounded-xl border border-brand-300 bg-brand-50 p-3 text-left text-xs text-ink-800">
      <p className="text-sm font-semibold">
        Upgrade from {fromName} to {planName}
      </p>
      <ul className="mt-2 space-y-1">
        <li>
          <b>Today:</b> {$(todayCents)} — just the difference
        </li>
        <li>
          <b>From {renewsLabel}:</b> {$(monthlyCents)}/month, on your usual renewal date
        </li>
        <li>Starts right away · same card · cancel anytime</li>
      </ul>
      {msg && !msg.ok && <p className="mt-2 text-red-600">{msg.text}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setMsg(null);
              const res = await upgradeMyMembership(membershipId, planId);
              if (!res.ok) return setMsg({ ok: false, text: res.error });
              setMsg({ ok: true, text: res.message });
              router.push("/memberships?upgraded=1");
              router.refresh();
            })
          }
          className="btn-primary text-xs"
        >
          {pending ? "Upgrading…" : `Upgrade — pay ${$(todayCents)}`}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost text-xs">
          Not now
        </button>
      </div>
    </div>
  );
}
