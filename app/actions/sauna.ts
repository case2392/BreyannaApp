"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { bookSauna, cancelSauna, editSaunaBooking, rescheduleSauna, saveSaunaSettings, type SaunaEdit } from "@/lib/sauna";
import { signWaiver } from "@/lib/saunaWaiver";
import { SAUNA_PROGRAMS } from "@/lib/saunaPrograms";
import { DAY_NAMES, MAX_WINDOWS, normalizeSaunaSettings } from "@/lib/saunaShared";

async function requireStaff() {
  const user = await getCurrentUser();
  if (!user || !isStaff(user.role)) throw new Error("Not authorized");
  return user;
}

function refresh() {
  revalidatePath("/sauna");
  revalidatePath("/bookings");
  revalidatePath("/account");
  revalidatePath("/admin/sauna");
  revalidatePath("/admin/members/[id]", "page");
}

// ---- Members ---------------------------------------------------------------

export async function bookMySauna(input: {
  startsAt: string;
  minutes?: number;
  program?: string | null;
  people?: number;
  guestNames?: string;
  privacy?: "PRIVATE" | "OPEN";
}) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Please sign in." };
  const res = await bookSauna({ ...input, userId: user.id });
  if (res.ok) refresh();
  return res;
}

export async function cancelMySauna(bookingId: string) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Please sign in." };
  const res = await cancelSauna(bookingId, { userId: user.id });
  if (res.ok) refresh();
  return res;
}

// ---- Staff -----------------------------------------------------------------

export async function saveSaunaSettingsForm(_prev: unknown, formData: FormData) {
  await requireStaff();
  // Up to 4 open-hours windows per day: win-<day>-<n>-open / -close.
  const rawHours = DAY_NAMES.map((_, i) => ({
    windows: Array.from({ length: MAX_WINDOWS }, (_, n) => ({
      open: String(formData.get(`win-${i}-${n}-open`) || ""),
      close: String(formData.get(`win-${i}-${n}-close`) || ""),
    })).filter((w) => w.open && w.close),
  }));
  const next = normalizeSaunaSettings({
    enabled: formData.get("enabled") === "on",
    name: formData.get("name"),
    description: formData.get("description"),
    lengths: String(formData.get("lengths") || ""),
    programs: SAUNA_PROGRAMS.map((p) => ({
      key: p.key,
      enabled: formData.get(`prog-${p.key}-on`) === "on",
      minutes: Number(formData.get(`prog-${p.key}-min`)) || p.minutes,
    })),
    bufferMinutes: formData.get("bufferMinutes"),
    maxPeople: formData.get("maxPeople"),
    capacity: formData.get("capacity"),
    bookAheadDays: formData.get("bookAheadDays"),
    minNoticeMinutes: formData.get("minNoticeMinutes"),
    cancelHours: formData.get("cancelHours"),
    dailyLimit: formData.get("dailyLimit"),
    guidelines: formData.get("guidelines"),
    waiverText: formData.get("waiverText"),
    waiverEmail: formData.get("waiverEmail"),
    hours: rawHours,
  });
  // Check each day's windows: end after start, and no two overlapping.
  for (const [i, raw] of rawHours.entries()) {
    for (const w of raw.windows) {
      if (w.open >= w.close)
        return { error: `${DAY_NAMES[i]}: each closing time must be after its opening time.` };
    }
    const sorted = [...raw.windows].sort((a, b) => a.open.localeCompare(b.open));
    for (let k = 1; k < sorted.length; k++) {
      if (sorted[k].open < sorted[k - 1].close)
        return { error: `${DAY_NAMES[i]}: two of the time windows overlap.` };
    }
  }
  await saveSaunaSettings(next);
  refresh();
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function staffBookSauna(_prev: unknown, formData: FormData) {
  await requireStaff();
  const userId = String(formData.get("userId") || "");
  const startsAt = String(formData.get("startsAt") || "");
  if (!userId) return { error: "Choose a member." };
  if (!startsAt) return { error: "Choose a time." };
  const res = await bookSauna({
    userId,
    startsAt,
    people: Number(formData.get("people")) || 1,
    minutes: Number(formData.get("minutes")) || undefined,
    program: String(formData.get("program") || "") || null,
    privacy: formData.get("privacy") === "OPEN" ? "OPEN" : "PRIVATE",
    guestNames: String(formData.get("guestNames") || ""),
    staff: true,
    comp: formData.get("comp") === "on",
  });
  if (!res.ok) return { error: res.error };
  refresh();
  return { ok: true };
}

export async function staffCancelSauna(bookingId: string, refund: boolean) {
  await requireStaff();
  const res = await cancelSauna(bookingId, { staff: true, refund });
  refresh();
  return res;
}

export async function setSaunaBookingStatus(
  bookingId: string,
  status: "BOOKED" | "ATTENDED" | "NO_SHOW"
) {
  await requireStaff();
  await prisma.saunaBooking.updateMany({
    where: { id: bookingId, status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] } },
    data: { status },
  });
  refresh();
  return { ok: true };
}

export async function addSaunaBlock(_prev: unknown, formData: FormData) {
  await requireStaff();
  const date = String(formData.get("date") || "");
  const allDay = formData.get("allDay") === "on";
  const from = allDay ? "00:00" : String(formData.get("from") || "");
  const to = allDay ? "" : String(formData.get("to") || "");
  if (!date) return { error: "Pick a date." };
  const startsAt = new Date(`${date}T${from || "00:00"}:00Z`);
  let endsAt = to ? new Date(`${date}T${to}:00Z`) : new Date(startsAt.getTime() + 24 * 3600e3);
  if (allDay) endsAt = new Date(new Date(`${date}T00:00:00Z`).getTime() + 24 * 3600e3);
  if (isNaN(startsAt.getTime()) || isNaN(endsAt.getTime()) || endsAt <= startsAt)
    return { error: "The end time must be after the start time." };
  await prisma.saunaBlock.create({
    data: {
      startsAt,
      endsAt,
      reason: String(formData.get("reason") || "").trim().slice(0, 120) || null,
    },
  });
  refresh();
  return { ok: true };
}

export async function deleteSaunaBlock(id: string) {
  await requireStaff();
  await prisma.saunaBlock.deleteMany({ where: { id } });
  refresh();
  return { ok: true };
}

// ---- Waiver & changing a time ---------------------------------------------

export async function signMySaunaWaiver(input: {
  signedName: string;
  healthNotes?: string;
  agree: boolean;
}) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Please sign in." };
  const res = await signWaiver(user.id, input);
  if (res.ok) refresh();
  return res;
}

export async function rescheduleMySauna(bookingId: string, startsAt: string, minutes?: number) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Please sign in." };
  const res = await rescheduleSauna(bookingId, startsAt, { userId: user.id, minutes });
  if (res.ok) refresh();
  return res;
}

export async function staffRescheduleSauna(bookingId: string, startsAt: string, minutes?: number) {
  await requireStaff();
  const res = await rescheduleSauna(bookingId, startsAt, { staff: true, minutes });
  if (res.ok) refresh();
  return res;
}

// Staff: change a booking's time, length, private/open and program.
export async function staffEditSauna(bookingId: string, edit: SaunaEdit) {
  await requireStaff();
  const res = await editSaunaBooking(bookingId, edit, { staff: true });
  if (res.ok) refresh();
  return res;
}
