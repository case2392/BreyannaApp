"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormState, useFormStatus } from "react-dom";
import {
  saveIntroSettingsForm,
  setIntroReachedOut,
  staffIntroChangePlan,
  staffIntroSetContinuing,
} from "@/app/actions/intro";

const shortDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });

export function IntroReachedOut({ id, reachedOutAt }: { id: string; reachedOutAt: string | null }) {
  const [at, setAt] = useState(reachedOutAt);
  const [pending, start] = useTransition();
  return (
    <label
      className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-1 text-xs font-medium ${
        at ? "border-green-400 bg-green-50 text-green-800" : "border-ink-200 bg-white text-ink-700 hover:border-brand-400"
      }`}
    >
      <input
        type="checkbox"
        className="h-4 w-4 accent-green-600"
        checked={Boolean(at)}
        disabled={pending}
        aria-label="Reached out"
        onChange={() => {
          const next = !at;
          setAt(next ? new Date().toISOString() : null);
          start(async () => {
            const res = await setIntroReachedOut(id, next);
            setAt(res.at);
          });
        }}
      />
      {at ? `Reached out · ${shortDay(at)}` : "Reached out"}
    </label>
  );
}

// Staff: change what they continue with, or whether they continue.
export function IntroStaffControls({
  id,
  planId,
  continuing,
  plans,
}: {
  id: string;
  planId: string;
  continuing: boolean;
  plans: { id: string; label: string }[];
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setErr(null);
      const r = await fn();
      if (!r.ok) setErr(r.error ?? "Something went wrong.");
      router.refresh();
    });
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <select
        className="input w-auto px-2 py-1 text-xs"
        value={planId}
        disabled={pending || !continuing}
        onChange={(e) => run(() => staffIntroChangePlan(id, e.target.value))}
        aria-label="Continues with"
      >
        {plans.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (continuing && !confirm("Mark as not continuing? They won't be charged when the intro ends.")) return;
          run(() => staffIntroSetContinuing(id, !continuing));
        }}
        className="font-medium text-ink-500 hover:text-brand-700"
      >
        {continuing ? "Set to not continue" : "Set to continue"}
      </button>
      {err && <span className="text-red-600">{err}</span>}
    </div>
  );
}

function Save() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn-primary text-sm">
      {pending ? "Saving…" : "Save"}
    </button>
  );
}

export function IntroSettingsForm({
  fixedStart,
  fixedEnd,
  fixedUntil,
  priceCents,
  days,
  introPlanId,
  reminderDays,
  plans,
}: {
  priceCents: number;
  days: number;
  introPlanId: string | null;
  reminderDays: number;
  plans: { id: string; name: string }[];
  fixedStart: string | null;
  fixedEnd: string | null;
  fixedUntil: string | null;
}) {
  const [state, action] = useFormState(saveIntroSettingsForm, {} as { ok?: boolean; error?: string });
  const [useFixed, setUseFixed] = useState(Boolean(fixedStart && fixedEnd && fixedUntil));
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-4">
      <label className="text-xs text-ink-600">
        Intro price ($)
        <input name="price" type="number" step="1" min="1" defaultValue={priceCents / 100} className="input mt-0.5" />
      </label>
      <label className="text-xs text-ink-600">
        Length (days)
        <input name="days" type="number" min="3" max="60" defaultValue={days} className="input mt-0.5" />
      </label>
      <label className="text-xs text-ink-600">
        Gives them
        <select name="introPlanId" defaultValue={introPlanId ?? ""} className="input mt-0.5">
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs text-ink-600">
        Reminder (days before end)
        <input name="reminderDays" type="number" min="1" max="7" defaultValue={reminderDays} className="input mt-0.5" />
      </label>
      <div className="rounded-xl border border-ink-200 p-3 sm:col-span-4">
        <label className="flex items-center gap-2 text-sm font-medium text-ink-800">
          <input type="checkbox" name="useFixed" checked={useFixed} onChange={(e) => setUseFixed(e.target.checked)} />
          Fixed dates (e.g. Grand Opening)
        </label>
        <p className="mt-0.5 text-xs text-ink-500">
          Anyone who buys through the “for purchases through” date gets these exact dates, whenever they
          pay. After that, intros run the length above from the day they pay.
        </p>
        {useFixed && (
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-ink-600">
              Intro starts
              <input type="date" name="fixedStart" defaultValue={fixedStart ?? ""} className="input mt-0.5" />
            </label>
            <label className="text-xs text-ink-600">
              Last intro day
              <input type="date" name="fixedEnd" defaultValue={fixedEnd ?? ""} className="input mt-0.5" />
            </label>
            <label className="text-xs text-ink-600">
              For purchases through
              <input type="date" name="fixedUntil" defaultValue={fixedUntil ?? ""} className="input mt-0.5" />
            </label>
          </div>
        )}
      </div>
      <div className="flex items-center gap-3 sm:col-span-4">
        <Save />
        {state?.error && <span className="text-sm text-red-600">{state.error}</span>}
        {state?.ok && <span className="text-sm text-green-700">Saved ✓</span>}
      </div>
    </form>
  );
}
