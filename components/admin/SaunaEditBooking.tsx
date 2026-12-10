"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { staffEditSauna } from "@/app/actions/sauna";

export type EditProgramOption = { key: string; name: string; emoji: string; minutes: number };

// Staff: edit a member's sauna booking — day, time, length, private/open and
// health program. The server checks the new time like a new booking.
export function SaunaEditBooking({
  id,
  startIso,
  minutes,
  privacy,
  program,
  programs,
  lengths,
}: {
  id: string;
  startIso: string;
  minutes: number;
  privacy: string;
  program: string | null;
  programs: EditProgramOption[];
  lengths: number[];
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(startIso.slice(0, 10));
  const [time, setTime] = useState(startIso.slice(11, 16));
  const [prog, setProg] = useState(program ?? "");
  const [len, setLen] = useState(minutes);
  const [priv, setPriv] = useState<"PRIVATE" | "OPEN">(privacy === "OPEN" ? "OPEN" : "PRIVATE");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const chosen = programs.find((p) => p.key === prog);
  // Just-sauna lengths, plus the booking's current length.
  const lengthOptions = Array.from(new Set([...lengths, ...(program ? [] : [minutes])])).sort((a, b) => a - b);

  function reset() {
    setDate(startIso.slice(0, 10));
    setTime(startIso.slice(11, 16));
    setProg(program ?? "");
    setLen(minutes);
    setPriv(privacy === "OPEN" ? "OPEN" : "PRIVATE");
  }

  function save() {
    setMsg(null);
    start(async () => {
      const res = await staffEditSauna(id, {
        startsAt: `${date}T${time}:00.000Z`,
        program: prog || null,
        minutes: prog ? undefined : len,
        privacy: priv,
      });
      if (!res.ok) return setMsg({ ok: false, text: res.error });
      setMsg({ ok: true, text: `Updated ✓ ${res.when}` });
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
            reset();
            setOpen(true);
            setMsg(null);
          }}
          className="text-xs font-medium text-brand-600 hover:underline"
        >
          ✏️ Edit
        </button>
        {msg && <span className="max-w-[16rem] text-right text-xs text-green-700">{msg.text}</span>}
      </span>
    );

  return (
    <div className="w-full rounded-xl border border-ink-200 bg-ink-50 p-3 text-left">
      <p className="text-sm font-semibold text-ink-800">Edit this sauna session</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-ink-600">
          Day
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="input mt-0.5 px-2 py-1.5"
          />
        </label>
        <label className="text-xs text-ink-600">
          Start time
          <input
            type="time"
            step={60}
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="input mt-0.5 px-2 py-1.5"
          />
        </label>
        <label className="text-xs text-ink-600">
          Health program
          <select
            value={prog}
            onChange={(e) => setProg(e.target.value)}
            className="input mt-0.5 px-2 py-1.5"
            aria-label="Health program"
          >
            <option value="">Just sauna (no program)</option>
            {programs.map((p) => (
              <option key={p.key} value={p.key}>
                {p.emoji} {p.name} — {p.minutes} min
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-ink-600">
          Length
          {chosen ? (
            <span className="mt-0.5 block rounded-lg bg-white px-2 py-1.5 text-sm text-ink-700">
              {prog === program ? minutes : chosen.minutes} min (set by the program)
            </span>
          ) : (
            <select
              value={len}
              onChange={(e) => setLen(Number(e.target.value))}
              className="input mt-0.5 px-2 py-1.5"
              aria-label="Session length"
            >
              {lengthOptions.map((n) => (
                <option key={n} value={n}>
                  {n} min
                </option>
              ))}
            </select>
          )}
        </label>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Private or open">
        {(["PRIVATE", "OPEN"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={priv === v}
            onClick={() => setPriv(v)}
            className={`rounded-lg border px-2 py-1.5 text-sm font-semibold ${
              priv === v ? "border-brand-600 bg-brand-600 text-white" : "border-ink-200 bg-white text-ink-800"
            }`}
          >
            {v === "PRIVATE" ? "🔒 Private" : "🤝 Open"}
          </button>
        ))}
      </div>
      {msg && !msg.ok && <p className="mt-2 text-sm text-red-600">{msg.text}</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={pending} onClick={save} className="btn-primary text-xs">
          {pending ? "Saving…" : "Save changes"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost text-xs">
          Cancel
        </button>
      </div>
      <p className="mt-1.5 text-[11px] text-ink-500">
        They&apos;ll get an email with the new details. Changing the program or length of an open
        session others have joined changes it for everyone in it.
      </p>
    </div>
  );
}
