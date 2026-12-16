"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { isCommPref } from "@/lib/commPrefs";

const digits = (p: string) => p.replace(/\D/g, "");

// A member sets how they'd like to hear from us (pop-up or Account page).
export async function setMyCommPref(input: { pref: string; phone?: string; source: "PROMPT" | "ACCOUNT" }) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Please sign in." };
  if (!isCommPref(input.pref)) return { ok: false as const, error: "Please choose email, text or both." };
  const texts = input.pref !== "EMAIL";
  const phone = (input.phone ?? "").trim() || user.phone || "";
  if (texts && digits(phone).length < 10)
    return { ok: false as const, error: "Please add your mobile number so we can text you." };
  await prisma.user.update({
    where: { id: user.id },
    data: {
      commPref: input.pref,
      commPrefAt: new Date(),
      commPrefSource: input.source,
      // Choosing texts (again) = their consent; it also undoes an earlier STOP.
      ...(texts ? { smsConsentAt: new Date(), smsOptOutAt: null } : {}),
      ...(input.phone && input.phone.trim() ? { phone: input.phone.trim() } : {}),
    },
  });
  revalidatePath("/", "layout");
  return { ok: true as const };
}

// Staff: record a member's preference (only when they've told you).
export async function staffSetCommPref(userId: string, pref: string) {
  const staff = await getCurrentUser();
  if (!staff || !isStaff(staff.role)) throw new Error("Not authorized");
  if (!isCommPref(pref)) return { ok: false as const, error: "Choose email, text or both." };
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u) return { ok: false as const, error: "Member not found." };
  if (pref !== "EMAIL" && digits(u.phone ?? "").length < 10)
    return { ok: false as const, error: "Add their mobile number first." };
  await prisma.user.update({
    where: { id: userId },
    data: {
      commPref: pref,
      commPrefAt: new Date(),
      commPrefSource: "STAFF",
      ...(pref !== "EMAIL" ? { smsConsentAt: new Date(), smsOptOutAt: null } : {}),
    },
  });
  revalidatePath(`/admin/members/${userId}`);
  revalidatePath("/admin/members");
  return { ok: true as const };
}
