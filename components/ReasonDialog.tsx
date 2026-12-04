"use client";

import { useEffect, useState } from "react";

// A small pop-up that asks why (quick choices + a note) before a cancel or
// pause. Confirm stays disabled until a reason is given.
export function ReasonDialog({
  title,
  intro,
  reasons,
  confirmLabel,
  pending,
  error,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  intro?: string;
  reasons: string[];
  confirmLabel: string;
  pending?: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const [choice, setChoice] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const needsNote = choice === "Other";
  const reason = [choice, note.trim()].filter(Boolean).join(" — ");
  const ready = Boolean(choice) && (!needsNote || note.trim().length > 0);

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end justify-center bg-black/50 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white p-5 text-left shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold text-ink-900">{title}</h2>
        {intro && <p className="mt-1 text-sm text-ink-600">{intro}</p>}
        {children}
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-medium text-ink-800">
            Please let us know why
          </legend>
          <div className="flex flex-wrap gap-2">
            {reasons.map((r) => (
              <label
                key={r}
                className="cursor-pointer rounded-full border border-ink-200 px-3 py-1.5 text-sm text-ink-700 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50 has-[:checked]:font-medium has-[:checked]:text-brand-800"
              >
                <input
                  type="radio"
                  name="reason"
                  value={r}
                  checked={choice === r}
                  onChange={() => setChoice(r)}
                  className="sr-only"
                />
                {r}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="mt-3 block">
          <span className="text-sm text-ink-700">
            {needsNote ? "Tell us a little more" : "Anything else? (optional)"}
          </span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            className="input mt-1 min-h-[70px]"
          />
        </label>
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost text-sm">
            Never mind
          </button>
          <button
            type="button"
            disabled={!ready || pending}
            onClick={() => onConfirm(reason)}
            className="btn-primary text-sm"
          >
            {pending ? "One moment…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
