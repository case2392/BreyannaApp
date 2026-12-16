"use client";

import { useState } from "react";
import { COMM_PREFS, SMS_CONSENT_TEXT, type CommPref } from "@/lib/commPrefs";

// "How would you like to hear from us?" — Email / Text / Both, with the text
// consent wording when texts are chosen. Submits `commPref`.
export function CommPrefChoice({
  defaultValue,
  name = "commPref",
  onChange,
}: {
  defaultValue?: CommPref | null;
  name?: string;
  onChange?: (v: CommPref) => void;
}) {
  const [value, setValue] = useState<CommPref | null>(defaultValue ?? null);
  return (
    <fieldset>
      <legend className="label">How would you like to hear from us?</legend>
      <p className="-mt-1 mb-2 text-xs text-ink-500">
        Booking confirmations, class reminders and studio news.
      </p>
      <div className="grid grid-cols-3 gap-2">
        {COMM_PREFS.map((o) => (
          <label
            key={o.value}
            className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-ink-200 px-2 py-2.5 text-center text-sm font-medium text-ink-800 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50"
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              required
              checked={value === o.value}
              onChange={() => {
                setValue(o.value);
                onChange?.(o.value);
              }}
              className="sr-only"
            />
            <span aria-hidden="true" className="text-lg">
              {o.value === "EMAIL" ? "📧" : o.value === "TEXT" ? "💬" : "📧💬"}
            </span>
            {o.value === "BOTH" ? "Both" : o.label.replace(" message", "")}
          </label>
        ))}
      </div>
      {(value === "TEXT" || value === "BOTH") && (
        <p className="mt-2 rounded-lg bg-ink-50 px-3 py-2 text-[11px] leading-snug text-ink-600">{SMS_CONSENT_TEXT}</p>
      )}
    </fieldset>
  );
}
