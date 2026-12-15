"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { bringGuest } from "@/app/actions/member";

export function GuestBookButton({ sessionId, free = false }: { sessionId: string; free?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  function submit(fd: FormData) {
    setError(null);
    start(async () => {
      const res = await bringGuest(sessionId, {
        firstName: String(fd.get("firstName") || ""),
        lastName: String(fd.get("lastName") || ""),
        phone: String(fd.get("phone") || ""),
        email: String(fd.get("email") || "") || undefined,
      });
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-1 text-[11px] font-medium text-brand-600 hover:underline"
      >
        {free ? "🎉 + Bring a guest — free this week" : "+ Bring a guest"}
      </button>
    );
  }

  return (
    <form
      action={submit}
      className="mt-2 space-y-1.5 rounded-lg border border-ink-200 bg-ink-50 p-2"
    >
      <div className="grid grid-cols-2 gap-1.5">
        <input
          name="firstName"
          placeholder="First name"
          aria-label="Guest first name"
          className="input px-2 py-1 text-xs"
          required
        />
        <input
          name="lastName"
          placeholder="Last name"
          aria-label="Guest last name"
          className="input px-2 py-1 text-xs"
          required
        />
      </div>
      <input
        name="phone"
        type="tel"
        inputMode="tel"
        placeholder="Phone (required)"
        aria-label="Guest phone (required)"
        className="input px-2 py-1 text-xs"
        pattern="[^0-9]*([0-9][^0-9]*){10,}"
        title="Please enter your guest's 10-digit phone number"
        required
      />
      <input
        name="email"
        type="email"
        placeholder="Email (optional)"
        aria-label="Guest email (optional)"
        className="input px-2 py-1 text-xs"
      />
      {free && <p className="text-[11px] text-brand-700">Free this week — no guest pass used. 🤍</p>}
      {error && <p className="text-[11px] text-red-600">{error}</p>}
      <div className="flex gap-1.5">
        <button
          type="submit"
          disabled={pending}
          className="btn-primary px-2 py-1 text-[11px]"
        >
          {pending ? "Adding…" : "Add guest"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="btn-ghost px-2 py-1 text-[11px]"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
