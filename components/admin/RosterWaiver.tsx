"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markPaperWaiver, sendWaiverRequests } from "@/app/actions/waiver";

// Next to each name on a roster: waiver signed ✓, or not yet — with "Sign
// here" (opens the waiver on this device), "Copy link" and "Signed on paper".
export function RosterWaiver({
  kind,
  id,
  signed,
  signLink,
}: {
  kind: "u" | "g";
  id: string;
  // photo: OK to appear in photos/videos (from the waiver); null = paper form.
  signed: { label: string; photo?: boolean | null } | null;
  signLink: string;
}) {
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState(false);
  const router = useRouter();
  if (signed)
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-green-300 bg-green-50 px-2 py-1 text-xs font-medium text-green-800">
          ✓ Waiver · {signed.label}
        </span>
        {signed.photo === true ? (
          <span className="whitespace-nowrap rounded-lg border border-brand-300 bg-brand-50 px-2 py-1 text-xs font-medium text-brand-800">
            📸 OK for social media
          </span>
        ) : signed.photo === false ? (
          <span className="whitespace-nowrap rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-700">
            🚫 No photos / social media
          </span>
        ) : (
          <span className="whitespace-nowrap rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs text-ink-500">
            📸 Ask before posting (paper form)
          </span>
        )}
      </span>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs">
      <span className="whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 font-semibold text-amber-800">
        ⚠ Waiver needed
      </span>
      <a href={signLink} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 underline">
        Sign here
      </a>
      <button
        type="button"
        className="font-medium text-brand-700 underline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(signLink);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            window.prompt("Copy this waiver link:", signLink);
          }
        }}
      >
        {copied ? "Copied ✓" : "Copy link"}
      </button>
      <button
        type="button"
        disabled={pending}
        className="font-medium text-ink-500 underline hover:text-ink-800"
        onClick={() => {
          if (!confirm("Record that they signed the paper waiver?")) return;
          start(async () => {
            await markPaperWaiver(kind, id);
            router.refresh();
          });
        }}
      >
        Signed on paper
      </button>
    </span>
  );
}

export function SendWaiversButton({ sessionId, count }: { sessionId: string; count: number }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  if (count === 0) return <span className="text-xs font-medium text-green-700">✓ Everyone has signed the waiver</span>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className="btn-secondary text-xs"
        onClick={() =>
          start(async () => {
            setMsg(null);
            const r = await sendWaiverRequests(sessionId);
            if (!r.ok) return setMsg(r.error);
            setMsg(
              `Sent to ${r.sent} ${r.sent === 1 ? "person" : "people"}.` +
                (r.noEmailGuests.length
                  ? ` No email for ${r.noEmailGuests.join(", ")} — use "Copy link" to text it, or "Sign here" at the door.`
                  : "")
            );
          })
        }
      >
        {pending ? "Sending…" : `📝 Send waiver to ${count} who haven't signed`}
      </button>
      {msg && <span className="text-xs text-green-700">{msg}</span>}
    </span>
  );
}
