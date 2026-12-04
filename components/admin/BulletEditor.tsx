"use client";

import { useState } from "react";

type Bullet = { text: string; highlight: boolean };

// Plan form: the bullet points shown on the plan card. Starts from what the
// card shows now; add, delete, reorder, edit and highlight (✦) lines. Submits
// customBullets=on + bullets (JSON) when using custom bullets.
export function BulletEditor({
  initial,
  automatic,
  custom: startCustom,
}: {
  initial: Bullet[];
  automatic: Bullet[];
  custom: boolean;
}) {
  const [custom, setCustom] = useState(startCustom);
  const [items, setItems] = useState<Bullet[]>(initial);
  const [draft, setDraft] = useState("");

  const update = (i: number, patch: Partial<Bullet>) =>
    setItems((cur) => cur.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const move = (i: number, d: -1 | 1) =>
    setItems((cur) => {
      const j = i + d;
      if (j < 0 || j >= cur.length) return cur;
      const next = [...cur];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const add = () => {
    const t = draft.trim();
    if (!t) return;
    setItems((cur) => [...cur, { text: t, highlight: false }].slice(0, 15));
    setDraft("");
  };

  return (
    <fieldset className="rounded-xl border border-ink-200 p-3">
      <legend className="px-1 text-sm font-medium text-ink-800">Bullet points</legend>
      {custom && <input type="hidden" name="customBullets" value="on" />}
      {custom && (
        <input type="hidden" name="bullets" value={JSON.stringify(items.filter((b) => b.text.trim()))} />
      )}

      {!custom ? (
        <div>
          <ul className="space-y-1 text-sm text-ink-700">
            {automatic.map((b) => (
              <li key={b.text} className={b.highlight ? "font-semibold text-brand-700" : ""}>
                {b.highlight ? "✦" : "✓"} {b.text}
              </li>
            ))}
            {automatic.length === 0 && <li className="text-ink-500">No bullets yet.</li>}
          </ul>
          <p className="mt-2 text-xs text-ink-500">
            These are made automatically from this plan&apos;s settings.
          </p>
          <button
            type="button"
            onClick={() => {
              setItems(automatic);
              setCustom(true);
            }}
            className="mt-2 text-xs font-medium text-brand-600 hover:underline"
          >
            Edit bullet points
          </button>
        </div>
      ) : (
        <div>
          <ul className="space-y-2">
            {items.map((b, i) => (
              <li key={i} className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => update(i, { highlight: !b.highlight })}
                  title={b.highlight ? "Highlighted (✦) — click for a plain ✓" : "Plain (✓) — click to highlight"}
                  aria-label={b.highlight ? "Highlighted — make plain" : "Plain — highlight"}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-sm ${
                    b.highlight
                      ? "border-brand-400 bg-brand-50 font-bold text-brand-700"
                      : "border-ink-200 text-ink-500"
                  }`}
                >
                  {b.highlight ? "✦" : "✓"}
                </button>
                <input
                  value={b.text}
                  onChange={(e) => update(i, { text: e.target.value })}
                  maxLength={140}
                  className="input py-1.5"
                  aria-label={`Bullet ${i + 1}`}
                />
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  aria-label="Move up"
                  className="h-8 w-7 shrink-0 rounded-lg text-ink-500 hover:bg-ink-100 disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={i === items.length - 1}
                  aria-label="Move down"
                  className="h-8 w-7 shrink-0 rounded-lg text-ink-500 hover:bg-ink-100 disabled:opacity-30"
                >
                  ↓
                </button>
                <button
                  type="button"
                  onClick={() => setItems((cur) => cur.filter((_, j) => j !== i))}
                  aria-label="Delete bullet"
                  className="h-8 w-8 shrink-0 rounded-lg text-ink-500 hover:bg-red-50 hover:text-red-600"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              }}
              maxLength={140}
              placeholder="Add a bullet point, e.g. Quarterly member dinner"
              className="input py-1.5"
              aria-label="New bullet point"
            />
            <button type="button" onClick={add} className="btn-secondary shrink-0 text-xs">
              + Add
            </button>
          </div>
          <p className="mt-2 text-xs text-ink-500">
            Tap ✓/✦ to highlight a bullet. Custom bullets don&apos;t change on their own when
            you change the plan&apos;s settings (like sauna sessions), so update them here too.
          </p>
          <button
            type="button"
            onClick={() => setCustom(false)}
            className="mt-1 text-xs font-medium text-ink-500 hover:text-brand-600"
          >
            Use automatic bullets instead
          </button>
        </div>
      )}
    </fieldset>
  );
}
