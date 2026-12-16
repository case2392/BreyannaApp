// Communication preferences: how each person would like to hear from us.
// Browser-safe (no database imports).

export type CommPref = "EMAIL" | "TEXT" | "BOTH";
export const COMM_PREFS: { value: CommPref; label: string; short: string }[] = [
  { value: "EMAIL", label: "Email", short: "📧 Email" },
  { value: "TEXT", label: "Text message", short: "💬 Text" },
  { value: "BOTH", label: "Both email and text", short: "📧💬 Both" },
];

export const isCommPref = (v: unknown): v is CommPref => v === "EMAIL" || v === "TEXT" || v === "BOTH";

export function commPrefLabel(v: string | null | undefined) {
  return COMM_PREFS.find((p) => p.value === v)?.short ?? "Not chosen yet";
}

// Shown next to the choice whenever texts are selected (what carriers require
// for text-message consent).
export const SMS_CONSENT_TEXT =
  "By choosing text messages, you agree to receive texts from Dwell Studio about your classes, bookings and studio updates at the number provided. Message frequency varies. Msg & data rates may apply. Reply STOP to opt out or HELP for help. Consent isn't a condition of purchase.";

type Person = {
  email?: string | null;
  phone?: string | null;
  commPref?: string | null;
  smsConsentAt?: Date | null;
  smsOptOutAt?: Date | null;
};

// Can we text them? Only if they chose texts (and agreed), have a phone
// number, and haven't replied STOP.
export function canText(u: Person) {
  return (u.commPref === "TEXT" || u.commPref === "BOTH") && Boolean(u.smsConsentAt) && !u.smsOptOutAt && Boolean(u.phone);
}

// Should they get emails? Everyone except people who chose texts only (and
// can actually be texted) — so nobody silently gets nothing.
export function wantsEmail(u: Person) {
  if (!u.email) return false;
  return !(u.commPref === "TEXT" && canText(u));
}
