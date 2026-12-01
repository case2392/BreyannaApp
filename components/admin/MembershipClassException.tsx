"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setMembershipExtraClasses } from "@/app/actions/admin";

// Staff exception on one member's membership: also allow it for classes it
// normally can't book (e.g. a Dwell Pass bought by mistake → Mommy & Me).
// The member can then book those classes themselves with it.
export function MembershipClassException({
  membershipId,
  classTypes,
  selected,
}: {
  membershipId: string;
  classTypes: { id: string; name: string }[];
  selected: string[];
}) {
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<string[]>(selected);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const router = useRouter();
  const names = classTypes.filter((c) => selected.includes(c.id)).map((c) => c.name);

  return (
    <div className="mt-2">
      {names.length > 0 && !open && (
        <p className="text-xs font-medium text-brand-700">
          ✦ Also allowed for: {names.join(", ")}
        </p>
      )}
      {!open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setSaved(false);
          }}
          className="text-xs font-medium text-brand-600 hover:underline"
        >
          {names.length > 0 ? "Change allowed classes" : "Allow for other classes…"}
        </button>
      ) : (
        <div className="rounded-xl border border-ink-200 bg-ink-50 p-3">
          <p className="text-sm font-medium text-ink-800">Also allow this membership for:</p>
          <p className="mb-2 text-xs text-ink-500">
            Just for this member. They can book these classes themselves with it, using
            their credits like normal.
          </p>
          <div className="grid gap-1 sm:grid-cols-2">
            {classTypes.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="checkbox"
                  checked={ids.includes(c.id)}
                  onChange={(e) =>
                    setIds((cur) =>
                      e.target.checked ? [...cur, c.id] : cur.filter((x) => x !== c.id)
                    )
                  }
                />
                {c.name}
              </label>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={pending}
              className="btn-primary text-xs"
              onClick={() =>
                start(async () => {
                  const res = await setMembershipExtraClasses(membershipId, ids);
                  if (res.ok) {
                    setOpen(false);
                    setSaved(true);
                    router.refresh();
                  } else alert(res.error);
                })
              }
            >
              {pending ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost text-xs">
              Cancel
            </button>
          </div>
        </div>
      )}
      {saved && <p className="mt-1 text-xs text-green-700">Saved ✓</p>}
    </div>
  );
}
