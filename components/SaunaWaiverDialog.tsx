"use client";

import { useEffect, useState, useTransition } from "react";
import { signMySaunaWaiver } from "@/app/actions/sauna";

// The sauna waiver, shown before a member's first session: read it, tick to
// agree, type their name to sign, and optionally share health notes.
export function SaunaWaiverDialog({
  waiverText,
  defaultName,
  onSigned,
  onClose,
}: {
  waiverText: string;
  defaultName: string;
  onSigned: () => void;
  onClose: () => void;
}) {
  const [agree, setAgree] = useState(false);
  const [name, setName] = useState(defaultName);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function sign() {
    setError(null);
    start(async () => {
      const res = await signMySaunaWaiver({ signedName: name, healthNotes: notes, agree });
      if (!res.ok) return setError(res.error);
      onSigned();
    });
  }

  return (
    <div
      className="fixed inset-0 z-[120] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Sauna waiver"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-ink-100 px-5 py-4">
          <h2 className="text-lg font-semibold text-ink-900">Sauna waiver</h2>
          <p className="text-sm text-ink-600">
            Please read and sign before your first session. You only need to do this once.
          </p>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="whitespace-pre-line rounded-xl bg-ink-50 p-4 text-sm leading-relaxed text-ink-800">
            {waiverText}
          </div>
          <label className="mt-4 block">
            <span className="text-sm font-medium text-ink-800">
              Any health conditions or concerns we should know about? (optional)
            </span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
              className="input mt-1 min-h-[70px]"
              placeholder="e.g. Pregnant (OB approved), low blood pressure, recent surgery…"
            />
            <span className="mt-0.5 block text-xs text-ink-500">
              Only Dwell staff see this, and it&apos;s kept with your waiver.
            </span>
          </label>
          <label className="mt-4 flex items-start gap-2 text-sm text-ink-800">
            <input
              type="checkbox"
              checked={agree}
              onChange={(e) => setAgree(e.target.checked)}
              className="mt-1"
            />
            <span>
              I have read and understand this waiver, the Dwell sauna guidelines and the
              cancellation policy, and I agree to them.
            </span>
          </label>
          <label className="mt-3 block">
            <span className="text-sm font-medium text-ink-800">Type your full name to sign</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="input mt-1"
              autoComplete="name"
              aria-label="Full name signature"
            />
          </label>
          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-ink-100 px-5 py-3">
          <button type="button" onClick={onClose} className="btn-ghost text-sm">
            Not now
          </button>
          <button
            type="button"
            disabled={!agree || name.trim().split(/\s+/).length < 2 || pending}
            onClick={sign}
            className="btn-primary text-sm"
          >
            {pending ? "Signing…" : "Sign waiver"}
          </button>
        </div>
      </div>
    </div>
  );
}
