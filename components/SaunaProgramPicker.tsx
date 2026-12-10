"use client";

import { useState } from "react";
import {
  type SaunaProgram,
  SAUNA_BEFORE_CLASS,
  SAUNA_BEST_PRACTICES,
  SAUNA_PROGRAM_DISCLAIMER,
} from "@/lib/saunaPrograms";

const BEFORE_CLASS_LABEL = {
  great: { text: "Great before class", cls: "bg-green-100 text-green-700" },
  okay: { text: "OK before class", cls: "bg-amber-100 text-amber-800" },
  after: { text: "Best after class", cls: "bg-ink-100 text-ink-600" },
} as const;

// Everything about one program: what it is, what it's good for, how often,
// tips, and whether to do it before class.
export function ProgramDetails({ p }: { p: SaunaProgram }) {
  const bc = BEFORE_CLASS_LABEL[p.beforeClass.ok];
  return (
    <div className="space-y-2 text-xs leading-relaxed text-ink-700">
      <p>{p.about}</p>
      <p>
        <b>Good for:</b> {p.goodFor.join(" · ")}
      </p>
      <p>
        <b>How often:</b> {p.howOften}
      </p>
      <div>
        <b>Tips:</b>
        <ul className="ml-4 list-disc">
          {p.tips.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </div>
      <p>
        <span className={`badge mr-1 ${bc.cls}`}>{bc.text}</span> {p.beforeClass.text}
      </p>
    </div>
  );
}

// "What kind of session?" — the Sunlighten health programs, plus just sauna.
export function SaunaProgramPicker({
  programs,
  value,
  onChange,
  lengths,
}: {
  programs: SaunaProgram[];
  // Program key, "JUST" for just sauna, or null (not chosen yet).
  value: string | null;
  onChange: (v: string) => void;
  lengths: number[];
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <div className="grid gap-2 sm:grid-cols-2">
        {programs.map((p) => {
          const selected = value === p.key;
          const bc = BEFORE_CLASS_LABEL[p.beforeClass.ok];
          return (
            <div
              key={p.key}
              className={`rounded-2xl border p-3 transition ${
                selected ? "border-brand-500 bg-brand-50 ring-1 ring-brand-500" : "border-ink-200 bg-white"
              }`}
            >
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange(p.key)}
                className="flex w-full items-start gap-3 text-left"
              >
                <span className="text-2xl leading-none" aria-hidden="true">
                  {p.emoji}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-semibold text-ink-900">{p.name}</span>
                    <span className="text-xs font-semibold text-brand-700">{p.minutes} min</span>
                  </span>
                  <span className="mt-0.5 block text-xs text-ink-600">{p.summary}</span>
                  <span className={`badge mt-1.5 ${bc.cls}`}>{bc.text}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(open === p.key ? null : p.key)}
                aria-expanded={open === p.key}
                className="mt-2 text-xs font-medium text-brand-600 hover:underline"
              >
                {open === p.key ? "Hide details" : "Details & tips"}
              </button>
              {open === p.key && (
                <div className="mt-2 border-t border-ink-100 pt-2">
                  <ProgramDetails p={p} />
                </div>
              )}
            </div>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={value === "JUST"}
          onClick={() => onChange("JUST")}
          className={`flex items-start gap-3 rounded-2xl border p-3 text-left transition ${
            value === "JUST" ? "border-brand-500 bg-brand-50 ring-1 ring-brand-500" : "border-ink-200 bg-white"
          }`}
        >
          <span className="text-2xl leading-none" aria-hidden="true">
            🧖‍♀️
          </span>
          <span>
            <span className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="font-semibold text-ink-900">Just sauna</span>
              <span className="text-xs font-semibold text-brand-700">{lengths.join(" or ")} min</span>
            </span>
            <span className="mt-0.5 block text-xs text-ink-600">
              No program — set your own comfortable heat and choose your length.
            </span>
          </span>
        </button>
      </div>
      <p className="mt-2 text-[11px] text-ink-500">{SAUNA_PROGRAM_DISCLAIMER}</p>
    </div>
  );
}

// "Get the most from your session" — best practices and sauna + class.
export function SaunaGuide() {
  return (
    <details className="card p-5">
      <summary className="cursor-pointer font-semibold">
        🌿 Get the most from your session
        <span className="ml-1 text-sm font-normal text-ink-500">— best practices &amp; sauna before class</span>
      </summary>
      <div className="mt-3 grid gap-4 text-sm text-ink-700 sm:grid-cols-2">
        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">Every session</h3>
          <ul className="ml-4 list-disc space-y-1">
            {SAUNA_BEST_PRACTICES.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">
            Sauna &amp; class on the same day
          </h3>
          <ul className="ml-4 list-disc space-y-1">
            {SAUNA_BEFORE_CLASS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-3 text-xs text-ink-500">{SAUNA_PROGRAM_DISCLAIMER}</p>
    </details>
  );
}
