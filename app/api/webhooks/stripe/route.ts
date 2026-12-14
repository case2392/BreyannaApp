import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { prisma } from "@/lib/db";
import { stripe, STRIPE_WEBHOOK_SECRET } from "@/lib/stripe";
import { markOfferUsed } from "@/lib/offers";
import { markGiftDiscountUsed } from "@/lib/qrDiscount";
import { grantMembership } from "@/lib/membership";
import { activateIntroFromCheckout, convertIntro, introPaymentFailed, introSubscriptionEnded } from "@/lib/intro";
import { fulfillEventOrder } from "@/app/actions/events";
import { fulfillClassGift } from "@/app/actions/gift";
import { notifyStudio } from "@/lib/notify";
import { sendEmail } from "@/lib/messaging";
import { money } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Give the handler headroom so a cold start + DB never times out (which Stripe
// reports as an "other" webhook error).
export const maxDuration = 30;

// The next billing date for a subscription (falls back to one month out).
async function subscriptionPeriodEnd(subId: string): Promise<Date> {
  const fallback = new Date();
  fallback.setMonth(fallback.getMonth() + 1);
  try {
    const sub = await stripe!.subscriptions.retrieve(subId);
    const end =
      (sub as any).current_period_end ??
      (sub as any).items?.data?.[0]?.current_period_end;
    if (end) return new Date(end * 1000);
  } catch {
    /* fall through to +1 month */
  }
  return fallback;
}

// The subscription id lives in different places across Stripe API versions —
// check them all so we never miss a renewal or a failed payment.
function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const inv = invoice as any;
  return (
    (typeof invoice.subscription === "string"
      ? invoice.subscription
      : invoice.subscription?.id) ??
    inv.parent?.subscription_details?.subscription ??
    inv.subscription_details?.subscription ??
    inv.lines?.data?.[0]?.subscription ??
    inv.lines?.data?.[0]?.parent?.subscription_item_details?.subscription ??
    null
  );
}

// Who a Sponsor a Sister donation is for, from the checkout/subscription metadata.
function donationGiftFields(meta: Record<string, string> | null | undefined) {
  const giftFor =
    meta?.giftFor === "RECIPIENT" || meta?.giftFor === "ANONYMOUS"
      ? meta.giftFor
      : null;
  return {
    giftFor,
    recipientFirstName: giftFor === "RECIPIENT" ? meta?.recipientFirstName ?? null : null,
    recipientLastName: giftFor === "RECIPIENT" ? meta?.recipientLastName ?? null : null,
    recipientPhone: giftFor === "RECIPIENT" ? meta?.recipientPhone ?? null : null,
  };
}

// The site URL for links in member emails.
function siteUrl(): string {
  return process.env.NEXT_PUBLIC_BASE_URL || "https://www.dwellstudiolnk.com";
}

export async function POST(request: Request) {
  if (!stripe || !STRIPE_WEBHOOK_SECRET) {
    // Payments not configured — nothing to do.
    return NextResponse.json({ received: true, ignored: true });
  }

  const sig = request.headers.get("stripe-signature");
  const raw = await request.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, sig!, STRIPE_WEBHOOK_SECRET);
  } catch (err: any) {
    return NextResponse.json(
      { error: `Webhook signature verification failed: ${err?.message}` },
      { status: 400 }
    );
  }

  try {
    switch (event.type) {
      // New purchase (one-time pack/drop-in, or first subscription payment).
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;

        // Sponsor a Sister donation — record it, don't grant a membership.
        if (session.metadata?.kind === "donation") {
          const gift = donationGiftFields(session.metadata);
          const existingDonation = await prisma.donation.findUnique({
            where: { stripeRef: session.id },
          });
          await prisma.donation.upsert({
            where: { stripeRef: session.id },
            create: {
              stripeRef: session.id,
              name: session.customer_details?.name ?? null,
              email: session.customer_details?.email ?? null,
              amountCents: session.amount_total ?? 0,
              recurring: session.mode === "subscription",
              ...gift,
            },
            update: {},
          });
          // Let the studio know — especially who to set up when a recipient
          // was named. Only on the first delivery of this checkout.
          if (!existingDonation) {
            const donor =
              session.customer_details?.name ||
              session.customer_details?.email ||
              "Someone";
            const amount = money(session.amount_total ?? 0);
            const freq = session.mode === "subscription" ? " monthly" : "";
            await notifyStudio(
              gift.giftFor === "RECIPIENT"
                ? `Sponsor a Sister gift for ${gift.recipientFirstName} ${gift.recipientLastName}`
                : "New Sponsor a Sister gift",
              gift.giftFor === "RECIPIENT"
                ? `${donor} gave ${amount}${freq} to sponsor ${gift.recipientFirstName} ${gift.recipientLastName} (phone: ${gift.recipientPhone}). Reach out to her and set up her membership.`
                : `${donor} gave ${amount}${freq} as an anonymous sponsorship gift for the studio to assign.`
            );
          }
          break;
        }

        // Multi-ticket / gift event purchase.
        if (session.metadata?.kind === "event_order") {
          const orderId = session.metadata?.orderId;
          if (orderId) await fulfillEventOrder(orderId);
          break;
        }

        // 2-week intro offer: start the intro (the membership starts later).
        if (session.metadata?.kind === "intro") {
          await activateIntroFromCheckout(session as any);
          break;
        }

        // Gifted single-class spot.
        if (session.metadata?.kind === "class_gift") {
          await fulfillClassGift(
            session.metadata as Record<string, string>,
            session.amount_total ?? 0,
            session.id
          );
          break;
        }

        // Event registration payment (single legacy ticket).
        if (session.metadata?.kind === "event") {
          const eventId = session.metadata?.eventId;
          if (eventId) {
            const existing = await prisma.eventRegistration.findUnique({
              where: { stripeRef: session.id },
            });
            if (!existing) {
              const evt = await prisma.event.findUnique({
                where: { id: eventId },
              });
              const uId = session.metadata?.userId ?? null;
              const u = uId
                ? await prisma.user.findUnique({ where: { id: uId } })
                : null;
              if (evt) {
                const name =
                  session.customer_details?.name ??
                  (u ? `${u.firstName} ${u.lastName}` : "Guest");
                const email = session.customer_details?.email ?? u?.email ?? "";
                const amountCents = session.amount_total ?? evt.priceCents;
                await prisma.eventRegistration.create({
                  data: {
                    eventId,
                    userId: uId,
                    name,
                    email,
                    status: "PAID",
                    source: "Paid online",
                    amountCents,
                    stripeRef: session.id,
                  },
                });
                // Let the studio know someone registered (paid).
                await notifyStudio(
                  `Event registration: ${evt.name}`,
                  `${name} (${email}) registered for ${evt.name} — paid ${money(amountCents)}.`
                );
              }
            }
          }
          break;
        }

        const userId = session.metadata?.userId;
        const planId = session.metadata?.planId;
        if (userId && planId) {
          const plan = await prisma.membershipPlan.findUnique({ where: { id: planId } });
          if (plan) {
            const subId =
              typeof session.subscription === "string" ? session.subscription : undefined;
            let periodEnd: Date | undefined;
            if (subId) {
              try {
                const sub = await stripe.subscriptions.retrieve(subId);
                if (sub.current_period_end)
                  periodEnd = new Date(sub.current_period_end * 1000);
              } catch {}
            }
            const granted = await grantMembership(userId, plan, {
              stripeSubscriptionId: subId,
              pricePaidCents: session.amount_total ?? plan.priceCents,
              periodEnd,
              checkoutSessionId: session.id,
            });
            await markOfferUsed(session.metadata?.offerId, granted?.id);
            await markGiftDiscountUsed(session.metadata?.giftCodeId);
          }
        }
        break;
      }

      // Recurring renewal — extend the membership (or record a recurring donation).
      case "invoice.paid": {
        const invoice = event.data.object as Stripe.Invoice;
        if (invoice.billing_reason !== "subscription_cycle") break;

        // Recurring "Sponsor a Sister" donation renewal.
        if ((invoice as any).subscription_details?.metadata?.kind === "donation") {
          await prisma.donation.upsert({
            where: { stripeRef: invoice.id },
            create: {
              stripeRef: invoice.id,
              email: invoice.customer_email ?? null,
              amountCents: invoice.amount_paid ?? 0,
              recurring: true,
              ...donationGiftFields((invoice as any).subscription_details?.metadata),
            },
            update: {},
          });
          break;
        }

        // The subscription id lives in different places across Stripe API
        // versions — check them all so renewals never silently skip.
        const inv = invoice as any;
        const subId: string | null =
          (typeof invoice.subscription === "string"
            ? invoice.subscription
            : invoice.subscription?.id) ??
          inv.parent?.subscription_details?.subscription ??
          inv.subscription_details?.subscription ??
          inv.lines?.data?.[0]?.subscription ??
          inv.lines?.data?.[0]?.parent?.subscription_item_details?.subscription ??
          null;

        // The first charge after a 2-week intro: start their membership.
        if (subId) {
          const periodEndTs = inv.lines?.data?.[0]?.period?.end;
          if (
            await convertIntro(
              subId,
              periodEndTs ? new Date(periodEndTs * 1000) : undefined,
              invoice.amount_paid ?? null
            )
          )
            break;
        }

        if (subId) {
          // 1) Direct match: a membership already linked to this subscription.
          let membership = await prisma.membership.findUnique({
            where: { stripeSubscriptionId: subId },
            include: { plan: true },
          });

          // 2) Adopt: no linked membership yet (e.g. the member subscribed in
          // Stripe before the site went live). Find them by Stripe customer id
          // or email, then link this subscription to their active membership so
          // future renewals map directly.
          if (!membership) {
            const customerId =
              typeof invoice.customer === "string"
                ? invoice.customer
                : invoice.customer?.id;
            let user = customerId
              ? await prisma.user.findFirst({
                  where: { stripeCustomerId: customerId },
                })
              : null;
            if (!user && invoice.customer_email) {
              user = await prisma.user.findUnique({
                where: { email: invoice.customer_email.toLowerCase() },
              });
            }
            if (user) {
              const candidate = await prisma.membership.findFirst({
                where: {
                  userId: user.id,
                  status: "ACTIVE",
                  stripeSubscriptionId: null,
                  plan: { kind: "UNLIMITED" },
                },
                include: { plan: true },
                orderBy: { createdAt: "desc" },
              });
              if (candidate) {
                await prisma.membership.update({
                  where: { id: candidate.id },
                  data: { stripeSubscriptionId: subId },
                });
                membership = candidate;
              }
              // Backfill the customer id so future events match directly.
              if (customerId && !user.stripeCustomerId) {
                await prisma.user.update({
                  where: { id: user.id },
                  data: { stripeCustomerId: customerId },
                });
              }
            }
          }

          if (membership) {
            // The next billing date is on the invoice itself (the billed
            // period's end) — no need for a slow extra API call.
            const periodEnd = inv.lines?.data?.[0]?.period?.end;
            const expiresAt = periodEnd
              ? new Date(periodEnd * 1000)
              : await subscriptionPeriodEnd(subId);
            // Monthly membership guest passes reset each renewal (they don't
            // roll over). Pack-based passes (e.g. Dwell Together) are
            // credit-like — they stay until used — so they're never reset.
            const resetGuestPasses = membership.plan.kind === "UNLIMITED";
            await prisma.membership.update({
              where: { id: membership.id },
              data: {
                status: "ACTIVE",
                expiresAt,
                autoRenew: true,
                ...(resetGuestPasses
                  ? { guestPassesUsed: 0, guestPassesBonus: 0 }
                  : {}),
              },
            });
          }
        }
        break;
      }

      // A recurring payment was declined / failed. Pause the membership so it
      // can't book, and let the member (and studio) know.
      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const subId = invoiceSubscriptionId(invoice);
        if (!subId) break;
        if (await introPaymentFailed(subId)) break;
        const membership = await prisma.membership.findUnique({
          where: { stripeSubscriptionId: subId },
          include: { plan: true, user: true },
        });
        if (membership && membership.status !== "PAST_DUE") {
          await prisma.membership.update({
            where: { id: membership.id },
            data: { status: "PAST_DUE" },
          });
          const who = `${membership.user.firstName} ${membership.user.lastName}`;
          await notifyStudio(
            `Payment failed: ${who}`,
            `${who} (${membership.user.email})'s payment for "${membership.plan.name}" was declined. ` +
              `Their membership is paused (can't book) until it's resolved.`
          );
          await sendEmail(
            membership.user.email,
            "Action needed: your Dwell Studio payment didn't go through",
            `Hi ${membership.user.firstName},\n\n` +
              `We tried to process the payment for your "${membership.plan.name}" membership, but it didn't go through. ` +
              `For now your membership is paused, so you won't be able to book classes until it's back in good standing.\n\n` +
              `Please update your payment method here:\n${siteUrl()}/memberships\n\n` +
              `Once the payment clears, your access turns back on automatically. If you think this is a mistake or need a hand, just reply to this email.\n\n` +
              `— Dwell Studio`
          );
        }
        break;
      }

      // Any subscription change — cancel-at-period-end, reactivation, plan
      // change, past-due, etc. Keep the CRM's status and date in step with Stripe.
      case "customer.subscription.updated": {
        const sub = event.data.object as Stripe.Subscription;
        const membership = await prisma.membership.findUnique({
          where: { stripeSubscriptionId: sub.id },
        });
        if (membership) {
          const active = sub.status === "active" || sub.status === "trialing";
          const pastDue = sub.status === "past_due" || sub.status === "unpaid";
          const paused = Boolean(sub.pause_collection);
          const end =
            (sub as any).current_period_end ??
            (sub as any).items?.data?.[0]?.current_period_end;
          // Cancelled from Stripe's billing page (not through our site)?
          const cancelledInStripe = sub.cancel_at_period_end && !membership.cancelRequestedAt;
          const details = (sub as any).cancellation_details as
            | { feedback?: string | null; comment?: string | null }
            | undefined;
          const stripeReason =
            [details?.feedback?.replace(/_/g, " "), details?.comment].filter(Boolean).join(" — ") ||
            "Cancelled from the billing page (no reason given)";
          await prisma.membership.update({
            where: { id: membership.id },
            data: {
              autoRenew: active && !sub.cancel_at_period_end,
              // active recovers the membership; past_due/unpaid pauses it.
              ...(active ? { status: "ACTIVE" } : {}),
              ...(pastDue ? { status: "PAST_DUE" } : {}),
              // While paused, billing periods are skipped — don't extend access.
              ...(active && end && !paused ? { expiresAt: new Date(end * 1000) } : {}),
              ...(cancelledInStripe
                ? { cancelRequestedAt: new Date(), cancelReason: stripeReason }
                : {}),
            },
          });
          if (cancelledInStripe) {
            const u = await prisma.user.findUnique({ where: { id: membership.userId } });
            await notifyStudio(
              `Cancellation: ${u ? `${u.firstName} ${u.lastName}` : "A member"}`,
              `${u ? `${u.firstName} ${u.lastName} (${u.email})` : "A member"} cancelled their membership from the Stripe billing page.` +
                `\n\nReason: ${stripeReason}`
            );
          }
        }
        break;
      }

      // Subscription fully cancelled — stop auto-renew (membership runs out its term).
      case "customer.subscription.deleted": {
        const sub = event.data.object as Stripe.Subscription;
        await introSubscriptionEnded(sub.id);
        const m = await prisma.membership.findUnique({
          where: { stripeSubscriptionId: sub.id },
          include: { user: true, plan: true },
        });
        await prisma.membership.updateMany({
          where: { stripeSubscriptionId: sub.id },
          data: { autoRenew: false },
        });
        // Ended without the member cancelling on our site (e.g. cancelled in
        // Stripe, or payments failed for good) — let the studio know.
        if (m && !m.cancelRequestedAt) {
          const details = (sub as any).cancellation_details as
            | { reason?: string | null; feedback?: string | null; comment?: string | null }
            | undefined;
          const why =
            [details?.feedback?.replace(/_/g, " "), details?.comment, details?.reason?.replace(/_/g, " ")]
              .filter(Boolean)
              .join(" — ") || "No reason given";
          await prisma.membership.update({
            where: { id: m.id },
            data: { cancelRequestedAt: new Date(), cancelReason: why },
          });
          await notifyStudio(
            `Membership ended: ${m.user.firstName} ${m.user.lastName} — ${m.plan.name}`,
            `${m.user.firstName} ${m.user.lastName} (${m.user.email})'s ${m.plan.name} subscription ended in Stripe.\n\nReason: ${why}`
          );
        }
        break;
      }
    }
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Handler error" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
