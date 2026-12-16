import Link from "next/link";
import { memberWaiver } from "@/lib/liabilityWaiver";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { shortDate, planPerks } from "@/lib/format";
import { availableGuestPasses } from "@/lib/booking";
import { EditProfileForm, ChangePasswordForm } from "@/components/account/AccountForms";
import { CommPrefForm } from "@/components/CommPrefForm";
import { getSaunaSettings, saunaUsage } from "@/lib/sauna";
import { SaunaUsagePanel } from "@/components/SaunaUsage";
import { memberExtrasFor } from "@/lib/offers";
import { MemberExtrasPanel } from "@/components/MemberExtras";

export const dynamic = "force-dynamic";

const kindLabel: Record<string, string> = {
  UNLIMITED: "Unlimited membership",
  PACK: "Class pack",
  DROP_IN: "Drop-in",
};

export default async function AccountPage() {
  const user = (await getCurrentUser())!;
  const now = new Date();

  const liability = await memberWaiver(user.id);
  const waiver = await prisma.saunaWaiver.findFirst({
    where: { userId: user.id },
    orderBy: { signedAt: "desc" },
  });
  const [bookingCount, attended, activeMemberships] = await Promise.all([
    prisma.booking.count({
      where: { userId: user.id, status: { not: "CANCELLED" } },
    }),
    prisma.booking.count({ where: { userId: user.id, status: "ATTENDED" } }),
    prisma.membership.findMany({
      where: { userId: user.id, status: "ACTIVE", expiresAt: { gt: now } },
      include: {
        plan: {
          select: {
            name: true,
            kind: true,
            category: true,
            guestPassesPerMonth: true,
            saunaPerMonth: true,
            bonusClassesPerMonth: true,
          },
        },
      },
      orderBy: { expiresAt: "asc" },
    }),
  ]);
  const guestPasses = availableGuestPasses(activeMemberships);
  const [saunaSettings, sauna, extras] = await Promise.all([
    getSaunaSettings(),
    saunaUsage(user.id),
    memberExtrasFor(user.id),
  ]);
  const showSauna =
    saunaSettings.enabled || sauna.upcoming.length > 0 || sauna.history.length > 0;

  return (
    <div className="max-w-xl">
      <h1 className="mb-6 text-2xl font-bold">My account</h1>

      <div className="card p-6">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-100 text-2xl font-bold text-brand-700">
            {user.firstName[0]}
            {user.lastName[0]}
          </div>
          <div>
            <div className="text-lg font-semibold">
              {user.firstName} {user.lastName}
            </div>
            <div className="text-sm text-ink-500">{user.email}</div>
            {user.phone && (
              <div className="text-sm text-ink-500">{user.phone}</div>
            )}
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-ink-100 pt-6 text-sm">
          <div>
            <dt className="text-ink-500">Member since</dt>
            <dd className="font-medium">{shortDate(user.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-ink-500">Total bookings</dt>
            <dd className="font-medium">{bookingCount}</dd>
          </div>
          <div>
            <dt className="text-ink-500">Classes attended</dt>
            <dd className="font-medium">{attended}</dd>
          </div>
          <div>
            <dt className="text-ink-500">Guest passes</dt>
            <dd className="font-medium">
              🎟️ {guestPasses} available
            </dd>
          </div>
          <div>
            <dt className="text-ink-500">Account type</dt>
            <dd className="font-medium capitalize">{user.role.toLowerCase()}</dd>
          </div>
        </dl>
      </div>

      <div className="card mt-6 p-6">
        <h2 className="mb-4 font-semibold">My plan</h2>
        {activeMemberships.length === 0 ? (
          <div className="rounded-xl border border-dashed border-ink-200 p-4 text-sm text-ink-500">
            You don&apos;t have an active membership or pass.{" "}
            <Link href="/memberships" className="font-semibold text-brand-600 hover:underline">
              Choose a plan
            </Link>{" "}
            to start booking.
          </div>
        ) : (
          <div className="space-y-3">
            {activeMemberships.map((m) => {
              const comp =
                (m.source === "COMP" || m.source === "GIFT") &&
                !m.stripeSubscriptionId;
              const validity =
                m.plan.kind === "UNLIMITED"
                  ? comp
                    ? "Never expires"
                    : `${m.autoRenew ? "Renews" : "Expires"} ${shortDate(m.expiresAt)}`
                  : "Credits don't expire";
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-ink-200 p-4"
                >
                  <div className="min-w-0">
                    <div className="font-semibold">{m.plan.name}</div>
                    <div className="text-xs text-ink-500">
                      {m.plan.category === "SAUNA" ? "Sauna · " : ""}
                      {kindLabel[m.plan.kind] ?? m.plan.kind} · {validity}
                    </div>
                    {planPerks(m.plan).map((perk) => (
                      <div key={perk} className="text-xs font-semibold text-brand-700">
                        ✦ {perk}
                      </div>
                    ))}
                  </div>
                  <div className="shrink-0 text-right">
                    {m.plan.kind === "UNLIMITED" ? (
                      <div className="text-2xl font-bold leading-none text-brand-600">
                        ∞
                        <span className="ml-1 align-middle text-xs font-normal text-ink-500">
                          unlimited
                        </span>
                      </div>
                    ) : (
                      <div>
                        <span className="text-2xl font-bold leading-none text-brand-600">
                          {m.creditsRemaining}
                        </span>{" "}
                        <span className="text-xs text-ink-500">
                          {m.plan.category === "SAUNA" ? "sauna sessions left" : "credits left"}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div className="text-right">
              <Link
                href="/memberships"
                className="text-sm font-medium text-brand-600 hover:underline"
              >
                Manage plans &amp; passes →
              </Link>
            </div>
          </div>
        )}
      </div>

      {(extras.addOns.length > 0 || extras.offers.length > 0) && (
        <div className="mt-6">
          <MemberExtrasPanel extras={extras} title="Member add-ons & special prices" />
        </div>
      )}

      {showSauna && (
        <div className="mt-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">My sauna</h2>
            <Link href="/sauna" className="text-sm font-medium text-brand-600 hover:underline">
              Book the sauna →
            </Link>
          </div>
          <SaunaUsagePanel
            usage={sauna}
            cancelHours={saunaSettings.cancelHours}
            lengths={saunaSettings.lengths}
          />
        </div>
      )}

      <div className="card mt-6 p-6">
        <h2 className="mb-2 font-semibold">Sauna waiver</h2>
        {waiver ? (
          <>
            <p className="text-sm text-ink-700">
              <span className="badge mr-2 bg-green-100 text-green-700">✓ Signed</span>
              {waiver.signedAt.toLocaleDateString("en-US", {
                timeZone: "America/Chicago",
                month: "long",
                day: "numeric",
                year: "numeric",
              })}{" "}
              as {waiver.signedName}
            </p>
            {waiver.healthNotes && (
              <p className="mt-1 text-sm text-ink-600">Health notes you shared: {waiver.healthNotes}</p>
            )}
            <details className="mt-2">
              <summary className="cursor-pointer text-sm font-medium text-brand-600">
                View the waiver you signed
              </summary>
              <div className="mt-2 max-h-80 overflow-y-auto whitespace-pre-line rounded-lg bg-ink-50 p-3 text-xs leading-relaxed text-ink-700">
                {waiver.text}
              </div>
            </details>
            <p className="mt-2 text-xs text-ink-500">
              Health changed? Let us know by email or text so we can keep your file up to date.
            </p>
          </>
        ) : (
          <p className="text-sm text-ink-600">
            <span className="badge mr-2 bg-amber-100 text-amber-800">Not signed yet</span>
            You&apos;ll sign it before your first sauna session.{" "}
            <Link href="/sauna" className="font-medium text-brand-600">
              Go to the sauna →
            </Link>
          </p>
        )}
      </div>

      <div className="card mt-6 p-6">
        <h2 className="mb-2 font-semibold">Class waiver</h2>
        {liability ? (
          <p className="text-sm text-ink-700">
            <span className="badge mr-2 bg-green-100 text-green-700">✓ Signed</span>
            {liability.signedVia === "PAPER" ? "On paper at the studio" : liability.signedAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
            {liability.signedVia !== "PAPER" ? ` · emergency contact: ${liability.emergencyContact}` : ""}{" "}
            <Link href="/sign-waiver" className="ml-1 font-medium text-brand-600">
              Update
            </Link>
          </p>
        ) : (
          <p className="text-sm text-ink-700">
            <span className="badge mr-2 bg-amber-100 text-amber-800">Not signed yet</span>
            Please sign before your next class — it only takes a minute.{" "}
            <Link href="/sign-waiver" className="font-semibold text-brand-600">
              Sign now →
            </Link>
          </p>
        )}
      </div>

      <div id="communication" className="card mt-6 scroll-mt-20 p-6">
        <h2 className="mb-1 font-semibold">How we contact you</h2>
        <p className="mb-4 text-sm text-ink-500">
          Booking confirmations, reminders and studio news.
          {user.smsOptOutAt ? " You replied STOP to our texts — choose Text or Both again to turn texts back on." : ""}
        </p>
        <CommPrefForm
          current={(user.commPref as "EMAIL" | "TEXT" | "BOTH" | null) ?? null}
          phone={user.phone}
          source="ACCOUNT"
        />
      </div>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <div className="card p-6">
          <h2 className="mb-4 font-semibold">Edit profile</h2>
          <EditProfileForm
            firstName={user.firstName}
            lastName={user.lastName}
            email={user.email}
            phone={user.phone ?? ""}
          />
        </div>
        <div className="card p-6">
          <h2 className="mb-4 font-semibold">Change password</h2>
          <ChangePasswordForm />
        </div>
      </div>

      <nav
        aria-label="Legal"
        className="mt-8 flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-ink-500"
      >
        <Link href="/privacy" className="hover:text-brand-600">
          Privacy Policy
        </Link>
        <Link href="/terms" className="hover:text-brand-600">
          Terms of Service
        </Link>
        <Link href="/accessibility" className="hover:text-brand-600">
          Accessibility
        </Link>
      </nav>
    </div>
  );
}
