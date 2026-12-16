"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { notifyStudio } from "@/lib/notify";
import { sendEmail } from "@/lib/messaging";
import { messageMember } from "@/lib/contact";
import { dayLabel, timeLabel } from "@/lib/format";
import {
  LIABILITY_WAIVER_TEXT,
  WAIVER_VERSION,
  readWaiverToken,
  waiverLink,
  waiverStatus,
} from "@/lib/liabilityWaiver";

const digits = (s: string) => s.replace(/\D/g, "");
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

async function requireStaff() {
  const u = await getCurrentUser();
  if (!u || !isStaff(u.role)) throw new Error("Not authorized");
  return u;
}

function refresh() {
  revalidatePath("/admin/schedule/[id]", "page");
  revalidatePath("/admin/members/[id]", "page");
  revalidatePath("/account");
  revalidatePath("/schedule");
}

// Sign the waiver — from a signing link (members & guests, no login needed),
// or as the signed-in member.
export async function signLiabilityWaiver(input: {
  token?: string;
  signedName: string;
  isMinor: boolean;
  guardianName?: string;
  emergencyName: string;
  emergencyPhone: string;
  photoConsent: boolean;
  agree: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await getCurrentUser();
  const t = readWaiverToken(input.token);
  if (input.token && !t) return { ok: false, error: "This signing link isn't valid — please ask the studio for a new one." };

  // Who is signing.
  let person: { userId: string | null; guestBookingId: string | null; name: string; email: string | null; phone: string | null };
  if (t?.kind === "g") {
    const g = await prisma.guestBooking.findUnique({ where: { id: t.id } });
    if (!g) return { ok: false, error: "We couldn't find this guest spot." };
    person = { userId: null, guestBookingId: g.id, name: `${g.firstName} ${g.lastName}`, email: g.email, phone: g.phone };
  } else {
    const uid = t?.kind === "u" ? t.id : me?.id;
    const u = uid ? await prisma.user.findUnique({ where: { id: uid } }) : null;
    if (!u) return { ok: false, error: "Please sign in to sign the waiver." };
    person = { userId: u.id, guestBookingId: null, name: `${u.firstName} ${u.lastName}`, email: u.email, phone: u.phone };
  }

  if (!input.agree) return { ok: false, error: "Please check the box to agree." };
  const signedName = input.signedName.trim().slice(0, 120);
  if (words(signedName) < 2) return { ok: false, error: "Please type your full name (first and last) as your signature." };
  const guardianName = (input.guardianName ?? "").trim().slice(0, 120);
  if (input.isMinor && words(guardianName) < 2)
    return { ok: false, error: "Participants under 19 need a parent or guardian to type their full name." };
  const emName = input.emergencyName.trim().slice(0, 120);
  const emPhone = input.emergencyPhone.trim().slice(0, 40);
  if (!emName || digits(emPhone).length < 10)
    return { ok: false, error: "Please add an emergency contact name and phone number." };

  const via = t && me && isStaff(me.role) ? "STUDIO" : "ONLINE";
  await prisma.liabilityWaiver.create({
    data: {
      userId: person.userId,
      guestBookingId: person.guestBookingId,
      name: person.name,
      email: person.email,
      phone: person.phone,
      signedName,
      isMinor: input.isMinor,
      guardianName: input.isMinor ? guardianName : null,
      emergencyContact: `${emName} — ${emPhone}`,
      photoConsent: input.photoConsent,
      text: LIABILITY_WAIVER_TEXT,
      version: WAIVER_VERSION,
      signedVia: via,
    },
  });

  const when = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });
  const summary =
    `Participant: ${person.name}${person.guestBookingId ? " (guest)" : ""}\nSigned as: ${signedName}\nSigned: ${when}${via === "STUDIO" ? " (on the studio's device)" : ""}` +
    (input.isMinor ? `\nUnder 19 — parent/guardian: ${guardianName}` : "") +
    `\nEmergency contact: ${emName} — ${emPhone}\nPhotos/videos OK: ${input.photoConsent ? "Yes" : "No"}` +
    (person.email ? `\nEmail: ${person.email}` : "") +
    (person.phone ? `\nPhone: ${person.phone}` : "");
  await notifyStudio(`Waiver signed: ${person.name}`, `${summary}\n\n---\n${LIABILITY_WAIVER_TEXT}`);
  if (person.email)
    await sendEmail(
      person.email,
      "Your signed Dwell Studio waiver",
      `Hi ${person.name.split(" ")[0]},\n\nThank you for signing! Here's a copy for your records.\n\n${summary}\n\n---\n${LIABILITY_WAIVER_TEXT}\n\nSee you in class! 🤍\nDwell Studio`
    ).catch(() => {});
  refresh();
  return { ok: true };
}

// Staff: they signed a paper form — record it.
export async function markPaperWaiver(kind: "u" | "g", id: string) {
  await requireStaff();
  const p =
    kind === "g"
      ? await prisma.guestBooking.findUnique({ where: { id } }).then((g) => g && { userId: null, guestBookingId: g.id, name: `${g.firstName} ${g.lastName}`, email: g.email, phone: g.phone })
      : await prisma.user.findUnique({ where: { id } }).then((u) => u && { userId: u.id, guestBookingId: null, name: `${u.firstName} ${u.lastName}`, email: u.email, phone: u.phone });
  if (!p) return { ok: false as const, error: "Not found." };
  await prisma.liabilityWaiver.create({
    data: {
      ...p,
      signedName: "(signed the paper form)",
      emergencyContact: "On the paper form",
      text: "Signed on the studio's paper General Release of Liability — the paper copy is kept at the studio.",
      version: "paper",
      signedVia: "PAPER",
    },
  });
  refresh();
  return { ok: true as const };
}

// Staff: send the signing link to everyone in a class who hasn't signed
// (members by email/text as they prefer; guests by email when we have one).
export async function sendWaiverRequests(sessionId: string) {
  await requireStaff();
  const s = await prisma.classSession.findUnique({
    where: { id: sessionId },
    include: {
      classType: true,
      bookings: { where: { status: { in: ["BOOKED", "WAITLISTED"] } }, include: { user: true } },
      guestBookings: { where: { status: { not: "CANCELLED" } } },
    },
  });
  if (!s) return { ok: false as const, error: "Class not found." };
  const status = await waiverStatus(
    s.bookings.map((b) => ({ id: b.userId, email: b.user.email, phone: b.user.phone })),
    s.guestBookings.map((g) => ({ id: g.id, email: g.email, phone: g.phone }))
  );
  const when = `${s.classType.name} on ${dayLabel(s.startsAt)} at ${timeLabel(s.startsAt)}`;
  let sent = 0;
  const noEmailGuests: string[] = [];
  for (const b of s.bookings) {
    if (status.members.has(b.userId)) continue;
    const link = waiverLink("u", b.userId);
    const r = await messageMember(b.userId, {
      kind: "waiver_request",
      subject: "Quick step before class: your Dwell Studio waiver 🤍",
      email: `Hi ${b.user.firstName},\n\nWe're so excited to see you at ${when}! Before class, please take a minute to read and sign our General Release of Liability — it only takes a minute on your phone:\n\n${link}\n\nThank you for helping us take good care of you!\nDwell Studio`,
      text: `Hi ${b.user.firstName}! Before ${s.classType.name} at Dwell, please sign our quick waiver: ${link} Thank you! 🤍`,
    });
    if (r.email || r.text) sent++;
  }
  for (const g of s.guestBookings) {
    if (status.guests.has(g.id)) continue;
    if (!g.email) {
      noEmailGuests.push(`${g.firstName} ${g.lastName}`);
      continue;
    }
    const r = await sendEmail(
      g.email,
      "Quick step before class: your Dwell Studio waiver 🤍",
      `Hi ${g.firstName},\n\nWe're so glad you're joining us for ${when}! Before class, please read and sign our General Release of Liability:\n\n${waiverLink("g", g.id)}\n\nSee you soon!\nDwell Studio`
    );
    if (r.ok) sent++;
  }
  return { ok: true as const, sent, noEmailGuests };
}
