"use client";

import { useState, useTransition } from "react";
import { book } from "@/app/actions/member";
import { ClassDialog, type ClassInfo } from "@/components/ClassDialog";

// The class name + description on a schedule card. Tapping it (or "Read
// more") opens the full details — it never books by itself. The details
// pop-up has its own clearly labelled Book button.
export function ClassDescription({
  sessionId,
  info,
  compact,
  canBook,
  isFull,
}: {
  sessionId: string;
  info: ClassInfo;
  compact: boolean;
  canBook: boolean;
  isFull: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const long = (info.description?.length ?? 0) > (compact ? 70 : 160);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-0.5 block w-full text-left"
        aria-label={`Details for ${info.name}`}
      >
        <span className="block text-sm font-semibold leading-tight text-ink-900">{info.name}</span>
        {info.theme && (
          <span className="mt-0.5 block text-xs font-semibold leading-snug text-brand-700">✨ {info.theme}</span>
        )}
        <span className="block truncate text-xs text-ink-500">{info.instructor}</span>
        {info.description && (
          <span className={`mt-1 block text-xs leading-snug text-ink-600 ${long ? "line-clamp-3" : ""}`}>
            {info.description}
          </span>
        )}
        <span className="mt-0.5 inline-block text-[11px] font-semibold text-brand-700 underline-offset-2 hover:underline">
          {long ? "Read more" : "Details"}
        </span>
      </button>
      {open && (
        <ClassDialog info={info} onClose={() => setOpen(false)}>
          {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {canBook && (
              <button
                type="button"
                disabled={pending}
                className="btn-primary"
                onClick={() =>
                  start(async () => {
                    setError(null);
                    const res = await book(sessionId);
                    if (!res.ok) return setError(res.error ?? "Something went wrong.");
                    setOpen(false);
                  })
                }
              >
                {pending ? "Booking…" : isFull ? "Join the waitlist" : "Book this class"}
              </button>
            )}
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">
              Close
            </button>
          </div>
        </ClassDialog>
      )}
    </>
  );
}
