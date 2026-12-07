"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { rescheduleMySauna, staffRescheduleSauna } from "@/app/actions/sauna";

// "Change time" on a sauna booking — for members (up to the free-cancel
// window) and staff (any time). Any start time inside open hours works; the
// message explains a clash and offers the next open time.
export function SaunaRescheduleButton({
  id,
  startIso,
  staff = false,
  minutes,
  lengths = [],
}: {
  id: string;
  startIso: string;
  staff?: boolean;
  // The booking's length now, and the lengths to choose from.
  minutes?: number;
  lengths?: number[];
}) {
  const [len, setLen] = useState(minutes ?? lengths[0] ?? 0);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(startIso.slice(0, 10));
  const [time, setTime] = useState(startIso.slice(11, 16));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  function save() {
    setMsg(null);
    start(async () => {
      const iso = `${date}T${time}:00.000Z`;
      const m = len || undefined;
      const res = staff
        ? await staffRescheduleSauna(id, iso, m)
        : await rescheduleMySauna(id, iso, m);
      if (!res.ok) return setMsg({ ok: false, text: res.error });
      setMsg({ ok: true, text: `Moved to ${res.when} ✓` });
      setOpen(false);
      router.refresh();
    });
  }

  if (!open)
    return (
      <span className="inline-flex flex-col items-end">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setMsg(null);
          }}
          className="text-xs font-medium text-brand-600 hover:underline"
        >
          {lengths.length > 1 ? "Change time / length" : "Change time"}
        </button>
        {msg && <span className="text-xs text-green-700">{msg.text}</span>}
      </span>
    );

  return (
    <div className="w-full rounded-xl border border-ink-200 bg-ink-50 p-3 text-left">
      <p className="text-sm font-medium text-ink-800">
        {lengths.length > 1 ? "Change the time or length…" : "Move this session to…"}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="input w-40 px-2 py-1.5"
          aria-label="New day"
        />
        <input
          type="time"
          step={60}
          value={time}
          onChange={(e) => setTime(e.target.value)}
          className="input w-32 px-2 py-1.5"
          aria-label="New start time"
        />
        {lengths.length > 1 && (
          <select
            value={len}
            onChange={(e) => setLen(Number(e.target.value))}
            className="input w-28 px-2 py-1.5"
            aria-label="Session length"
          >
            {Array.from(new Set([...lengths, ...(minutes ? [minutes] : [])]))
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {n} min
                </option>
              ))}
          </select>
        )}
        <button type="button" disabled={pending} onClick={save} className="btn-primary text-xs">
          {pending ? "Saving…" : "Save new time"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost text-xs">
          Cancel
        </button>
      </div>
      {msg && !msg.ok && <p className="mt-2 text-sm text-red-600">{msg.text}</p>}
      {!staff && (
        <p className="mt-1.5 text-xs text-ink-500">
          You can change your time up until the free-cancellation window before your session.
        </p>
      )}
    </div>
  );
}
