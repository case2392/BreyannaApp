"use client";

import { useState, useTransition } from "react";
import { signLiabilityWaiver } from "@/app/actions/waiver";

// Read the waiver, type your name as your signature, add an emergency
// contact (and a parent/guardian if under 19), agree, sign.
export function LiabilityWaiverForm({
  token,
  name,
  waiverText,
  studioDevice = false,
}: {
  token?: string;
  name: string;
  waiverText: string;
  studioDevice?: boolean;
}) {
  const [signedName, setSignedName] = useState("");
  const [isMinor, setIsMinor] = useState<boolean | null>(null);
  const [guardian, setGuardian] = useState("");
  const [emName, setEmName] = useState("");
  const [emPhone, setEmPhone] = useState("");
  const [photo, setPhoto] = useState(false);
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  if (done)
    return (
      <div className="card p-6 text-center" role="status">
        <div className="text-4xl" aria-hidden="true">
          🤍
        </div>
        <h2 className="mt-2 text-xl font-semibold">Thank you, {name.split(" ")[0]}!</h2>
        <p className="mt-1 text-sm text-ink-600">
          Your waiver is signed and saved{studioDevice ? "" : " — we've emailed you a copy"}. See you in class!
        </p>
        {studioDevice && (
          <p className="mt-3 text-xs text-ink-500">Signed on the studio&apos;s device. You can close this page.</p>
        )}
      </div>
    );

  return (
    <form
      className="card space-y-4 p-5 sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await signLiabilityWaiver({
            token,
            signedName,
            isMinor: Boolean(isMinor),
            guardianName: guardian,
            emergencyName: emName,
            emergencyPhone: emPhone,
            photoConsent: photo,
            agree,
          });
          if (!r.ok) return setError(r.error);
          setDone(true);
        });
      }}
    >
      <div className="max-h-[55vh] overflow-y-auto whitespace-pre-line rounded-xl border border-ink-200 bg-ink-50 p-4 text-[13px] leading-relaxed text-ink-800">
        {waiverText}
      </div>

      <fieldset>
        <legend className="label">Participant age</legend>
        <div className="grid grid-cols-2 gap-2">
          {[
            { v: false, l: "19 or older" },
            { v: true, l: "Under 19" },
          ].map((o) => (
            <label
              key={o.l}
              className="flex cursor-pointer items-center justify-center rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50"
            >
              <input type="radio" name="age" className="sr-only" required checked={isMinor === o.v} onChange={() => setIsMinor(o.v)} />
              {o.l}
            </label>
          ))}
        </div>
      </fieldset>

      {isMinor && (
        <div>
          <label className="label" htmlFor="w-guardian">
            Parent / guardian full name (signature)
          </label>
          <input id="w-guardian" className="input" value={guardian} onChange={(e) => setGuardian(e.target.value)} required />
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="w-em-name">
            Emergency contact name
          </label>
          <input id="w-em-name" className="input" value={emName} onChange={(e) => setEmName(e.target.value)} required />
        </div>
        <div>
          <label className="label" htmlFor="w-em-phone">
            Emergency contact phone
          </label>
          <input id="w-em-phone" type="tel" inputMode="tel" className="input" value={emPhone} onChange={(e) => setEmPhone(e.target.value)} required />
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-2 text-sm text-ink-700">
        <input type="checkbox" checked={photo} onChange={(e) => setPhoto(e.target.checked)} className="mt-1" />
        <span>
          <b>Optional:</b> I&apos;m happy to appear in photos or videos taken in class for Dwell Studio&apos;s
          website and social media.
        </span>
      </label>

      <div>
        <label className="label" htmlFor="w-sign">
          Type your full name to sign {isMinor ? "(participant)" : ""}
        </label>
        <input
          id="w-sign"
          className="input font-serif text-lg italic"
          placeholder={name}
          value={signedName}
          onChange={(e) => setSignedName(e.target.value)}
          autoComplete="name"
          required
        />
      </div>

      <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-ink-200 bg-ink-50 p-3 text-sm text-ink-800">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1 h-4 w-4" required />
        <span>
          I have read and understand this General Release of Liability, I agree to its terms, and I agree that
          typing my name is my legal signature.
        </span>
      </label>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={pending || !agree || isMinor === null} className="btn-primary w-full py-3 text-base">
        {pending ? "Signing…" : "Sign waiver"}
      </button>
      <p className="text-center text-xs text-ink-500">
        Signed {new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })} · Dwell Studio,
        Lincoln, NE
      </p>
    </form>
  );
}
