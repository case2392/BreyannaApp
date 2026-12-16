"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { staffSetCommPref } from "@/app/actions/commPrefs";
import { COMM_PREFS } from "@/lib/commPrefs";

// CRM: how a member likes to hear from us — change it only when they ask.
export function StaffCommPref({ userId, current }: { userId: string; current: string | null }) {
  const [pref, setPref] = useState(current ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select value={pref} onChange={(e) => setPref(e.target.value)} className="input w-auto" aria-label="Contact preference">
        {!current && <option value="">Not chosen yet</option>}
        {COMM_PREFS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={pending || !pref || pref === current}
        className="btn-secondary text-sm"
        onClick={() =>
          start(async () => {
            setMsg(null);
            const r = await staffSetCommPref(userId, pref);
            setMsg(r.ok ? { ok: true, text: "Saved ✓" } : { ok: false, text: r.error });
            router.refresh();
          })
        }
      >
        {pending ? "Saving…" : "Change"}
      </button>
      {msg && <span className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</span>}
    </div>
  );
}
