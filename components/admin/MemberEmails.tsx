"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addMemberEmail, makeMainEmail, removeMemberEmail } from "@/app/actions/admin";

// Member profile: their main (sign-in) email plus any other emails on the
// account (e.g. kept from a merged duplicate). Any of them can sign in.
export function MemberEmails({
  userId,
  main,
  others,
}: {
  userId: string;
  main: string;
  others: { id: string; email: string }[];
}) {
  const [adding, setAdding] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (!r.ok) setMsg(r.error ?? "Something went wrong.");
      router.refresh();
    });

  return (
    <div className="card p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span>
          <span className="font-medium">{main}</span>
          <span className="ml-2 badge bg-green-100 text-green-700">Main</span>
        </span>
      </div>
      {others.map((o) => (
        <div key={o.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-2">
          <span className="text-ink-700">
            {o.email}
            <span className="ml-2 badge bg-ink-100 text-ink-600">Also signs in</span>
          </span>
          <span className="flex gap-3">
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => makeMainEmail(o.id))}
              className="text-xs font-medium text-brand-600 hover:underline"
            >
              Make main
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (confirm(`Remove ${o.email} from this account?`)) run(() => removeMemberEmail(o.id));
              }}
              className="text-xs font-medium text-ink-500 hover:text-red-600"
            >
              Remove
            </button>
          </span>
        </div>
      ))}
      <p className="mt-3 text-xs text-ink-500">
        Any of these emails can sign in and reset the password. Studio emails go to the
        main one. Members can change their main email on their Account page.
      </p>
      <div className="mt-2 flex gap-2">
        <input
          type="email"
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          placeholder="Add another email"
          className="input"
          aria-label="Add another email"
        />
        <button
          type="button"
          disabled={pending || !adding.trim()}
          onClick={() =>
            run(async () => {
              const r = await addMemberEmail(userId, adding);
              if (r.ok) setAdding("");
              return r;
            })
          }
          className="btn-secondary text-xs"
        >
          Add
        </button>
      </div>
      {msg && <p className="mt-2 text-xs text-red-600">{msg}</p>}
    </div>
  );
}
