"use client";

import { useState, useTransition } from "react";
import { setReachedOut } from "@/app/actions/admin";

const shortDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });

// Two boxes next to each name on a class roster: "1st class" (filled in
// automatically) and "Reached out" (staff check it off).
export function RosterChecks({
  kind,
  id,
  firstClass,
  priorClasses,
  reachedOutAt,
}: {
  kind: "member" | "guest";
  id: string;
  firstClass: boolean;
  // Classes they came to before this one.
  priorClasses: number;
  reachedOutAt: string | null;
}) {
  const [at, setAt] = useState(reachedOutAt);
  const [pending, start] = useTransition();
  const [err, setErr] = useState(false);

  function toggle() {
    const next = !at;
    setAt(next ? new Date().toISOString() : null); // show it right away
    setErr(false);
    start(async () => {
      try {
        const res = await setReachedOut(kind, id, next);
        setAt(res.at);
      } catch {
        setAt(reachedOutAt);
        setErr(true);
      }
    });
  }

  return (
    <div className="mt-1.5 flex flex-wrap gap-2 whitespace-nowrap">
      <span
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium ${
          firstClass ? "border-brand-400 bg-brand-50 text-brand-800" : "border-ink-200 bg-white text-ink-500"
        }`}
        title={firstClass ? "Their first class at Dwell" : `${priorClasses} class${priorClasses === 1 ? "" : "es"} before this one`}
      >
        <span
          aria-hidden="true"
          className={`flex h-4 w-4 items-center justify-center rounded border text-[10px] font-bold ${
            firstClass ? "border-brand-600 bg-brand-600 text-white" : "border-ink-300 bg-white"
          }`}
        >
          {firstClass ? "✓" : ""}
        </span>
        {firstClass ? (
          "1st class ✨"
        ) : (
          <>
            1st class <span className="font-normal text-ink-400">· {priorClasses} before</span>
          </>
        )}
      </span>
      <label
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium ${
          at ? "border-green-400 bg-green-50 text-green-800" : "border-ink-200 bg-white text-ink-700 hover:border-brand-400"
        }`}
      >
        <input
          type="checkbox"
          checked={Boolean(at)}
          onChange={toggle}
          disabled={pending}
          className="h-4 w-4 accent-green-600"
          aria-label="Reached out"
        />
        {at ? `Reached out · ${shortDay(at)}` : "Reached out"}
      </label>
      {err && <span className="text-xs text-red-600">Couldn&apos;t save — try again</span>}
    </div>
  );
}
