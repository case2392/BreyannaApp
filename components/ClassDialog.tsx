"use client";

import { useEffect } from "react";

export type ClassInfo = {
  name: string;
  when: string; // "Monday, Dec 21 · 6:00 AM"
  duration: number;
  instructor: string;
  theme: string | null;
  description: string | null;
  color: string;
  // What booking uses: "🎉 Free — Grand Opening Week" / "Uses your membership…"
  payNote: string;
};

// A class's full details in a pop-up (bottom sheet on phones). Used for
// "Read more" and to confirm before booking.
export function ClassDialog({
  info,
  title,
  onClose,
  children,
}: {
  info: ClassInfo;
  title?: string;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-[120] flex items-end justify-center bg-black/50 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? info.name}
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-left shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 h-1.5 w-12 rounded-full" style={{ backgroundColor: info.color }} />
        {title && <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">{title}</p>}
        <h2 className="text-xl font-semibold text-ink-900">{info.name}</h2>
        {info.theme && <p className="text-sm font-semibold text-brand-700">✨ {info.theme}</p>}
        <p className="mt-1 text-sm text-ink-700">
          {info.when} · {info.duration} min
        </p>
        <p className="text-sm text-ink-500">with {info.instructor}</p>
        {info.description && (
          <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ink-700">{info.description}</p>
        )}
        <p className="mt-3 rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-700">{info.payNote}</p>
        {children}
      </div>
    </div>
  );
}
