"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { stripe, stripeEnabled } from "@/lib/stripe";
import {
  activateIntro,
  changeIntroPlan,
  continuePlansQuery,
  getIntroSettings,
  introDateLabel,
  introEligible,
  introLastDay,
  introWindow,
  saveIntroSettings,
  setIntroContinuing,
} from "@/lib/intro";
import { money } from "@/lib/format";

async function requireStaff() {
  const user = await getCurrentUser();
  if (!user || !isStaff(user.role)) throw new Error("Not authorized");
  return user;
}

function siteOrigin() {
  return (process.env.NEXT_PUBLIC_BASE_URL || "https://www.dwellstudiolnk.com").replace(/\/$/, "");
}

function refresh() {
  revalidatePath("/memberships");
  revalidatePath("/admin/intro-offers");
  revalidatePath("/admin");
}

// Pay $40 and start the 2-week intro. The chosen membership begins (and is
// charged to the same card) when the intro ends.
export async function startIntroCheckout(
  giftId: string,
  continuePlanId: string,
  agreed: boolean
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please sign in." };
  if (!agreed) return { ok: false, error: "Please check the box to confirm how your membership continues." };

  const g = await prisma.giftCode.findUnique({ where: { id: giftId } });
  if (
    !g ||
    g.giftType !== "INTRO" ||
    !g.redeemedAt ||
    (g.memberId && g.memberId !== user.id) ||
    Date.now() - g.redeemedAt.getTime() > 60 * 24 * 3600e3
  )
    return { ok: false, error: "This intro offer isn't available on your account — please contact the studio." };
  if (await prisma.introOffer.count({ where: { giftCodeId: g.id } }))
    return { ok: false, error: "This card's intro offer has already been used." };
  const eligible = await introEligible(user.id);
  if (!eligible.ok) return { ok: false, error: eligible.reason };

  const s = await getIntroSettings();
  const introPlan = s.introPlanId ? await prisma.membershipPlan.findUnique({ where: { id: s.introPlanId } }) : null;
  const plan = (await continuePlansQuery()).find((p) => p.id === continuePlanId);
  if (!introPlan) return { ok: false, error: "The intro offer isn't set up yet — please contact the studio." };
  if (!plan) return { ok: false, error: "Please choose a membership to continue with." };
  if (!g.memberId) await prisma.giftCode.update({ where: { id: g.id }, data: { memberId: user.id } });

  // Fixed dates during Grand Opening (Dec 21 – Jan 3), otherwise from today.
  const win = introWindow(s);
  const endsAt = win.endsAt;

  // No Stripe (demo/testing): start it right away.
  if (!stripeEnabled()) {
    await activateIntro({
      userId: user.id,
      continuePlanId: plan.id,
      giftCodeId: g.id,
      pricePaidCents: s.priceCents,
      startsAt: win.startsAt,
      endsAt,
    });
    refresh();
    return { ok: true, url: "/memberships?status=intro" };
  }

  // Stripe customer (reuse theirs).
  let customerId = user.stripeCustomerId;
  if (!customerId) {
    const c = await stripe!.customers.create({
      email: user.email,
      name: `${user.firstName} ${user.lastName}`,
      phone: user.phone ?? undefined,
      metadata: { userId: user.id },
    });
    customerId = c.id;
    await prisma.user.update({ where: { id: user.id }, data: { stripeCustomerId: customerId } });
  }
  const meta = {
    kind: "intro",
    userId: user.id,
    planId: plan.id,
    giftCodeId: g.id,
    introStart: win.startsAt.toISOString(),
  };
  const first = introDateLabel(win.startsAt);
  const last = introLastDay(endsAt);
  const begins = introDateLabel(endsAt);
  try {
    const session = await stripe!.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: plan.priceCents,
            recurring: { interval: "month" },
            product_data: { name: plan.name, description: plan.description ?? undefined },
          },
        },
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: s.priceCents,
            product_data: { name: `2-week intro — ${introPlan.name} (${first} – ${last})` },
          },
        },
      ],
      subscription_data: {
        trial_end: Math.floor(endsAt.getTime() / 1000),
        metadata: meta,
      },
      metadata: meta,
      custom_text: {
        submit: {
          message: `Today: ${money(s.priceCents)} for ${introPlan.name}, ${first} – ${last}. On ${begins}, your ${plan.name} membership begins at ${money(plan.priceCents)}/month on this card. Change or cancel anytime before then from your Dwell account.`,
        },
      },
      success_url: `${siteOrigin()}/memberships?status=intro&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteOrigin()}/memberships?status=cancel`,
    });
    return { ok: true, url: session.url! };
  } catch (e: any) {
    return { ok: false, error: "We couldn't open the payment page just now — please try again." };
  }
}

async function myActiveIntro() {
  const user = await getCurrentUser();
  if (!user) return null;
  return prisma.introOffer.findFirst({ where: { userId: user.id, status: "ACTIVE" }, orderBy: { createdAt: "desc" } });
}

export async function myIntroChangePlan(planId: string) {
  const intro = await myActiveIntro();
  if (!intro) return { ok: false as const, error: "Your intro isn't active anymore." };
  const res = await changeIntroPlan(intro.id, planId);
  if (res.ok) refresh();
  return res;
}

export async function myIntroSetContinuing(continuing: boolean) {
  const intro = await myActiveIntro();
  if (!intro) return { ok: false as const, error: "Your intro isn't active anymore." };
  const res = await setIntroContinuing(intro.id, continuing);
  if (res.ok) refresh();
  return res;
}

// ---- Staff ------------------------------------------------------------------

export async function staffIntroChangePlan(introId: string, planId: string) {
  await requireStaff();
  const res = await changeIntroPlan(introId, planId);
  if (res.ok) refresh();
  return res;
}

export async function staffIntroSetContinuing(introId: string, continuing: boolean) {
  await requireStaff();
  const res = await setIntroContinuing(introId, continuing);
  if (res.ok) refresh();
  return res;
}

export async function setIntroReachedOut(introId: string, on: boolean) {
  await requireStaff();
  const at = on ? new Date() : null;
  await prisma.introOffer.update({ where: { id: introId }, data: { reachedOutAt: at } });
  refresh();
  return { ok: true, at: at?.toISOString() ?? null };
}

export async function saveIntroSettingsForm(_prev: unknown, formData: FormData) {
  await requireStaff();
  const price = Math.round(Number(formData.get("price")) * 100);
  const days = Math.round(Number(formData.get("days")));
  const introPlanId = String(formData.get("introPlanId") || "");
  const reminderDays = Math.round(Number(formData.get("reminderDays")));
  if (!(price >= 100)) return { error: "Enter the intro price." };
  if (!(days >= 3 && days <= 60)) return { error: "Intro length must be 3–60 days." };
  if (!introPlanId) return { error: "Choose the plan the intro gives them." };
  const useFixed = formData.get("useFixed") === "on";
  const day = (k: string) => {
    const v = String(formData.get(k) || "");
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  };
  const fixedStart = useFixed ? day("fixedStart") : null;
  const fixedEnd = useFixed ? day("fixedEnd") : null;
  const fixedUntil = useFixed ? day("fixedUntil") : null;
  if (useFixed && (!fixedStart || !fixedEnd || !fixedUntil))
    return { error: "Fill in all three fixed dates (or turn fixed dates off)." };
  if (useFixed && fixedEnd! < fixedStart!) return { error: "The last intro day must be after the start." };
  await saveIntroSettings({
    priceCents: price,
    days,
    introPlanId,
    reminderDays: reminderDays >= 1 && reminderDays <= 7 ? reminderDays : 3,
    fixedStart,
    fixedEnd,
    fixedUntil,
  });
  refresh();
  revalidatePath("/welcome/[token]", "page");
  return { ok: true };
}
