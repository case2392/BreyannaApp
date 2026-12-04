// One-time price/plan updates the studio asked for (each runs once, flagged
// in AppSetting). Plans are matched by exact name; anything that doesn't
// match is left alone and can be changed in CRM → Plans.

import { prisma } from "./db";

const FLAG = "singlesCombinedDec2026";

// Dec 2026: one single-class pass for adult AND Mommy & Me classes at $15,
// the Mommy & Me single hidden from sale (existing holders keep using it),
// and the single sauna session at $20.
export async function applySinglesCombined() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: FLAG } })) return;
    const plans = await prisma.membershipPlan.findMany({
      select: { id: true, name: true, kind: true, category: true },
    });
    const named = (n: string, category: string) =>
      plans.find(
        (p) =>
          p.name.trim().toLowerCase() === n &&
          p.kind === "DROP_IN" &&
          p.category === category
      );
    const single = named("single class", "CLASS");
    const mommySingle = named("mommy & me class", "CLASS");
    const sauna = named("recovery session", "SAUNA");

    if (single) {
      await prisma.membershipPlan.update({
        where: { id: single.id },
        data: {
          priceCents: 1500,
          restrictedClass: null,
          description: "One class — works for any adult class or Mommy & Me class.",
        },
      });
      if (mommySingle) {
        // Wherever the Mommy & Me single worked, the single class now works too.
        const types = await prisma.classType.findMany({
          where: { allowedPlanIds: { contains: mommySingle.id } },
          select: { id: true, allowedPlanIds: true },
        });
        for (const t of types) {
          const ids = (t.allowedPlanIds ?? "").split(",").filter(Boolean);
          if (!ids.includes(single.id)) {
            await prisma.classType.update({
              where: { id: t.id },
              data: { allowedPlanIds: [...ids, single.id].join(",") },
            });
          }
        }
        await prisma.membershipPlan.update({
          where: { id: mommySingle.id },
          data: { active: false },
        });
      }
    }
    if (sauna) {
      await prisma.membershipPlan.update({ where: { id: sauna.id }, data: { priceCents: 2000 } });
    }
    await prisma.appSetting.upsert({
      where: { key: FLAG },
      create: {
        key: FLAG,
        value: JSON.stringify({
          at: new Date().toISOString(),
          single: Boolean(single),
          mommySingle: Boolean(mommySingle),
          sauna: Boolean(sauna),
        }),
      },
      update: {},
    });
  } catch {
    // Never block a page over this.
  }
}

// Dec 2026: Pioneer is no longer sold to new members. Current Pioneers keep
// it — same price, same perks (hidden plans keep working for them).
const PIONEER_FLAG = "pioneerHiddenDec2026";
export async function hidePioneerForNew() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: PIONEER_FLAG } })) return;
    const res = await prisma.membershipPlan.updateMany({
      where: { name: { equals: "Pioneer", mode: "insensitive" }, category: "CLASS" },
      data: { active: false },
    });
    await prisma.appSetting.create({
      data: { key: PIONEER_FLAG, value: JSON.stringify({ at: new Date().toISOString(), hidden: res.count }) },
    });
  } catch {
    // Never block a page over this.
  }
}
