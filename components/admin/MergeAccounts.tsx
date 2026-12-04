"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { mergeMemberAccounts, previewMemberMerge } from "@/app/actions/admin";

type Opt = { id: string; name: string; email: string; phone: string | null; reason?: string };

// Member profile: merge a duplicate account into this one.
export function MergeAccounts({
  keep,
  suggestions,
  members,
}: {
  keep: { id: string; name: string; email: string };
  suggestions: Opt[];
  members: Opt[];
}) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Opt | null>(null);
  const [preview, setPreview] = useState<
    | null
    | { memberships: number; bookings: number; sauna: number; events: number; guests: number }
  >(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return [];
    const digits = q.replace(/\D/g, "");
    return members
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.email.toLowerCase().includes(q) ||
          (digits.length >= 3 && (m.phone ?? "").replace(/\D/g, "").includes(digits))
      )
      .slice(0, 8);
  }, [members, search]);

  function pick(o: Opt) {
    setPicked(o);
    setPreview(null);
    setMsg(null);
    start(async () => {
      const res = await previewMemberMerge(o.id);
      if (res.ok) setPreview(res.counts);
      else setMsg({ ok: false, text: res.error });
    });
  }

  function merge() {
    if (!picked) return;
    start(async () => {
      const res = await mergeMemberAccounts(keep.id, picked.id);
      if (!res.ok) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setMsg({
        ok: true,
        text: `Merged ✓ — everything from ${res.mergedEmail} is now on this account. Both emails are kept and either can sign in.`,
      });
      setPicked(null);
      setPreview(null);
      setSearch("");
      router.refresh();
    });
  }

  const Row = ({ o }: { o: Opt }) => (
    <button
      type="button"
      onClick={() => pick(o)}
      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-ink-50"
    >
      <span>
        <span className="font-medium">{o.name}</span>
        <span className="block text-xs text-ink-500">
          {o.email}
          {o.phone ? ` · ${o.phone}` : ""}
          {o.reason ? ` · ${o.reason}` : ""}
        </span>
      </span>
      <span className="text-xs font-medium text-brand-600">Select</span>
    </button>
  );

  return (
    <div className="card p-4">
      <p className="text-sm text-ink-600">
        Someone made a second account? Merge it into <b>this</b> one ({keep.email}).
        Their plans, credits, bookings, sauna sessions and events all move here, and
        the other account is removed.
      </p>

      {suggestions.length > 0 && !picked && (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
            Possible duplicates
          </p>
          <div className="mt-1 divide-y divide-ink-100 rounded-xl border border-amber-200">
            {suggestions.map((o) => (
              <Row key={o.id} o={o} />
            ))}
          </div>
        </div>
      )}

      {!picked && (
        <div className="mt-3">
          <label className="label" htmlFor="merge-search">
            Or find the other account
          </label>
          <input
            id="merge-search"
            className="input"
            placeholder="Name, email or phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {results.length > 0 && (
            <div className="mt-1 max-h-56 divide-y divide-ink-100 overflow-y-auto rounded-xl border border-ink-200">
              {results.map((o) => (
                <Row key={o.id} o={o} />
              ))}
            </div>
          )}
        </div>
      )}

      {picked && (
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-ink-800">
          <p className="font-semibold">
            Merge {picked.name} ({picked.email}) into {keep.name}?
          </p>
          {preview ? (
            <p className="mt-1 text-xs text-ink-600">
              Moves {preview.memberships} plan{preview.memberships === 1 ? "" : "s"},{" "}
              {preview.bookings} class booking{preview.bookings === 1 ? "" : "s"},{" "}
              {preview.sauna} sauna session{preview.sauna === 1 ? "" : "s"},{" "}
              {preview.events} event registration{preview.events === 1 ? "" : "s"} and{" "}
              {preview.guests} guest booking{preview.guests === 1 ? "" : "s"}. Both email
              addresses stay on the account and either can sign in — <b>{keep.email}</b> stays
              the main one (change it any time under Email addresses). This can&apos;t be undone.
            </p>
          ) : (
            <p className="mt-1 text-xs text-ink-500">Checking what will move…</p>
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={pending || !preview}
              onClick={merge}
              className="btn-primary text-xs"
            >
              {pending ? "Merging…" : "Merge accounts"}
            </button>
            <button
              type="button"
              onClick={() => {
                setPicked(null);
                setPreview(null);
              }}
              className="btn-ghost text-xs"
            >
              Cancel
            </button>
          </div>
          <p className="mt-2 text-xs text-ink-500">
            Want to keep the other email instead? Open that account and merge this one
            into it.
          </p>
        </div>
      )}

      {msg && (
        <p className={`mt-2 text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>
      )}
    </div>
  );
}
