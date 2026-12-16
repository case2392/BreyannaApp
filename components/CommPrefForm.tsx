"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setMyCommPref } from "@/app/actions/commPrefs";
import { CommPrefChoice } from "@/components/CommPrefChoice";
import type { CommPref } from "@/lib/commPrefs";

// The choice + mobile number (when texts are chosen) + Save. Used in the
// one-time pop-up and on the Account page.
export function CommPrefForm({
  current,
  phone,
  source,
  onSaved,
  saveLabel = "Save",
}: {
  current: CommPref | null;
  phone: string | null;
  source: "PROMPT" | "ACCOUNT";
  onSaved?: () => void;
  saveLabel?: string;
}) {
  const [pref, setPref] = useState<CommPref | null>(current);
  const [mobile, setMobile] = useState(phone ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const needsPhone = pref === "TEXT" || pref === "BOTH";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!pref) return;
        start(async () => {
          setMsg(null);
          const res = await setMyCommPref({ pref, phone: needsPhone ? mobile : undefined, source });
          if (!res.ok) return setMsg({ ok: false, text: res.error });
          setMsg({ ok: true, text: "Saved — thank you! 🤍" });
          onSaved?.();
          router.refresh();
        });
      }}
      className="space-y-3"
    >
      <CommPrefChoice defaultValue={current} onChange={setPref} name={`commPref-${source}`} />
      {needsPhone && (
        <div>
          <label className="label" htmlFor={`comm-phone-${source}`}>
            Mobile number for texts
          </label>
          <input
            id={`comm-phone-${source}`}
            type="tel"
            inputMode="tel"
            className="input"
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
            required
          />
        </div>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>}
      <button type="submit" disabled={pending || !pref} className="btn-primary">
        {pending ? "Saving…" : saveLabel}
      </button>
    </form>
  );
}

// One-time pop-up for members who haven't chosen yet. "Ask me later" hides
// it until their next visit.
export function CommPrefPrompt({ phone, firstName }: { phone: string | null; firstName: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    try {
      if (sessionStorage.getItem("commPrefLater") === "1") return;
    } catch {}
    setShow(true);
  }, []);
  if (!show) return null;
  return (
    <div className="fixed inset-0 z-[110] flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="How would you like to hear from us?">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Quick question</p>
        <h2 className="mt-1 text-xl font-semibold text-ink-900">Hi {firstName}! How should we reach you? 🤍</h2>
        <p className="mt-1 text-sm text-ink-600">
          Pick how you&apos;d like booking confirmations, reminders and studio news. You can change it anytime
          in your Account.
        </p>
        <div className="mt-4">
          <CommPrefForm current={null} phone={phone} source="PROMPT" onSaved={() => setShow(false)} saveLabel="Save my choice" />
        </div>
        <button
          type="button"
          onClick={() => {
            try {
              sessionStorage.setItem("commPrefLater", "1");
            } catch {}
            setShow(false);
          }}
          className="mt-2 text-xs font-medium text-ink-500 hover:underline"
        >
          Ask me later
        </button>
      </div>
    </div>
  );
}
