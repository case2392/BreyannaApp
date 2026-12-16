"use server";

import { isCommPref } from "@/lib/commPrefs";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { randomBytes, createHash } from "crypto";
import { prisma } from "@/lib/db";
import { findExistingAccount, findUserByAnyEmail, maskEmail } from "@/lib/accounts";
import {
  hashPassword,
  verifyPassword,
  setSessionCookie,
  clearSessionCookie,
} from "@/lib/auth";
import { fireAutomation } from "@/lib/automations";
import { sendEmail } from "@/lib/messaging";

export async function login(_prev: unknown, formData: FormData) {
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const password = String(formData.get("password") || "");

  if (!email || !password) return { error: "Enter your email and password." };

  const user = await findUserByAnyEmail(email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return { error: "Incorrect email or password." };
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date(), lastSeenAt: new Date() },
  });

  setSessionCookie(user.id);
  // Return to where they came from (e.g. an event page) when it's a safe
  // in-app path; otherwise go to the default home for their role.
  const next = String(formData.get("next") || "");
  if (next.startsWith("/") && !next.startsWith("//")) redirect(next);
  redirect(user.role === "MEMBER" ? "/schedule" : "/admin");
}

export async function register(_prev: unknown, formData: FormData) {
  const firstName = String(formData.get("firstName") || "").trim();
  const lastName = String(formData.get("lastName") || "").trim();
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const phone = String(formData.get("phone") || "").trim();
  const password = String(formData.get("password") || "");

  if (!firstName || !lastName || !email || !phone || !password) {
    return { error: "Please fill in all required fields." };
  }
  if (password.length < 6) {
    return { error: "Password must be at least 6 characters." };
  }
  const commPref = String(formData.get("commPref") || "");
  if (!isCommPref(commPref)) {
    return { error: "Please choose how you'd like to hear from us — email, text or both." };
  }

  // Already have an account (same email or same phone number)? Point them to
  // it instead of creating a duplicate.
  const existing = await findExistingAccount({ email, phone });
  if (existing) {
    return {
      error:
        existing.by === "email"
          ? "You already have an account with this email."
          : `This phone number is already on an account (${maskEmail(existing.user.email)}).`,
      existingAccount: {
        by: existing.by,
        maskedEmail: maskEmail(existing.user.email),
        // Only reveal the full address when they typed it themselves.
        email: existing.by === "email" ? existing.user.email : null,
      },
    };
  }

  const user = await prisma.user.create({
    data: {
      firstName,
      lastName,
      email,
      phone,
      passwordHash: hashPassword(password),
      role: "MEMBER",
      lastLoginAt: new Date(),
      lastSeenAt: new Date(),
      commPref,
      commPrefAt: new Date(),
      commPrefSource: "SIGNUP",
      smsConsentAt: commPref === "EMAIL" ? null : new Date(),
    },
  });

  await fireAutomation("welcome", user, {});

  setSessionCookie(user.id);
  const next = String(formData.get("next") || "");
  if (next.startsWith("/") && !next.startsWith("//")) redirect(next);
  redirect("/schedule");
}

export async function logout() {
  clearSessionCookie();
  redirect("/login");
}

// ---- Password reset --------------------------------------------------------

function resetLink(token: string): string {
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  const origin = process.env.NEXT_PUBLIC_BASE_URL || `${proto}://${host}`;
  return `${origin}/reset-password?token=${token}`;
}

export async function requestPasswordReset(_prev: unknown, formData: FormData) {
  const email = String(formData.get("email") || "").trim().toLowerCase();
  if (!email) return { error: "Please enter your email." };

  // Any email on their account works; the link goes to the address typed.
  const user = await findUserByAnyEmail(email);
  if (user) {
    const token = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash, expiresAt },
    });
    const r = await sendEmail(
      email,
      "Reset your Dwell Studio password",
      `Hi ${user.firstName},\n\nReset your password using the link below (it expires in 1 hour):\n\n${resetLink(token)}\n\nIf you didn't request this, you can ignore this email.`
    );
    // Record the attempt so a failed/simulated reset email is visible later.
    await prisma.messageLog.create({
      data: {
        userId: user.id,
        channel: "EMAIL",
        to: email,
        kind: "password_reset",
        status: r.simulated ? "SIMULATED" : r.ok ? "SENT" : "FAILED",
        error: r.error,
      },
    });
  }

  // Always return the same response so we never reveal whether an email exists.
  return { ok: true };
}

export async function resetPassword(_prev: unknown, formData: FormData) {
  const token = String(formData.get("token") || "");
  const password = String(formData.get("password") || "");
  if (password.length < 6)
    return { error: "Password must be at least 6 characters." };

  const tokenHash = createHash("sha256").update(token).digest("hex");
  const rec = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  if (!rec || rec.usedAt || rec.expiresAt < new Date()) {
    return { error: "This reset link is invalid or has expired — please request a new one." };
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: rec.userId },
      data: { passwordHash: hashPassword(password) },
    }),
    prisma.passwordResetToken.update({
      where: { id: rec.id },
      data: { usedAt: new Date() },
    }),
  ]);
  return { ok: true };
}
