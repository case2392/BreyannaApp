// Small formatting helpers shared across the app.

// Capacity limits (and "Sold out") only apply to cycle classes — limited bikes.
// Everything else is effectively unlimited.
export function capacityLimited(className: string): boolean {
  return /cycle/i.test(className);
}

export function money(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

// A plain-language list of what a plan includes, derived from its settings —
// so members see the details even when no description is written.
export function planInclusions(plan: {
  kind: string;
  credits: number;
  guestPassesPerMonth: number;
  restrictedClass: string | null;
  category?: string;
  saunaPerMonth?: number;
}): string[] {
  if (plan.category === "SAUNA") {
    return [
      plan.kind === "UNLIMITED"
        ? "Unlimited sauna sessions"
        : `${plan.credits} sauna session${plan.credits === 1 ? "" : "s"}`,
      "Private or open sessions",
      plan.kind === "UNLIMITED" ? "Auto-renews monthly" : "Sessions never expire",
    ];
  }
  const items: string[] = [];
  items.push(
    plan.kind === "UNLIMITED"
      ? "Unlimited classes"
      : `${plan.credits} class credit${plan.credits === 1 ? "" : "s"}`
  );
  items.push(
    plan.kind === "UNLIMITED" ? "Auto-renews monthly" : "Credits never expire"
  );
  if (plan.guestPassesPerMonth > 0) {
    const n = plan.guestPassesPerMonth;
    items.push(
      plan.kind === "UNLIMITED"
        ? `${n} guest pass${n === 1 ? "" : "es"} each month`
        : `${n} guest pass${n === 1 ? "" : "es"} included`
    );
  }
  const r = plan.restrictedClass?.trim();
  if (r) items.push(`For ${r} classes only`);
  return items;
}

// Extras a class membership includes — shown highlighted on plan cards and on
// a member's own plan, so they stand out when skimming.
export function planPerks(plan: {
  category?: string;
  saunaPerMonth?: number;
  bonusClassesPerMonth?: number;
}): string[] {
  if (plan.category === "SAUNA") return [];
  const perks: string[] = [];
  const bonus = plan.bonusClassesPerMonth ?? 0;
  if (bonus > 0) perks.push(`Plus ${bonus} free adult class${bonus === 1 ? "" : "es"} a month`);
  const sauna = plan.saunaPerMonth ?? 0;
  if (sauna < 0) perks.push("Unlimited infrared sauna");
  else if (sauna > 0)
    perks.push(`${sauna} infrared sauna session${sauna === 1 ? "" : "s"} a month`);
  return perks;
}

export function dayLabel(d: Date): string {
  return d.toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

export function timeLabel(d: Date): string {
  return d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function shortDate(d: Date): string {
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// A short "how long ago" label, e.g. "today", "3 days ago", "2 weeks ago".
// Returns "Never" when no date is given.
export function timeAgo(d: Date | null | undefined): string {
  if (!d) return "Never";
  const ms = Date.now() - d.getTime();
  const day = 24 * 60 * 60 * 1000;
  const days = Math.floor(ms / day);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks} week${weeks === 1 ? "" : "s"} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(days / 365);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

// Group an array by a string key into an ordered Map.
export function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const arr = map.get(k);
    if (arr) arr.push(item);
    else map.set(k, [item]);
  }
  return map;
}

// Monday 00:00 of the week containing `from`, shifted by `weekOffset` weeks.
export function startOfWeek(from: Date, weekOffset = 0): Date {
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  // getDay(): 0=Sun..6=Sat. Shift so Monday is the first day.
  const diff = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - diff + weekOffset * 7);
  return d;
}

export function addDays(d: Date, days: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + days);
  return r;
}

export function weekdayShort(d: Date): string {
  return d.toLocaleDateString("en-US", { weekday: "short" });
}

export function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export type PlanBullet = { text: string; highlight: boolean };

// The bullet points a plan card shows: the studio's own list if it has one,
// otherwise the automatic ones (what's included, then highlighted perks).
export function planBullets(plan: {
  bullets?: string | null;
  kind: string;
  credits: number;
  guestPassesPerMonth: number;
  restrictedClass: string | null;
  category?: string;
  saunaPerMonth?: number;
  bonusClassesPerMonth?: number;
}): PlanBullet[] {
  const custom = parseBullets(plan.bullets);
  if (custom) return custom;
  return [
    ...planInclusions(plan).map((text) => ({ text, highlight: false })),
    ...planPerks(plan).map((text) => ({ text, highlight: true })),
  ];
}

// Read stored custom bullets; null when there aren't any (or they're invalid).
export function parseBullets(raw: string | null | undefined): PlanBullet[] | null {
  if (!raw) return null;
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return null;
    const clean = list
      .map((b: any) => ({ text: String(b?.text ?? "").trim().slice(0, 140), highlight: Boolean(b?.highlight) }))
      .filter((b: PlanBullet) => b.text);
    return clean.length ? clean.slice(0, 15) : null;
  } catch {
    return null;
  }
}
