"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { staffAddToClass } from "@/app/actions/admin";

type M = { id: string; name: string };

export function AddToClassForm({
  sessionId,
  members,
}: {
  sessionId: string;
  members: M[];
}) {
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<"NORMAL" | "GIFT" | "OVERRIDE">("NORMAL");
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const [addingId, setAddingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const router = useRouter();

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return members.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 30);
  }, [members, search]);

  function add(m: M) {
    setMsg(null);
    if (mode !== "NORMAL" && !note.trim()) {
      setMsg({ ok: false, text: "Please add a short reason first (only staff see it)." });
      return;
    }
    setAddingId(m.id);
    start(async () => {
      const res = await staffAddToClass(sessionId, m.id, mode, note);
      setAddingId(null);
      if (!res.ok) {
        setMsg({ ok: false, text: `${m.name}: ${res.error}` });
        return;
      }
      setMsg({
        ok: true,
        text: `${m.name} ${
          res.status === "WAITLISTED" ? "added to the waitlist" : "added"
        }${
          mode === "GIFT"
            ? " as a gift — no credit used"
            : mode === "OVERRIDE"
            ? " using their membership"
            : ""
        }.`,
      });
      setSearch("");
      setNote("");
      router.refresh();
    });
  }

  return (
    <div className="card p-5">
      <h2 className="mb-1 font-semibold">Add a member</h2>
      <fieldset className="mb-3">
        <legend className="mb-1.5 text-sm text-ink-600">How should this be covered?</legend>
        <div className="space-y-1.5">
          {[
            {
              v: "NORMAL" as const,
              label: "Their plan, as usual",
              hint: "Uses their membership or a credit, following the normal class rules.",
            },
            {
              v: "GIFT" as const,
              label: "Gift — no charge",
              hint: "Books them without using a membership or credit.",
            },
            {
              v: "OVERRIDE" as const,
              label: "Use their membership anyway",
              hint: "Even if their plan isn't normally for this class (e.g. a Dwell Pass for Mommy & Me). Uses a credit from a pack.",
            },
          ].map((o) => (
            <label
              key={o.v}
              className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm has-[:checked]:bg-brand-50"
            >
              <input
                type="radio"
                name={`add-mode-${sessionId}`}
                checked={mode === o.v}
                onChange={() => setMode(o.v)}
                className="mt-1"
              />
              <span>
                <span className="font-medium text-ink-800">{o.label}</span>
                <span className="block text-xs text-ink-500">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
        {mode !== "NORMAL" && (
          <div className="mt-2">
            <label className="label" htmlFor={`add-note-${sessionId}`}>
              Reason (required — only staff see this)
            </label>
            <input
              id={`add-note-${sessionId}`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={300}
              className="input"
              placeholder={
                mode === "GIFT"
                  ? "e.g. Welcome gift / thank-you for volunteering"
                  : "e.g. Bought a Dwell Pass by mistake — honoring it for Mommy & Me"
              }
            />
          </div>
        )}
      </fieldset>
      <input
        className="input"
        placeholder="Search members by name…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {msg && (
        <p
          className={`mt-2 text-sm ${
            msg.ok ? "text-green-700" : "text-red-600"
          }`}
        >
          {msg.text}
        </p>
      )}
      {search.trim() && (
        <div className="mt-2 max-h-56 divide-y divide-ink-100 overflow-y-auto rounded-xl border border-ink-200">
          {shown.length === 0 ? (
            <p className="p-3 text-center text-sm text-ink-400">
              No members match &ldquo;{search}&rdquo;.
            </p>
          ) : (
            shown.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={pending}
                onClick={() => add(m)}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-ink-50 disabled:opacity-50"
              >
                <span className="font-medium">{m.name}</span>
                <span className="text-xs font-medium text-brand-600">
                  {addingId === m.id ? "Adding…" : "Add"}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
