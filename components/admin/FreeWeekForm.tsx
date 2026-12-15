"use client";

import { useFormState, useFormStatus } from "react-dom";
import { saveFreeWeekForm } from "@/app/actions/admin";
import type { FreeWeek } from "@/lib/freeWeek";

function Save() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn-primary text-sm">
      {pending ? "Saving…" : "Save"}
    </button>
  );
}

// CRM → Schedule: free class days (e.g. Grand Opening week).
export function FreeWeekForm({ value }: { value: FreeWeek }) {
  const [state, action] = useFormState(saveFreeWeekForm, {} as { ok?: boolean; message?: string });
  return (
    <form action={action} className="space-y-3">
      <label className="flex items-start gap-2">
        <input type="checkbox" name="enabled" defaultChecked={value.enabled} className="mt-1" />
        <span>
          <span className="font-semibold text-ink-900">Every class is free on these days</span>
          <span className="block text-xs text-ink-600">
            Anyone with an account can book — no membership or credits needed, and nothing is
            used from their plan. Shows “FREE” on the schedule and a banner on the website.
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" name="freeGuests" defaultChecked={value.freeGuests} className="mt-1" />
        <span>
          <span className="font-semibold text-ink-900">Members can bring a guest free</span>
          <span className="block text-xs text-ink-600">
            One free guest per member per class on these days — no guest pass needed or used. Guests
            need a name and phone number.
          </span>
        </span>
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-ink-600">
          Name
          <input name="title" defaultValue={value.title} className="input mt-0.5" />
        </label>
        <label className="text-xs text-ink-600">
          From
          <input type="date" name="from" defaultValue={value.from} className="input mt-0.5" />
        </label>
        <label className="text-xs text-ink-600">
          Through
          <input type="date" name="to" defaultValue={value.to} className="input mt-0.5" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Save />
        {state?.message && <span className="text-sm text-green-700">{state.message}</span>}
      </div>
    </form>
  );
}
