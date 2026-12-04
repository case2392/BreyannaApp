"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormState, useFormStatus } from "react-dom";
import { cancelMemberOffer, createMemberOffer } from "@/app/actions/admin";

export type OfferRow = {
  id: string;
  planName: string;
  price: string;
  status: "open" | "used" | "expired";
  detail: string; // "Until Dec 31" / "Used Dec 4" / "Expired Dec 1"
  note: string | null;
};

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn-primary text-sm">
      {pending ? "Saving…" : "Create special price"}
    </button>
  );
}

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="text-xs font-medium text-brand-600 hover:underline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(link);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          window.prompt("Copy this link:", link);
        }
      }}
    >
      {copied ? "Copied ✓" : "Copy their link"}
    </button>
  );
}

// Member profile: private special prices only this member sees.
export function SpecialOffers({
  userId,
  plans,
  offers,
  currentPlanIds,
}: {
  userId: string;
  plans: { id: string; name: string; price: string; hidden: boolean; monthly: boolean }[];
  offers: OfferRow[];
  currentPlanIds: string[];
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [planId, setPlanId] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const [state, action] = useFormState(
    async (prev: unknown, fd: FormData) => {
      const res = await createMemberOffer(prev, fd);
      if ("ok" in res && res.ok) {
        ref.current?.reset();
        setPlanId("");
        router.refresh();
      }
      return res;
    },
    {} as { ok?: boolean; error?: string; link?: string }
  );
  const plan = plans.find((p) => p.id === planId);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <div className="card p-4">
      <p className="text-sm text-ink-600">
        Give this member their own price on any plan — even one that isn&apos;t for sale.
        Only they see it, on their Plans page. Monthly plans keep this price until you
        change it or they cancel.
      </p>

      {offers.length > 0 && (
        <ul className="mt-3 divide-y divide-ink-100 rounded-xl border border-ink-200">
          {offers.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span>
                <span className="font-medium">{o.planName}</span> · {o.price}
                <span
                  className={`ml-2 badge ${
                    o.status === "open"
                      ? "bg-green-100 text-green-700"
                      : o.status === "used"
                      ? "bg-ink-100 text-ink-600"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {o.status === "open" ? "Waiting for them" : o.status === "used" ? "Claimed" : "Expired"}
                </span>
                <span className="block text-xs text-ink-500">
                  {o.detail}
                  {o.note ? ` · ${o.note}` : ""}
                </span>
              </span>
              {o.status === "open" && (
                <span className="flex items-center gap-3">
                  <CopyLink
                    link={`${origin}/login?next=${encodeURIComponent(`/memberships?offer=${o.id}`)}`}
                  />
                  <button
                    type="button"
                    disabled={pending}
                    className="text-xs font-medium text-ink-500 hover:text-red-600"
                    onClick={() => {
                      if (!confirm("Remove this special price?")) return;
                      start(async () => {
                        await cancelMemberOffer(o.id);
                        router.refresh();
                      });
                    }}
                  >
                    Remove
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <form ref={ref} action={action} className="mt-4 space-y-3">
        <input type="hidden" name="userId" value={userId} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="offer-plan">
              Plan
            </label>
            <select
              id="offer-plan"
              name="planId"
              className="input"
              value={planId}
              onChange={(e) => setPlanId(e.target.value)}
              required
            >
              <option value="">Choose a plan…</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.price}
                  {p.hidden ? " (not for sale)" : ""}
                </option>
              ))}
            </select>
            {plan && currentPlanIds.includes(plan.id) && (
              <p className="mt-1 text-xs text-amber-700">
                They&apos;re already on this plan — to change what they pay, use “Edit
                price” on their membership above instead.
              </p>
            )}
          </div>
          <div>
            <label className="label" htmlFor="offer-price">
              Their price ($){plan?.monthly ? " / month" : ""}
            </label>
            <input
              id="offer-price"
              name="price"
              type="number"
              step="0.01"
              min="0.5"
              className="input"
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="offer-expires">
              Offer ends (optional)
            </label>
            <input id="offer-expires" name="expires" type="date" className="input" />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="offer-note">
              Note (only staff see this)
            </label>
            <input
              id="offer-note"
              name="note"
              className="input"
              maxLength={300}
              placeholder="e.g. Honoring Black Friday price · ministry discount"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" name="notify" defaultChecked />
          Email them a link to claim it
        </label>
        {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
        {state?.ok && (
          <p className="text-sm text-green-700">
            Created ✓ — it&apos;s waiting on their Plans page.
          </p>
        )}
        <Submit />
      </form>
    </div>
  );
}
