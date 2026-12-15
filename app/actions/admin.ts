"use server";

import { freeWeekRange, normalizeFreeWeek, refundFreeWeekCredits, saveFreeWeek } from "@/lib/freeWeek";
import { revalidatePath } from "next/cache";
import { parseSaleForm, parseSaleDuration } from "@/lib/sale";
import { saveSaleBannerSettings } from "@/lib/saleBanner";
import { randomUUID } from "crypto";
import { prisma } from "@/lib/db";
import { getCurrentUser, isStaff, hashPassword } from "@/lib/auth";
import { grantMembership } from "@/lib/membership";
import { stripe, stripeEnabled } from "@/lib/stripe";
import { stripeMonthlyRate } from "@/lib/stripeRate";
import { findExistingAccount, mergeAccounts } from "@/lib/accounts";
import { capacityLimited, dayLabel, timeLabel, money, parseBullets } from "@/lib/format";
import { bookClass, cancelGuestBooking, staffCancelBooking } from "@/lib/booking";
import { fireAutomation } from "@/lib/automations";
import { sendEmail } from "@/lib/messaging";

async function requireStaff() {
  const user = await getCurrentUser();
  if (!user || !isStaff(user.role)) throw new Error("Not authorized");
  return user;
}

// ---- Schedule --------------------------------------------------------------

export async function createSession(_prev: unknown, formData: FormData) {
  await requireStaff();

  const classTypeId = String(formData.get("classTypeId") || "");
  const instructorId = String(formData.get("instructorId") || "");
  const roomName = String(formData.get("roomName") || "").trim();
  const date = String(formData.get("date") || "");
  const time = String(formData.get("time") || "");

  if (!classTypeId || !instructorId || !date || !time) {
    return { error: "Please fill in class, instructor, date and time." };
  }

  const startsAt = new Date(`${date}T${time}`);
  if (isNaN(startsAt.getTime())) return { error: "Invalid date or time." };

  const classType = await prisma.classType.findUnique({
    where: { id: classTypeId },
  });
  if (!classType) return { error: "Class type not found." };

  // Resolve the chosen location to a room record (create it the first time).
  let roomId: string | null = null;
  if (roomName) {
    const room =
      (await prisma.room.findFirst({ where: { name: roomName } })) ??
      (await prisma.room.create({ data: { name: roomName } }));
    roomId = room.id;
  }

  // Capacity only matters for cycle classes (limited bikes). Other classes are
  // effectively unlimited.
  const entered = Number(formData.get("capacity"));
  const capacity = capacityLimited(classType.name)
    ? entered && entered > 0
      ? entered
      : classType.capacity
    : 100000;

  // Invite-only class: hidden everywhere, reservable only via its secret link.
  const isPrivate = formData.get("isPrivate") === "on";
  const inviteToken = isPrivate ? randomUUID().replace(/-/g, "") : null;

  await prisma.classSession.create({
    data: {
      classTypeId,
      instructorId,
      roomId,
      startsAt,
      capacity,
      isPrivate,
      inviteToken,
      theme: String(formData.get("theme") || "").trim().slice(0, 80) || null,
    },
  });

  revalidatePath("/admin/schedule");
  revalidatePath("/schedule");
  return { ok: true };
}

// Edit an existing class's details (time, instructor, location, etc.) after
// it's been posted. Doesn't touch existing bookings.
export async function updateSession(_prev: unknown, formData: FormData) {
  await requireStaff();

  const sessionId = String(formData.get("sessionId") || "");
  const classTypeId = String(formData.get("classTypeId") || "");
  const instructorId = String(formData.get("instructorId") || "");
  const roomName = String(formData.get("roomName") || "").trim();
  const date = String(formData.get("date") || "");
  const time = String(formData.get("time") || "");

  if (!sessionId) return { error: "Missing class." };
  if (!classTypeId || !instructorId || !date || !time) {
    return { error: "Please fill in class, instructor, date and time." };
  }

  const startsAt = new Date(`${date}T${time}`);
  if (isNaN(startsAt.getTime())) return { error: "Invalid date or time." };

  const classType = await prisma.classType.findUnique({
    where: { id: classTypeId },
  });
  if (!classType) return { error: "Class type not found." };

  // Resolve the chosen location to a room record (create it the first time).
  let roomId: string | null = null;
  if (roomName) {
    const room =
      (await prisma.room.findFirst({ where: { name: roomName } })) ??
      (await prisma.room.create({ data: { name: roomName } }));
    roomId = room.id;
  }

  // Keep the current capacity unless the staff entered a new one; non-cycle
  // classes stay effectively unlimited.
  const existing = await prisma.classSession.findUnique({
    where: { id: sessionId },
    select: { capacity: true, inviteToken: true },
  });
  if (!existing) return { error: "Class not found." };
  const entered = Number(formData.get("capacity"));
  const capacity = capacityLimited(classType.name)
    ? entered && entered > 0
      ? entered
      : existing.capacity
    : 100000;

  // Keep a stable invite token; generate one the first time it becomes private.
  const isPrivate = formData.get("isPrivate") === "on";
  const inviteToken = isPrivate
    ? existing.inviteToken ?? randomUUID().replace(/-/g, "")
    : existing.inviteToken;

  await prisma.classSession.update({
    where: { id: sessionId },
    data: {
      classTypeId,
      instructorId,
      roomId,
      startsAt,
      capacity,
      isPrivate,
      inviteToken,
      theme: String(formData.get("theme") || "").trim().slice(0, 80) || null,
    },
  });

  revalidatePath("/admin/schedule");
  revalidatePath(`/admin/schedule/${sessionId}`);
  revalidatePath("/schedule");
  return { ok: true };
}

// Save staff notes about how a class went (no-shows, heads-ups, etc.).
export async function saveSessionNotes(sessionId: string, notes: string) {
  await requireStaff();
  await prisma.classSession.update({
    where: { id: sessionId },
    data: { notes: notes.trim() || null },
  });
  revalidatePath(`/admin/schedule/${sessionId}`);
  return { ok: true };
}

export async function cancelSession(sessionId: string) {
  await requireStaff();
  await prisma.$transaction([
    prisma.classSession.update({
      where: { id: sessionId },
      data: { cancelled: true },
    }),
    // Refund any credits that were charged for this session.
    ...(await refundSessionBookings(sessionId)),
  ]);
  revalidatePath("/admin/schedule");
  revalidatePath("/schedule");
  return { ok: true };
}

async function refundSessionBookings(sessionId: string) {
  const bookings = await prisma.booking.findMany({
    where: { sessionId, status: { in: ["BOOKED", "WAITLISTED"] }, membershipId: { not: null } },
    include: { session: { include: { classType: true } } },
  });
  const ops = [];
  for (const b of bookings) {
    if (b.membershipId) {
      ops.push(
        prisma.membership.update({
          where: { id: b.membershipId },
          data: {
            creditsRemaining: { increment: b.session.classType.creditCost },
          },
        })
      );
    }
  }
  ops.push(
    prisma.booking.updateMany({
      where: { sessionId, status: { in: ["BOOKED", "WAITLISTED"] } },
      data: { status: "CANCELLED" },
    })
  );
  return ops;
}

export async function markAttendance(
  bookingId: string,
  status: "ATTENDED" | "NO_SHOW" | "BOOKED"
) {
  await requireStaff();
  await prisma.booking.update({ where: { id: bookingId }, data: { status } });
  revalidatePath("/admin/schedule");
  return { ok: true };
}

// Staff removes a member from a class roster, optionally noting why. Refunds any
// credit and promotes the next person off the waitlist.
export async function staffRemoveBooking(bookingId: string, reason?: string) {
  await requireStaff();
  const result = await staffCancelBooking(bookingId, reason);
  if (!result.ok) return result;

  // Notify whoever was promoted off the waitlist into the freed spot.
  if (result.promotedUserId) {
    const [promoted, session] = await Promise.all([
      prisma.user.findUnique({ where: { id: result.promotedUserId } }),
      prisma.classSession.findUnique({
        where: { id: result.sessionId },
        include: { classType: true },
      }),
    ]);
    if (promoted && session) {
      await fireAutomation(
        "waitlist_promotion",
        promoted,
        {
          className: session.classType.name,
          date: dayLabel(session.startsAt),
          time: timeLabel(session.startsAt),
        },
        { classTypeId: session.classTypeId }
      );
    }
  }

  revalidatePath(`/admin/schedule/${result.sessionId}`);
  revalidatePath("/admin/schedule");
  revalidatePath("/admin");
  revalidatePath("/schedule");
  revalidatePath("/bookings");
  return result;
}

// Manually open/close booking for a single class (independent of the automatic
// 2-hour cutoff). Staff can still add members even when it's closed.
export async function setRegistrationClosed(sessionId: string, closed: boolean) {
  await requireStaff();
  await prisma.classSession.update({
    where: { id: sessionId },
    data: { registrationClosed: closed },
  });
  revalidatePath("/admin/schedule");
  revalidatePath(`/admin/schedule/${sessionId}`);
  revalidatePath("/schedule");
  return { ok: true };
}

// ---- Class types & instructors --------------------------------------------

export async function createClassType(_prev: unknown, formData: FormData) {
  await requireStaff();
  const name = String(formData.get("name") || "").trim();
  if (!name) return { error: "Name is required." };

  await prisma.classType.create({
    data: {
      name,
      description: String(formData.get("description") || "").trim() || null,
      duration: Number(formData.get("duration")) || 60,
      capacity: Number(formData.get("capacity")) || 12,
      creditCost: Number(formData.get("creditCost")) || 1,
      free: formData.get("free") === "on",
      color: String(formData.get("color") || "#6A7A5F"),
      allowedPlanIds:
        formData
          .getAll("allowedPlanIds")
          .map((v) => String(v).trim())
          .filter(Boolean)
          .join(",") || null,
    },
  });
  revalidatePath("/admin/classes");
  return { ok: true };
}

export async function createInstructor(_prev: unknown, formData: FormData) {
  await requireStaff();
  const name = String(formData.get("name") || "").trim();
  if (!name) return { error: "Name is required." };

  await prisma.instructor.create({
    data: {
      name,
      bio: String(formData.get("bio") || "").trim() || null,
    },
  });
  revalidatePath("/admin/classes");
  return { ok: true };
}

export async function updateInstructor(_prev: unknown, formData: FormData) {
  await requireStaff();
  const id = String(formData.get("id") || "");
  const name = String(formData.get("name") || "").trim();
  if (!id || !name) return { error: "Name is required." };
  await prisma.instructor.update({
    where: { id },
    data: { name, bio: String(formData.get("bio") || "").trim() || null },
  });
  revalidatePath("/admin/classes");
  return { ok: true };
}

export async function deleteInstructor(instructorId: string) {
  await requireStaff();
  const inUse = await prisma.classSession.count({ where: { instructorId } });
  if (inUse > 0)
    return {
      ok: false,
      error: "This instructor has classes on the schedule — remove or reassign those first.",
    };
  await prisma.instructor.delete({ where: { id: instructorId } });
  revalidatePath("/admin/classes");
  return { ok: true };
}

// ---- Rooms -----------------------------------------------------------------

export async function createRoom(_prev: unknown, formData: FormData) {
  await requireStaff();
  const name = String(formData.get("name") || "").trim();
  if (!name) return { error: "Name is required." };
  await prisma.room.create({
    data: { name, capacity: Number(formData.get("capacity")) || 12 },
  });
  revalidatePath("/admin/classes");
  return { ok: true };
}

export async function updateRoom(_prev: unknown, formData: FormData) {
  await requireStaff();
  const id = String(formData.get("id") || "");
  const name = String(formData.get("name") || "").trim();
  if (!id || !name) return { error: "Name is required." };
  await prisma.room.update({
    where: { id },
    data: { name, capacity: Number(formData.get("capacity")) || 12 },
  });
  revalidatePath("/admin/classes");
  return { ok: true };
}

export async function deleteRoom(roomId: string) {
  await requireStaff();
  const inUse = await prisma.classSession.count({ where: { roomId } });
  if (inUse > 0)
    return {
      ok: false,
      error: "This room has classes on the schedule — remove those first.",
    };
  await prisma.room.delete({ where: { id: roomId } });
  revalidatePath("/admin/classes");
  return { ok: true };
}

// ---- Plans -----------------------------------------------------------------

// Plan-side view of class access: add/remove a plan from the "who can book"
// list of each class type that has one. Only class types with an explicit list
// are touched — unconfigured class types keep their default rules (adding a
// plan to an empty list would lock everyone else out).
async function syncPlanClassAccess(planId: string, formData: FormData) {
  if (formData.get("classAccessShown") !== "1") return;
  const checked = new Set(
    formData.getAll("classTypeIds").map((v) => String(v).trim()).filter(Boolean)
  );
  const classTypes = await prisma.classType.findMany({
    where: { allowedPlanIds: { not: null } },
    select: { id: true, allowedPlanIds: true },
  });
  for (const ct of classTypes) {
    const list = (ct.allowedPlanIds ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (list.length === 0) continue;
    const has = list.includes(planId);
    const want = checked.has(ct.id);
    if (has === want) continue;
    const next = want ? [...list, planId] : list.filter((id) => id !== planId);
    await prisma.classType.update({
      where: { id: ct.id },
      data: { allowedPlanIds: next.length > 0 ? next.join(",") : null },
    });
  }
  revalidatePath("/admin/classes");
}

// Class plans: sauna sessions included per month (-1 = unlimited).
function saunaIncluded(formData: FormData): number {
  const mode = String(formData.get("saunaIncluded") || "NONE");
  if (mode === "UNLIMITED") return -1;
  if (mode === "LIMITED")
    return Math.min(60, Math.max(1, Math.round(Number(formData.get("saunaPerMonth")) || 1)));
  return 0;
}

// Class plans: monthly bonus classes (e.g. 1 adult class for Mommy & Me).
function bonusClasses(formData: FormData, category: string) {
  const n = Math.round(Number(formData.get("bonusClassesPerMonth")) || 0);
  const ids = formData
    .getAll("bonusClassTypeIds")
    .map((v) => String(v).trim())
    .filter(Boolean);
  if (category === "SAUNA" || n <= 0 || ids.length === 0)
    return { bonusClassesPerMonth: 0, bonusClassTypeIds: null };
  return { bonusClassesPerMonth: Math.min(30, n), bonusClassTypeIds: ids.join(",") };
}

export async function createPlan(_prev: unknown, formData: FormData) {
  await requireStaff();
  const name = String(formData.get("name") || "").trim();
  const kind = String(formData.get("kind") || "PACK") as
    | "UNLIMITED"
    | "PACK"
    | "DROP_IN";
  const price = Number(formData.get("price")) || 0;
  if (!name) return { error: "Name is required." };
  const sale = parseSaleForm(formData, Math.round(price * 100));
  if ("error" in sale) return { error: sale.error };

  const category = formData.get("category") === "SAUNA" ? "SAUNA" : "CLASS";
  const created = await prisma.membershipPlan.create({
    data: {
      ...sale,
      category,
      ...(kind === "UNLIMITED"
        ? parseSaleDuration(formData)
        : { saleLockedIn: false, saleMonths: 1 }),
      name,
      description: String(formData.get("description") || "").trim() || null,
      kind,
      credits: kind === "UNLIMITED" ? 0 : Number(formData.get("credits")) || 0,
      priceCents: Math.round(price * 100),
      durationDays: Number(formData.get("durationDays")) || 30,
      guestPassesPerMonth:
        category === "SAUNA" ? 0 : Number(formData.get("guestPasses")) || 0,
      saunaPerMonth: category === "SAUNA" ? 0 : saunaIncluded(formData),
      ...bonusClasses(formData, category),
      badge: String(formData.get("badge") || "").trim().slice(0, 24) || null,
      bullets:
        formData.get("customBullets") === "on"
          ? (() => {
              const list = parseBullets(String(formData.get("bullets") || ""));
              return list ? JSON.stringify(list) : null;
            })()
          : null,
      requiresPlanIds:
        formData
          .getAll("requiresPlanIds")
          .map((v) => String(v).trim())
          .filter(Boolean)
          .join(",") || null,
      restrictedClass:
        category === "SAUNA"
          ? null
          : String(formData.get("restrictedClass") || "").trim() || null,
    },
  });
  if (category === "CLASS") await syncPlanClassAccess(created.id, formData);
  revalidatePath("/admin/plans");
  revalidatePath("/memberships");
  revalidatePath("/sauna");
  revalidatePath("/");
  return { ok: true };
}

export async function togglePlan(planId: string, active: boolean) {
  await requireStaff();
  await prisma.membershipPlan.update({
    where: { id: planId },
    data: { active },
  });
  revalidatePath("/admin/plans");
  revalidatePath("/memberships");
  return { ok: true };
}

export async function updatePlan(_prev: unknown, formData: FormData) {
  await requireStaff();
  const id = String(formData.get("id") || "");
  const name = String(formData.get("name") || "").trim();
  const kind = String(formData.get("kind") || "PACK") as
    | "UNLIMITED"
    | "PACK"
    | "DROP_IN";
  const price = Number(formData.get("price")) || 0;
  if (!id || !name) return { error: "Name is required." };
  const sale = parseSaleForm(formData, Math.round(price * 100));
  if ("error" in sale) return { error: sale.error };

  const category = formData.get("category") === "SAUNA" ? "SAUNA" : "CLASS";
  await prisma.membershipPlan.update({
    where: { id },
    data: {
      ...sale,
      category,
      ...(kind === "UNLIMITED"
        ? parseSaleDuration(formData)
        : { saleLockedIn: false, saleMonths: 1 }),
      name,
      description: String(formData.get("description") || "").trim() || null,
      kind,
      credits: kind === "UNLIMITED" ? 0 : Number(formData.get("credits")) || 0,
      priceCents: Math.round(price * 100),
      durationDays: Number(formData.get("durationDays")) || 30,
      guestPassesPerMonth:
        category === "SAUNA" ? 0 : Number(formData.get("guestPasses")) || 0,
      saunaPerMonth: category === "SAUNA" ? 0 : saunaIncluded(formData),
      ...bonusClasses(formData, category),
      badge: String(formData.get("badge") || "").trim().slice(0, 24) || null,
      bullets:
        formData.get("customBullets") === "on"
          ? (() => {
              const list = parseBullets(String(formData.get("bullets") || ""));
              return list ? JSON.stringify(list) : null;
            })()
          : null,
      requiresPlanIds:
        formData
          .getAll("requiresPlanIds")
          .map((v) => String(v).trim())
          .filter(Boolean)
          .join(",") || null,
      restrictedClass:
        category === "SAUNA"
          ? null
          : String(formData.get("restrictedClass") || "").trim() || null,
    },
  });
  if (category === "CLASS") await syncPlanClassAccess(id, formData);
  revalidatePath("/admin/plans");
  revalidatePath("/memberships");
  revalidatePath("/sauna");
  revalidatePath("/");
  return { ok: true };
}

export async function deletePlan(planId: string) {
  await requireStaff();
  const inUse = await prisma.membership.count({ where: { planId } });
  if (inUse > 0)
    return {
      ok: false,
      error: "Members have purchased this plan — hide it instead of deleting.",
    };
  await prisma.membershipPlan.delete({ where: { id: planId } });
  revalidatePath("/admin/plans");
  revalidatePath("/memberships");
  return { ok: true };
}

// Quick hide/show a class type. Hidden types drop off the public site and the
// "add a class" dropdown; existing scheduled sessions are unaffected.
export async function toggleClassType(classTypeId: string, active: boolean) {
  await requireStaff();
  await prisma.classType.update({
    where: { id: classTypeId },
    data: { active },
  });
  revalidatePath("/admin/classes");
  revalidatePath("/schedule");
  revalidatePath("/");
  return { ok: true };
}

export async function updateClassType(_prev: unknown, formData: FormData) {
  await requireStaff();
  const id = String(formData.get("id") || "");
  const name = String(formData.get("name") || "").trim();
  if (!id || !name) return { error: "Name is required." };

  await prisma.classType.update({
    where: { id },
    data: {
      name,
      description: String(formData.get("description") || "").trim() || null,
      duration: Number(formData.get("duration")) || 60,
      capacity: Number(formData.get("capacity")) || 12,
      creditCost: Number(formData.get("creditCost")) || 1,
      free: formData.get("free") === "on",
      color: String(formData.get("color") || "#6A7A5F"),
      active: formData.get("active") === "on",
      allowedPlanIds:
        formData
          .getAll("allowedPlanIds")
          .map((v) => String(v).trim())
          .filter(Boolean)
          .join(",") || null,
    },
  });
  revalidatePath("/admin/classes");
  revalidatePath("/schedule");
  revalidatePath("/");
  return { ok: true };
}

export async function deleteClassType(classTypeId: string) {
  await requireStaff();
  const inUse = await prisma.classSession.count({ where: { classTypeId } });
  if (inUse > 0)
    return {
      ok: false,
      error: "This class has scheduled sessions — remove them first, or keep it.",
    };
  await prisma.classType.delete({ where: { id: classTypeId } });
  revalidatePath("/admin/classes");
  revalidatePath("/");
  return { ok: true };
}

// ---- Members ---------------------------------------------------------------

export async function saveMemberNotes(userId: string, notes: string) {
  await requireStaff();
  await prisma.user.update({ where: { id: userId }, data: { notes } });
  revalidatePath(`/admin/members/${userId}`);
  return { ok: true };
}

// Manually add a member (e.g. to bring in someone who paid outside the app).
export async function createMember(_prev: unknown, formData: FormData) {
  await requireStaff();
  const firstName = String(formData.get("firstName") || "").trim();
  const lastName = String(formData.get("lastName") || "").trim();
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const phone = String(formData.get("phone") || "").trim();
  const password = String(formData.get("password") || "");

  if (!firstName || !lastName || !email)
    return { error: "First name, last name and email are required." };
  if (password.length < 6)
    return { error: "Temporary password must be at least 6 characters." };

  const existing = await findExistingAccount({ email, phone });
  if (existing?.by === "email")
    return {
      error: `${existing.user.firstName} ${existing.user.lastName} already has an account with that email.`,
      existingId: existing.user.id,
    };
  if (existing?.by === "phone" && formData.get("allowSharedPhone") !== "on")
    return {
      error: `${existing.user.firstName} ${existing.user.lastName} (${existing.user.email}) already has an account with that phone number. If this is a different person who shares the number, tick "They share a phone number" and add again.`,
      existingId: existing.user.id,
      phoneMatch: true,
    };

  await prisma.user.create({
    data: {
      firstName,
      lastName,
      email,
      phone: phone || null,
      passwordHash: hashPassword(password),
      role: "MEMBER",
    },
  });
  revalidatePath("/admin/members");
  return { ok: true };
}

// Give a member a membership manually. Comps & gifts never expire until
// removed here; use "GIFT" for a sponsored (Sponsor a Sister) membership.
export async function grantMembershipToMember(
  userId: string,
  planId: string,
  source: "COMP" | "GIFT" = "COMP"
) {
  await requireStaff();
  const plan = await prisma.membershipPlan.findUnique({ where: { id: planId } });
  if (!plan) return { ok: false, error: "Plan not found." };
  await grantMembership(userId, plan, { pricePaidCents: 0, source });
  revalidatePath(`/admin/members/${userId}`);
  return { ok: true };
}

// Remove a single membership from a member (staff). Also cancels a linked
// Stripe subscription if there is one.
export async function removeMembership(membershipId: string) {
  await requireStaff();
  const m = await prisma.membership.findUnique({ where: { id: membershipId } });
  if (!m) return { ok: false, error: "Membership not found." };

  if (m.stripeSubscriptionId && stripeEnabled()) {
    try {
      await stripe!.subscriptions.cancel(m.stripeSubscriptionId);
    } catch {
      // already gone / not found — continue
    }
  }
  await prisma.membership.update({
    where: { id: m.id },
    data: { status: "CANCELLED", autoRenew: false },
  });
  revalidatePath(`/admin/members/${m.userId}`);
  return { ok: true };
}

// Staff-set a member's password (helps someone locked out before email reset
// is enabled). The studio shares the new temporary password with the member.
export async function resetMemberPassword(userId: string, newPassword: string) {
  await requireStaff();
  if (newPassword.length < 6)
    return { ok: false, error: "Password must be at least 6 characters." };
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, error: "Member not found." };
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: hashPassword(newPassword) },
  });
  return { ok: true };
}

// Remove a member and all their bookings/memberships.
export async function deleteMember(userId: string) {
  await requireStaff();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, error: "Member not found." };
  if (user.role !== "MEMBER")
    return { ok: false, error: "Only member accounts can be removed here." };

  await prisma.$transaction([
    prisma.booking.deleteMany({ where: { userId } }),
    prisma.saunaBooking.deleteMany({ where: { userId } }),
    prisma.guestBooking.deleteMany({ where: { hostUserId: userId } }),
    prisma.eventRegistration.updateMany({ where: { userId }, data: { userId: null } }),
    prisma.membership.deleteMany({ where: { userId } }),
    prisma.user.delete({ where: { id: userId } }),
  ]);
  revalidatePath("/admin/members");
  return { ok: true };
}

// ---- Events (craft nights, workshops, markets, etc.) --------------------

// Build a Date from separate date + optional time inputs. Returns null when no
// date was provided.
function parseEventStart(date: string, time: string): Date | null {
  if (!date) return null;
  const d = new Date(`${date}T${time || "00:00"}`);
  return isNaN(d.getTime()) ? null : d;
}

// The event image is uploaded from the browser directly to Blob storage, so the
// form just carries the resulting URL (or a pasted one). Empty = no image.
function eventImageUrl(formData: FormData): string | null {
  return String(formData.get("imageUrl") || "").trim() || null;
}

export async function createEvent(_prev: unknown, formData: FormData) {
  await requireStaff();
  const name = String(formData.get("name") || "").trim();
  if (!name) return { error: "Event name is required." };

  const price = Number(formData.get("price")) || 0;
  const sale = parseSaleForm(formData, Math.round(price * 100));
  if ("error" in sale) return { error: sale.error };
  const startsAt = parseEventStart(
    String(formData.get("date") || ""),
    String(formData.get("time") || "")
  );

  const cap = Number(formData.get("capacity"));
  const allowCredits = formData.get("allowCredits") === "on";
  const creditCost = Math.max(1, Number(formData.get("creditCost")) || 1);
  // Which plans may book with their membership (blank = any).
  const creditPlanIds =
    formData
      .getAll("creditPlanIds")
      .map((v) => String(v).trim())
      .filter(Boolean)
      .join(",") || null;
  await prisma.event.create({
    data: {
      name,
      description: String(formData.get("description") || "").trim() || null,
      location: String(formData.get("location") || "").trim() || null,
      priceCents: Math.round(price * 100),
      ...sale,
      allowCredits,
      creditCost,
      creditPlanIds: allowCredits ? creditPlanIds : null,
      capacity: cap > 0 ? Math.floor(cap) : null,
      startsAt,
      imageUrl: eventImageUrl(formData),
      showOnSchedule: formData.get("showOnSchedule") === "on",
    },
  });
  revalidatePath("/admin/events");
  revalidatePath("/events");
  revalidatePath("/schedule");
  revalidatePath("/");
  return { ok: true };
}

export async function updateEvent(_prev: unknown, formData: FormData) {
  await requireStaff();
  const id = String(formData.get("id") || "");
  const name = String(formData.get("name") || "").trim();
  if (!id || !name) return { error: "Event name is required." };

  const price = Number(formData.get("price")) || 0;
  const sale = parseSaleForm(formData, Math.round(price * 100));
  if ("error" in sale) return { error: sale.error };
  const startsAt = parseEventStart(
    String(formData.get("date") || ""),
    String(formData.get("time") || "")
  );

  const cap = Number(formData.get("capacity"));
  const allowCredits = formData.get("allowCredits") === "on";
  const creditCost = Math.max(1, Number(formData.get("creditCost")) || 1);
  // Which plans may book with their membership (blank = any).
  const creditPlanIds =
    formData
      .getAll("creditPlanIds")
      .map((v) => String(v).trim())
      .filter(Boolean)
      .join(",") || null;
  await prisma.event.update({
    where: { id },
    data: {
      name,
      description: String(formData.get("description") || "").trim() || null,
      location: String(formData.get("location") || "").trim() || null,
      priceCents: Math.round(price * 100),
      ...sale,
      allowCredits,
      creditCost,
      creditPlanIds: allowCredits ? creditPlanIds : null,
      capacity: cap > 0 ? Math.floor(cap) : null,
      startsAt,
      imageUrl: eventImageUrl(formData),
      showOnSchedule: formData.get("showOnSchedule") === "on",
      active: formData.get("active") === "on",
    },
  });
  revalidatePath("/admin/events");
  revalidatePath("/events");
  return { ok: true };
}

export async function deleteEvent(eventId: string) {
  await requireStaff();
  await prisma.event.delete({ where: { id: eventId } });
  revalidatePath("/admin/events");
  revalidatePath("/events");
  return { ok: true };
}

// ---- Staff: manually add a member to a class ----------------------------

// Book a member into a class from the CRM. Uses their credits like a normal
// booking (skips the 2-hour cutoff since staff are managing it). Pass comp=true
// to add them without requiring or using credits.
// mode: "NORMAL" (their plan, normal rules) | "GIFT" (no credit used) |
// "OVERRIDE" (use their membership/pack even if it doesn't cover this class).
export async function staffAddToClass(
  sessionId: string,
  userId: string,
  mode: boolean | "NORMAL" | "GIFT" | "OVERRIDE",
  note?: string
) {
  await requireStaff();
  const m = mode === true ? "GIFT" : mode === false ? "NORMAL" : mode;
  if (m !== "NORMAL" && !note?.trim())
    return { ok: false as const, error: "Please add a short reason for this exception." };
  const result = await bookClass(userId, sessionId, {
    staff: true,
    comp: m === "GIFT",
    override: m === "OVERRIDE",
    note,
  });

  if (result.ok) {
    const [user, session] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, firstName: true, email: true, phone: true },
      }),
      prisma.classSession.findUnique({
        where: { id: sessionId },
        include: { classType: true, instructor: true },
      }),
    ]);
    // Let the member know (if the booking-confirmation automation is on).
    if (user && session && result.status === "BOOKED") {
      await fireAutomation(
        "booking_confirmation",
        user,
        {
          className: session.classType.name,
          date: dayLabel(session.startsAt),
          time: timeLabel(session.startsAt),
          instructor: session.instructor.name,
        },
        { classTypeId: session.classTypeId }
      );
    }
    revalidatePath(`/admin/schedule/${sessionId}`);
    revalidatePath("/admin");
  }
  return result;
}

// ---- Reconcile membership renewal dates with Stripe ---------------------

// Pull each Stripe-linked membership's true next-billing date from Stripe and
// overwrite the CRM, so renewal dates always match Stripe regardless of any
// missed or out-of-order webhooks.
export async function syncSubscriptionsFromStripe() {
  await requireStaff();
  if (!stripeEnabled() || !stripe)
    return { ok: false as const, error: "Stripe isn't configured." };

  const memberships = await prisma.membership.findMany({
    where: { stripeSubscriptionId: { not: null } },
  });

  let checked = 0;
  let updated = 0;
  let errors = 0;

  for (const m of memberships) {
    checked++;
    try {
      const sub = await stripe.subscriptions.retrieve(m.stripeSubscriptionId!);
      const active = sub.status === "active" || sub.status === "trialing";
      if (active) {
        const end =
          (sub as any).current_period_end ??
          (sub as any).items?.data?.[0]?.current_period_end;
        const rate = await stripeMonthlyRate(m.stripeSubscriptionId!);
        await prisma.membership.update({
          where: { id: m.id },
          data: {
            status: "ACTIVE",
            autoRenew: !sub.cancel_at_period_end,
            // While paused, billing periods are skipped — don't extend access.
            ...(end && !sub.pause_collection ? { expiresAt: new Date(end * 1000) } : {}),
            ...(rate != null ? { customPriceCents: rate } : {}),
          },
        });
      } else {
        // Canceled/unpaid in Stripe — stop auto-renew but keep their remaining
        // access (don't move the date backward).
        await prisma.membership.update({
          where: { id: m.id },
          data: { autoRenew: false },
        });
      }
      updated++;
    } catch {
      errors++;
    }
  }

  revalidatePath("/admin/members");
  revalidatePath("/admin");
  return { ok: true as const, checked, updated, errors };
}

// ---- Profit & Loss: manual ledger entries -------------------------------

export async function addLedgerEntry(_prev: unknown, formData: FormData) {
  await requireStaff();
  const kind = formData.get("kind") === "REVENUE" ? "REVENUE" : "EXPENSE";
  const description = String(formData.get("description") || "").trim();
  const category = String(formData.get("category") || "").trim() || null;
  const amount = Number(formData.get("amount")) || 0;
  const dateStr = String(formData.get("date") || "");

  if (!description) return { error: "Add a short description." };
  if (amount <= 0) return { error: "Enter an amount greater than zero." };

  // Anchor date-only input at noon so it lands in the intended day/month.
  const occurredAt = dateStr ? new Date(`${dateStr}T12:00:00`) : new Date();
  if (isNaN(occurredAt.getTime())) return { error: "Invalid date." };

  await prisma.ledgerEntry.create({
    data: {
      kind,
      description,
      category,
      amountCents: Math.round(amount * 100),
      occurredAt,
    },
  });
  revalidatePath("/admin/pnl");
  return { ok: true };
}

export async function deleteLedgerEntry(id: string) {
  await requireStaff();
  await prisma.ledgerEntry.delete({ where: { id } });
  revalidatePath("/admin/pnl");
  return { ok: true };
}

// ---- Guest passes -------------------------------------------------------

// Manually grant extra guest passes for the current period (reset on renewal).
export async function addGuestPasses(userId: string, count: number) {
  await requireStaff();
  const n = Math.floor(count);
  if (!n || n <= 0) return { ok: false as const, error: "Enter a number." };
  const m = await prisma.membership.findFirst({
    where: { userId, status: "ACTIVE", expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!m)
    return {
      ok: false as const,
      error: "This member has no active membership to add guest passes to.",
    };
  await prisma.membership.update({
    where: { id: m.id },
    data: { guestPassesBonus: { increment: n } },
  });
  revalidatePath(`/admin/members/${userId}`);
  return { ok: true as const };
}

// Staff: remove a guest from a class (refunds the host's pass).
export async function staffCancelGuest(guestBookingId: string) {
  await requireStaff();
  const res = await cancelGuestBooking(guestBookingId);
  if (res.sessionId) revalidatePath(`/admin/schedule/${res.sessionId}`);
  return { ok: res.ok };
}

// ---- Promo popup ----------------------------------------------------------

// Create/update the single site-wide promo popup (an uploaded flyer shown to
// visitors and members until turned off or its end date passes).
export async function savePromo(_prev: unknown, formData: FormData) {
  await requireStaff();
  const imageUrl = String(formData.get("imageUrl") || "").trim();
  if (!imageUrl) return { error: "Upload an image (or paste an image URL) first." };
  const linkUrl = String(formData.get("linkUrl") || "").trim() || null;
  const alt = String(formData.get("alt") || "").trim() || null;
  const active = formData.get("active") === "on";
  const dateStr = String(formData.get("endsAt") || "").trim();
  // Show through the end of the chosen day (studio local, naive wall-clock).
  const endsAt = dateStr ? new Date(`${dateStr}T23:59:59`) : null;
  if (endsAt && isNaN(endsAt.getTime())) return { error: "Invalid end date." };

  const existing = await prisma.promo.findFirst({ orderBy: { createdAt: "desc" } });
  if (existing) {
    await prisma.promo.update({
      where: { id: existing.id },
      data: { imageUrl, alt, linkUrl, active, endsAt },
    });
  } else {
    await prisma.promo.create({ data: { imageUrl, linkUrl, active, endsAt } });
  }
  revalidatePath("/admin/popup");
  return { ok: true };
}

// ---- Sale banner ----------------------------------------------------------

export async function saveSaleBanner(_prev: unknown, formData: FormData) {
  await requireStaff();
  await saveSaleBannerSettings({
    enabled: formData.get("enabled") === "on",
    message: String(formData.get("message") || ""),
  });
  revalidatePath("/admin/plans");
  return { ok: true };
}

// ---- A member's own price ---------------------------------------------------

// Change what one member pays for one of their memberships.
//  - Stripe subscription: updates the subscription so Stripe charges the new
//    monthly price from their next payment (no mid-month charge or credit).
//    Optionally removes any sale discount so they pay exactly this amount.
//  - Monthly membership not billed online: saved for the studio's records.
//  - Pack / single (one-time): corrects the amount paid.
// `price` null = the plan's current price.
export async function setMembershipPrice(input: {
  membershipId: string;
  price: number | null;
  removeDiscount?: boolean;
  notify?: boolean;
}): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  await requireStaff();
  const m = await prisma.membership.findUnique({
    where: { id: input.membershipId },
    include: { plan: true, user: true },
  });
  if (!m) return { ok: false, error: "Membership not found." };

  const cents = input.price == null ? null : Math.round(input.price * 100);
  if (cents != null && (!Number.isFinite(cents) || cents < 0))
    return { ok: false, error: "Enter a price of $0 or more." };

  const monthly = m.plan.kind === "UNLIMITED";
  const subId = m.stripeSubscriptionId;

  // One-time purchase: just correct the record.
  if (!monthly) {
    if (cents == null) return { ok: false, error: "Enter the amount they paid." };
    await prisma.membership.update({ where: { id: m.id }, data: { pricePaidCents: cents } });
    revalidatePath(`/admin/members/${m.userId}`);
    return { ok: true, message: `Amount paid updated to ${money(cents)}.` };
  }

  const newCents = cents ?? m.plan.priceCents;
  if (subId && stripe) {
    if (newCents < 50)
      return {
        ok: false,
        error:
          "Stripe can't bill less than $0.50 a month. To make it free, remove this membership and grant a complimentary one instead.",
      };
    try {
      const sub = await stripe.subscriptions.retrieve(subId);
      if (sub.status === "canceled")
        return { ok: false, error: "This subscription was cancelled in Stripe." };
      const item = sub.items.data[0];
      if (!item) return { ok: false, error: "Couldn't find the subscription's price in Stripe." };
      const product =
        typeof item.price.product === "string" ? item.price.product : item.price.product.id;
      await stripe.subscriptions.update(subId, {
        items: [
          {
            id: item.id,
            price_data: {
              currency: "usd",
              product,
              unit_amount: newCents,
              recurring: { interval: "month" },
            },
          },
        ],
        // Starts with their next payment — no surprise charge or credit today.
        proration_behavior: "none",
        ...(input.removeDiscount ? { discounts: "" as const } : {}),
      });
    } catch (e: any) {
      return { ok: false, error: `Stripe couldn't update the price: ${e?.message ?? "unknown error"}` };
    }
  }

  await prisma.membership.update({
    where: { id: m.id },
    data: { customPriceCents: newCents },
  });

  if (input.notify && m.user.email) {
    await sendEmail(
      m.user.email,
      "Your Dwell Studio membership price",
      `Hi ${m.user.firstName},\n\nJust a note that your ${m.plan.name} membership is now ${money(newCents)} a month` +
        (subId ? `, starting with your next payment on ${shortDateStr(m.expiresAt)}` : "") +
        `.\n\nThank you for being part of Dwell — we're so grateful for you!\n\nDwell Studio`
    ).catch(() => {});
  }

  revalidatePath(`/admin/members/${m.userId}`);
  revalidatePath("/memberships");
  revalidatePath("/account");
  return {
    ok: true,
    message: subId
      ? `Updated in Stripe — ${money(newCents)}/month from their next payment.`
      : `Saved — ${money(newCents)}/month (this membership isn't billed online).`,
  };
}

const shortDateStr = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });


// Merge a duplicate member account into the one being kept.
export async function mergeMemberAccounts(keepId: string, mergeId: string) {
  await requireStaff();
  try {
    const res = await mergeAccounts(keepId, mergeId);
    revalidatePath("/admin/members");
    revalidatePath(`/admin/members/${keepId}`);
    return { ok: true as const, ...res };
  } catch (e: any) {
    return { ok: false as const, error: e?.message ?? "Couldn't merge these accounts." };
  }
}

// What a merge would move (shown before confirming).
export async function previewMemberMerge(mergeId: string) {
  await requireStaff();
  const { mergePreview } = await import("@/lib/accounts");
  const user = await prisma.user.findUnique({
    where: { id: mergeId },
    select: { firstName: true, lastName: true, email: true, phone: true },
  });
  if (!user) return { ok: false as const, error: "Account not found." };
  return { ok: true as const, user, counts: await mergePreview(mergeId) };
}

// ---- Private special prices ----------------------------------------------

function siteOriginForLinks() {
  return process.env.NEXT_PUBLIC_BASE_URL || "https://www.dwellstudiolnk.com";
}

// A private special price for one member on one plan (only they see it).
export async function createMemberOffer(_prev: unknown, formData: FormData) {
  await requireStaff();
  const userId = String(formData.get("userId") || "");
  const planId = String(formData.get("planId") || "");
  const price = Number(formData.get("price"));
  const note = String(formData.get("note") || "").trim().slice(0, 300) || null;
  const expires = String(formData.get("expires") || "").trim();
  if (!userId || !planId) return { error: "Choose a plan." };
  if (!Number.isFinite(price) || price < 0.5)
    return {
      error:
        "Enter a price of at least $0.50. To give it for free, use “Grant a membership” instead.",
    };
  const [user, plan] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId } }),
    prisma.membershipPlan.findUnique({ where: { id: planId } }),
  ]);
  if (!user || !plan) return { error: "Member or plan not found." };
  let expiresAt: Date | null = null;
  if (expires) {
    expiresAt = new Date(`${expires}T23:59:59`);
    if (isNaN(expiresAt.getTime())) return { error: "That expiry date isn't valid." };
  }
  const offer = await prisma.memberOffer.create({
    data: { userId, planId, priceCents: Math.round(price * 100), note, expiresAt },
  });

  const link = `${siteOriginForLinks()}/login?next=${encodeURIComponent(`/memberships?offer=${offer.id}`)}`;
  if (formData.get("notify") === "on" && user.email) {
    await sendEmail(
      user.email,
      "A special price just for you 🤍",
      `Hi ${user.firstName},\n\nWe've set aside a special price for you: ${plan.name} for ${money(offer.priceCents)}${
        plan.kind === "UNLIMITED" ? " a month" : ""
      }.\n\nClaim it here (just log in to your Dwell account):\n${link}` +
        (expiresAt
          ? `\n\nThis offer is available until ${expiresAt.toLocaleDateString("en-US", { month: "long", day: "numeric" })}.`
          : "") +
        `\n\nWe're so glad you're part of Dwell!\nDwell Studio`
    ).catch(() => {});
  }
  revalidatePath(`/admin/members/${userId}`);
  revalidatePath("/memberships");
  return { ok: true, link };
}

export async function cancelMemberOffer(offerId: string) {
  await requireStaff();
  const o = await prisma.memberOffer.findUnique({ where: { id: offerId } });
  if (!o) return { ok: false };
  await prisma.memberOffer.deleteMany({ where: { id: offerId, usedAt: null } });
  revalidatePath(`/admin/members/${o.userId}`);
  revalidatePath("/memberships");
  return { ok: true };
}

// ---- A member's email addresses -------------------------------------------

export async function addMemberEmail(userId: string, emailRaw: string) {
  await requireStaff();
  const email = emailRaw.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false as const, error: "Enter a valid email." };
  const { findUserByAnyEmail } = await import("@/lib/accounts");
  const owner = await findUserByAnyEmail(email);
  if (owner) {
    return {
      ok: false as const,
      error:
        owner.id === userId
          ? "That email is already on this account."
          : `That email belongs to ${owner.firstName} ${owner.lastName}'s account — merge the accounts instead.`,
    };
  }
  await prisma.userEmail.create({ data: { userId, email } });
  revalidatePath(`/admin/members/${userId}`);
  return { ok: true as const };
}

export async function removeMemberEmail(id: string) {
  await requireStaff();
  const e = await prisma.userEmail.findUnique({ where: { id } });
  if (!e) return { ok: false as const, error: "Not found." };
  await prisma.userEmail.delete({ where: { id } });
  revalidatePath(`/admin/members/${e.userId}`);
  return { ok: true as const };
}

// Swap: this other email becomes their main (sign-in) email, and the old main
// email is kept as an other email.
export async function makeMainEmail(id: string) {
  await requireStaff();
  const e = await prisma.userEmail.findUnique({ where: { id }, include: { user: true } });
  if (!e) return { ok: false as const, error: "Not found." };
  await prisma.$transaction(async (tx) => {
    await tx.userEmail.delete({ where: { id } });
    await tx.user.update({ where: { id: e.userId }, data: { email: e.email } });
    await tx.userEmail.create({ data: { userId: e.userId, email: e.user.email.toLowerCase() } });
  });
  revalidatePath(`/admin/members/${e.userId}`);
  revalidatePath("/admin/members");
  return { ok: true as const };
}

// Free class days (e.g. Grand Opening week): every class between two dates
// is free. Saving also gives back any pack credits / bonus classes already
// used on classes in those days.
export async function saveFreeWeekForm(_prev: unknown, formData: FormData) {
  await requireStaff();
  const w = normalizeFreeWeek({
    enabled: formData.get("enabled") === "on",
    from: String(formData.get("from") || ""),
    to: String(formData.get("to") || ""),
    title: String(formData.get("title") || ""),
    freeGuests: formData.get("freeGuests") === "on",
  });
  await saveFreeWeek(w);
  const refunded = await refundFreeWeekCredits(w);
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: w.enabled
      ? `Saved — every class ${freeWeekRange(w)} is free.${refunded > 0 ? ` Gave back ${refunded} credit${refunded === 1 ? "" : "s"} already used on those classes.` : ""}`
      : "Saved — free class days are off.",
  };
}

// Roster: "Reached out" checkbox for a member's booking or a guest.
export async function setReachedOut(kind: "member" | "guest", id: string, on: boolean) {
  await requireStaff();
  const data = { reachedOutAt: on ? new Date() : null };
  if (kind === "guest") await prisma.guestBooking.update({ where: { id }, data });
  else await prisma.booking.update({ where: { id }, data });
  return { ok: true, at: data.reachedOutAt?.toISOString() ?? null };
}
