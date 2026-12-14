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

// Dec 2026: the new main membership and the add-ons.
//  - "Adult + Mommy & Me Unlimited" $95, badge "Most popular" — bookable
//    wherever Founding or Mommy & Me Unlimited is (1 guest pass + 1 sauna a
//    month, like Founding).
//  - "Unlimited Sauna Add-On" $45/mo for Founding, Mommy & Me Unlimited and the
//    $95 plan.
//  - "Mommy & Me Add-On" $20/mo for Founding members.
const BUNDLE_FLAG = "bundlePlansDec2026";
export async function createBundlePlans() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: BUNDLE_FLAG } })) return;
    const plans = await prisma.membershipPlan.findMany();
    const founding = plans.find(
      (p) => p.category === "CLASS" && p.name.trim().toLowerCase() === "founding"
    );
    const mommy = plans.find(
      (p) =>
        p.category === "CLASS" &&
        p.kind === "UNLIMITED" &&
        !p.requiresPlanIds &&
        /mommy/i.test(p.name) &&
        /unlimited/i.test(p.name)
    );
    const byName = (n: string) => plans.find((p) => p.name.toLowerCase() === n.toLowerCase());

    // Give a new plan the same class access as existing ones.
    async function allowWhereverAllowed(newId: string, likeIds: string[]) {
      if (likeIds.length === 0) return;
      const types = await prisma.classType.findMany({
        where: { allowedPlanIds: { not: null } },
        select: { id: true, allowedPlanIds: true },
      });
      for (const t of types) {
        const ids = (t.allowedPlanIds ?? "").split(",").filter(Boolean);
        if (likeIds.some((id) => ids.includes(id)) && !ids.includes(newId)) {
          await prisma.classType.update({
            where: { id: t.id },
            data: { allowedPlanIds: [...ids, newId].join(",") },
          });
        }
      }
    }

    let bundle = byName("Adult + Mommy & Me Unlimited");
    if (!bundle) {
      bundle = await prisma.membershipPlan.create({
        data: {
          name: "Adult + Mommy & Me Unlimited",
          description:
            "Unlimited adult classes and unlimited Mommy & Me — come on your own or bring your littles.",
          category: "CLASS",
          kind: "UNLIMITED",
          priceCents: 9500,
          credits: 0,
          guestPassesPerMonth: 1,
          saunaPerMonth: 1,
          badge: "Most popular",
        },
      });
      await allowWhereverAllowed(
        bundle.id,
        [founding?.id, mommy?.id].filter((x): x is string => Boolean(x))
      );
    }

    if (!byName("Unlimited Sauna Add-On")) {
      await prisma.membershipPlan.create({
        data: {
          name: "Unlimited Sauna Add-On",
          description: "Add unlimited infrared sauna to your membership.",
          category: "SAUNA",
          kind: "UNLIMITED",
          priceCents: 4500,
          credits: 0,
          requiresPlanIds: [founding?.id, mommy?.id, bundle.id].filter(Boolean).join(","),
        },
      });
    }

    if (founding && !byName("Mommy & Me Add-On")) {
      const addOn = await prisma.membershipPlan.create({
        data: {
          name: "Mommy & Me Add-On",
          description: "Add unlimited Mommy & Me classes to your Founding membership.",
          category: "CLASS",
          kind: "UNLIMITED",
          priceCents: 2000,
          credits: 0,
          requiresPlanIds: founding.id,
          // Same reach as Mommy & Me Unlimited.
          restrictedClass: mommy?.restrictedClass ?? null,
        },
      });
      if (mommy) await allowWhereverAllowed(addOn.id, [mommy.id]);
    }

    await prisma.appSetting.create({
      data: {
        key: BUNDLE_FLAG,
        value: JSON.stringify({ at: new Date().toISOString(), founding: Boolean(founding), mommy: Boolean(mommy) }),
      },
    });
  } catch {
    // Never block a page over this.
  }
}

// Dec 2026: the 5-class pack works for adult AND Mommy & Me classes, at $60
// ($12 a class — better than $15 singles, never better than a membership for
// someone who comes weekly). Existing passes gain Mommy & Me too.
const PACK_FLAG = "packBothDec2026";
export async function applyPackForBoth() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: PACK_FLAG } })) return;
    const plans = await prisma.membershipPlan.findMany();
    const pack = plans.find(
      (p) => p.category === "CLASS" && p.name.trim().toLowerCase() === "dwell together pass"
    );
    const mommy = plans.find(
      (p) =>
        p.category === "CLASS" &&
        p.kind === "UNLIMITED" &&
        !p.requiresPlanIds &&
        /mommy/i.test(p.name) &&
        /unlimited/i.test(p.name)
    );
    const mommySingle = plans.find(
      (p) => p.category === "CLASS" && p.name.trim().toLowerCase() === "mommy & me class"
    );
    if (pack) {
      await prisma.membershipPlan.update({
        where: { id: pack.id },
        data: {
          priceCents: 6000,
          restrictedClass: null,
          description:
            "5 classes for any adult or Mommy & Me class, plus 1 guest pass. Perfect if you come here and there.",
        },
      });
      // Wherever Mommy & Me is booked, the pass now works too.
      const likeIds = [mommy?.id, mommySingle?.id].filter((x): x is string => Boolean(x));
      if (likeIds.length > 0) {
        const types = await prisma.classType.findMany({
          where: { allowedPlanIds: { not: null } },
          select: { id: true, allowedPlanIds: true },
        });
        for (const t of types) {
          const ids = (t.allowedPlanIds ?? "").split(",").filter(Boolean);
          if (likeIds.some((id) => ids.includes(id)) && !ids.includes(pack.id)) {
            await prisma.classType.update({
              where: { id: t.id },
              data: { allowedPlanIds: [...ids, pack.id].join(",") },
            });
          }
        }
      }
    }
    await prisma.appSetting.create({
      data: { key: PACK_FLAG, value: JSON.stringify({ at: new Date().toISOString(), pack: Boolean(pack) }) },
    });
  } catch {
    // Never block a page over this.
  }
}

// Dec 2026: Mommy & Me Unlimited's description mentions its free adult class.
const MOMMY_DESC_FLAG = "mommyAdultClassDescDec2026";
export async function addAdultClassToMommyDescription() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: MOMMY_DESC_FLAG } })) return;
    const plans = await prisma.membershipPlan.findMany({
      where: { category: "CLASS", kind: "UNLIMITED", requiresPlanIds: null },
      select: { id: true, name: true, description: true },
    });
    const mommy = plans.filter((p) => /mommy/i.test(p.name) && /unlimited/i.test(p.name));
    for (const p of mommy) {
      const d = (p.description ?? "").trim();
      if (/adult class/i.test(d)) continue; // already says so
      const sep = d === "" ? "" : /[.!?]$/.test(d) ? " " : ". ";
      await prisma.membershipPlan.update({
        where: { id: p.id },
        data: { description: `${d}${sep}Plus 1 free adult class each month.` },
      });
    }
    await prisma.appSetting.create({
      data: { key: MOMMY_DESC_FLAG, value: JSON.stringify({ at: new Date().toISOString(), updated: mommy.length }) },
    });
  } catch {
    // Never block a page over this.
  }
}

// Dec 2026: "Best value" ribbon on Dwell Collective (only if it has no badge).
const COLLECTIVE_FLAG = "collectiveBestValueDec2026";
export async function badgeDwellCollective() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: COLLECTIVE_FLAG } })) return;
    const res = await prisma.membershipPlan.updateMany({
      where: {
        category: "CLASS",
        name: { equals: "Dwell Collective", mode: "insensitive" },
        badge: null,
      },
      data: { badge: "Best value" },
    });
    await prisma.appSetting.create({
      data: { key: COLLECTIVE_FLAG, value: JSON.stringify({ at: new Date().toISOString(), updated: res.count }) },
    });
  } catch {
    // Never block a page over this.
  }
}

// Dec 2026: smoother sauna ladder — Mommy & Me 0 → Founding 2 → Adult + Mommy &
// Me 4 (once a week) → Dwell Collective unlimited. Only raises plans still on
// their original 1 a month; Founding's description is updated to match.
const SAUNA_LADDER_FLAG = "saunaLadderDec2026";
export async function smoothSaunaLadder() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: SAUNA_LADDER_FLAG } })) return;
    const plans = await prisma.membershipPlan.findMany({ where: { category: "CLASS" } });
    const founding = plans.find((p) => p.name.trim().toLowerCase() === "founding");
    const bundle = plans.find((p) => p.name.trim().toLowerCase() === "adult + mommy & me unlimited");
    if (founding && founding.saunaPerMonth === 1) {
      await prisma.membershipPlan.update({
        where: { id: founding.id },
        data: {
          saunaPerMonth: 2,
          description: founding.description?.replace(/1 sauna use per month/i, "2 Sauna Uses Per Month") ?? null,
        },
      });
    }
    if (bundle && bundle.saunaPerMonth === 1) {
      await prisma.membershipPlan.update({ where: { id: bundle.id }, data: { saunaPerMonth: 4 } });
    }
    await prisma.appSetting.create({
      data: {
        key: SAUNA_LADDER_FLAG,
        value: JSON.stringify({ at: new Date().toISOString(), founding: Boolean(founding), bundle: Boolean(bundle) }),
      },
    });
  } catch {
    // Never block a page over this.
  }
}

// Dec 2026: "Founding" is now called "Adult Unlimited". Runs after the other
// updates (which find it by its old name). Same plan, so members on it keep
// everything; only the name changes.
const RENAME_FLAG = "foundingRenamedDec2026";
export async function renameFoundingToAdultUnlimited() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: RENAME_FLAG } })) return;
    const plans = await prisma.membershipPlan.findMany({ where: { category: "CLASS" } });
    const founding = plans.find((p) =>
      ["founding", "founding member", "founding membership"].includes(p.name.trim().toLowerCase())
    );
    if (founding && !plans.some((p) => p.name.trim().toLowerCase() === "adult unlimited")) {
      await prisma.membershipPlan.update({
        where: { id: founding.id },
        data: { name: "Adult Unlimited" },
      });
      // Add-ons that mention the old name.
      for (const p of plans) {
        if (p.description && /founding/i.test(p.description) && p.id !== founding.id) {
          await prisma.membershipPlan.update({
            where: { id: p.id },
            data: { description: p.description.replace(/founding( membership)?/gi, "Adult Unlimited membership") },
          });
        }
      }
    }
    await prisma.appSetting.create({
      data: { key: RENAME_FLAG, value: JSON.stringify({ at: new Date().toISOString(), renamed: Boolean(founding) }) },
    });
  } catch {
    // Never block a page over this.
  }
}

// Dec 2026: Dwell Collective includes unlimited sauna (the studio's rule). If
// its "Sauna included" setting is anything else — e.g. the plan was created or
// renamed after the first sauna setup ran — set it to Unlimited, once.
const COLLECTIVE_SAUNA_FLAG = "collectiveSaunaUnlimitedDec2026";
export async function ensureCollectiveSauna() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: COLLECTIVE_SAUNA_FLAG } })) return;
    const res = await prisma.membershipPlan.updateMany({
      where: {
        category: "CLASS",
        name: { contains: "collective", mode: "insensitive" },
        requiresPlanIds: null,
        saunaPerMonth: { not: -1 },
      },
      data: { saunaPerMonth: -1 },
    });
    await prisma.appSetting.create({
      data: { key: COLLECTIVE_SAUNA_FLAG, value: JSON.stringify({ at: new Date().toISOString(), updated: res.count }) },
    });
  } catch {
    // Never block a page over this.
  }
}

// Dec 2026: Dwell Collective is "everything unlimited" — make sure it can book
// every class (and therefore so can the 2-week intro, which gives Dwell
// Collective). Adds it to each class's "which plans can book" checklist where
// it's missing. Once; the studio can still change checklists afterwards.
const COLLECTIVE_CLASSES_FLAG = "collectiveAllClassesDec2026";
export async function ensureCollectiveAllClasses() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: COLLECTIVE_CLASSES_FLAG } })) return;
    const plans = await prisma.membershipPlan.findMany({
      where: { category: "CLASS", kind: "UNLIMITED", requiresPlanIds: null, name: { contains: "collective", mode: "insensitive" } },
      select: { id: true },
    });
    let updated = 0;
    if (plans.length > 0) {
      const types = await prisma.classType.findMany({
        where: { allowedPlanIds: { not: null } },
        select: { id: true, allowedPlanIds: true },
      });
      for (const t of types) {
        const ids = (t.allowedPlanIds ?? "").split(",").filter(Boolean);
        const missing = plans.map((p) => p.id).filter((id) => !ids.includes(id));
        if (missing.length === 0) continue;
        await prisma.classType.update({ where: { id: t.id }, data: { allowedPlanIds: [...ids, ...missing].join(",") } });
        updated++;
      }
    }
    await prisma.appSetting.create({
      data: { key: COLLECTIVE_CLASSES_FLAG, value: JSON.stringify({ at: new Date().toISOString(), classesUpdated: updated }) },
    });
  } catch {
    // Never block a page over this.
  }
}
