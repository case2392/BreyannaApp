// Sunlighten mPulse Discover health programs members can choose when they
// book the sauna. Browser-safe (no database imports).
//
// Each program sets the session length. The studio can turn programs on/off
// and adjust minutes in CRM → Sauna (stored in the sauna settings); the
// descriptions below are general wellness guidance, not medical advice.

export type SaunaProgramKey = "HEART" | "WEIGHT" | "DETOX" | "PAIN" | "RELAX" | "ANTIAGING";

export type SaunaProgram = {
  key: SaunaProgramKey;
  name: string;
  emoji: string;
  minutes: number;
  // One line for the picker.
  summary: string;
  // What it is and how it feels.
  about: string;
  goodFor: string[];
  howOften: string;
  tips: string[];
  // Before a class at the studio.
  beforeClass: { ok: "great" | "okay" | "after"; text: string };
};

export const SAUNA_PROGRAMS: SaunaProgram[] = [
  {
    key: "HEART",
    name: "Heart Health",
    emoji: "❤️",
    minutes: 45,
    summary: "Starts warm and strong, then eases off — like a gentle, seated cardio session.",
    about:
      "Sunlighten's cardio program begins at a higher intensity to raise your heart rate and get your blood moving, then gradually lowers so your body can settle. Many people describe it as a passive cardio workout.",
    goodFor: ["Circulation", "Heart & cardiovascular wellness", "Rest days when you still want to work your body"],
    howOften: "3–4 times a week. Build up — it's fine to stop early while your body gets used to the heat.",
    tips: [
      "This is the longest, most demanding program — drink a full glass of water beforehand and bring a bottle in with you.",
      "Sit upright with your back against the bench for the best exposure.",
      "If you have a heart condition, high or low blood pressure, or take blood-pressure medication, check with your doctor first.",
    ],
    beforeClass: {
      ok: "after",
      text: "Best after class or on a rest day. If you do it before class, finish at least 45 minutes early, rehydrate with water and electrolytes, and take a lighter class.",
    },
  },
  {
    key: "WEIGHT",
    name: "Weight Loss",
    emoji: "🔥",
    minutes: 30,
    summary: "Raises your core temperature and heart rate so your body works to cool itself.",
    about:
      "This program uses steady, deep heat to raise your core temperature. Your body works to cool itself — your heart rate rises and you sweat — supporting your metabolism alongside movement and nourishing food. It's a partner to your classes, not a replacement for them.",
    goodFor: ["Supporting metabolism", "Pairing with a regular class routine", "Feeling energized"],
    howOften: "3–5 times a week, ideally on days you move your body.",
    tips: [
      "Sweat is mostly water — the scale may dip right after, but rehydrate fully.",
      "Have a light snack an hour or so before; don't come in very hungry or right after a big meal.",
      "Replace electrolytes afterwards (coconut water or an electrolyte drink).",
    ],
    beforeClass: {
      ok: "okay",
      text: "Works before class if you keep it to 30 minutes, finish 15–20 minutes early, and drink water and electrolytes. For most people it's even better right after class while your body is warm.",
    },
  },
  {
    key: "DETOX",
    name: "Detoxification",
    emoji: "💧",
    minutes: 37,
    summary: "Sustained, deep heat for a deep, cleansing sweat.",
    about:
      "The detox program holds a steady, deeper heat to bring on a full sweat, supporting your skin and your body's own natural cleansing systems.",
    goodFor: ["A deep sweat", "Skin health", "Resetting after a busy or stressful week"],
    howOften: "2–4 times a week, with a rest day in between when you're starting out.",
    tips: [
      "Wipe sweat away with your towel during the session so it doesn't sit on your skin.",
      "Shower soon afterwards to rinse everything off.",
      "Drink extra water and replace electrolytes — this one is the sweatiest.",
    ],
    beforeClass: {
      ok: "after",
      text: "Not recommended before class — a deep sweat leaves you low on fluids for a workout. Book it after class or on another day.",
    },
  },
  {
    key: "PAIN",
    name: "Pain Relief",
    emoji: "🌿",
    minutes: 30,
    summary: "Near and mid infrared to warm muscles and ease stiff, sore joints.",
    about:
      "Pain relief focuses near and mid infrared light, which reaches deeper into muscles and joints. The warmth helps loosen tight, stiff areas and supports circulation to sore muscles.",
    goodFor: ["Sore muscles after class", "Stiff joints", "Recovery and mobility"],
    howOften: "As often as you need it — even daily. Especially helpful the day after a hard class.",
    tips: [
      "Gently stretch or roll out tight areas while you're warm, if it feels good.",
      "Point sore areas toward the heaters.",
      "Persistent or sharp pain? Check with your doctor.",
    ],
    beforeClass: {
      ok: "great",
      text: "A great pre-class choice — it warms your muscles and loosens your joints. Finish 10–15 minutes before class, drink a glass of water, and take a few minutes to cool down.",
    },
  },
  {
    key: "RELAX",
    name: "Relaxation",
    emoji: "🕊️",
    minutes: 40,
    summary: "Lower, steady heat to quiet your mind, relieve stress and help you sleep.",
    about:
      "The relaxation program keeps a gentler, steady heat so your body and mind can slow down. It's a beautiful time to rest, breathe deeply, pray, listen to worship music or meditate on Scripture.",
    goodFor: ["Stress relief", "Better sleep", "Quiet time with God"],
    howOften: "Any day you need it. Evenings, 1–2 hours before bed, are especially good for sleep.",
    tips: [
      "Leave your phone in a bag (or on Do Not Disturb) and let this be unhurried time.",
      "Slow, deep breathing helps your body relax into the heat.",
      "Follow it with a warm (not hot) shower and wind down for the evening.",
    ],
    beforeClass: {
      ok: "after",
      text: "Better after class or in the evening — it's designed to calm you, so you may feel too relaxed for a workout.",
    },
  },
  {
    key: "ANTIAGING",
    name: "Anti-Aging",
    emoji: "✨",
    minutes: 30,
    summary: "Red light and near infrared at a low, steady heat for skin tone and firmness.",
    about:
      "Anti-aging pairs red light with near infrared at a low, constant intensity. It's designed to support skin tone, firmness and renewal — results come with consistency over weeks.",
    goodFor: ["Skin tone and glow", "Gentle, low-heat sessions", "A calm start to the day"],
    howOften: "3–5 times a week for the best results over several weeks.",
    tips: [
      "Come with clean skin — no heavy makeup or lotions — so the light can reach your skin.",
      "Face the light panels for part of your session.",
      "Moisturize after you shower.",
    ],
    beforeClass: {
      ok: "great",
      text: "Fine before class — it's gentle, low heat. Finish about 10 minutes before class and drink a glass of water.",
    },
  },
];

// Best practices for every session.
export const SAUNA_BEST_PRACTICES = [
  "Drink 16–20 oz of water in the hour before your session, and bring a water bottle in with you.",
  "Eat something light beforehand — not a big meal, and don't come in very hungry.",
  "Skip alcohol before your session.",
  "Bring a towel to sit on and one to wipe sweat. Wear as little as you're comfortable in.",
  "Step out any time you feel dizzy, light-headed or unwell — you can always come back.",
  "Afterwards, cool down for 5–10 minutes, rehydrate with water and electrolytes, and shower.",
];

// Sauna + class on the same day.
export const SAUNA_BEFORE_CLASS = [
  "For most people, sauna after class is best — it's when your muscles get the most recovery benefit.",
  "If you'd like to go before class, choose a shorter, gentler program (Pain Relief or Anti-Aging) and finish at least 15 minutes before class starts.",
  "Drink water and electrolytes between your sauna and class, and give your heart rate a few minutes to settle.",
  "Feeling light-headed or drained? Take an easier class or skip the sauna that day.",
];

export const SAUNA_PROGRAM_DISCLAIMER =
  "These programs support general wellness and aren't medical treatment. If you're pregnant, have a heart condition or other medical condition, or take medication, please check with your doctor first.";

// Studio settings per program: on/off and minutes.
export type ProgramSetting = { key: SaunaProgramKey; enabled: boolean; minutes: number };

export function normalizeProgramSettings(raw: unknown): ProgramSetting[] {
  const list = Array.isArray(raw) ? raw : [];
  return SAUNA_PROGRAMS.map((p) => {
    const r: any = list.find((x: any) => x && x.key === p.key) ?? {};
    const m = Math.round(Number(r.minutes));
    return {
      key: p.key,
      enabled: r.enabled === undefined ? true : Boolean(r.enabled),
      minutes: Number.isFinite(m) && m >= 10 && m <= 180 ? m : p.minutes,
    };
  });
}

// The programs members can choose, with the studio's minutes.
export function activePrograms(settings: ProgramSetting[]): SaunaProgram[] {
  return SAUNA_PROGRAMS.flatMap((p) => {
    const s = settings.find((x) => x.key === p.key);
    if (s && !s.enabled) return [];
    return [{ ...p, minutes: s?.minutes ?? p.minutes }];
  });
}

export function programByKey(key: string | null | undefined): SaunaProgram | null {
  return SAUNA_PROGRAMS.find((p) => p.key === key) ?? null;
}

export function programName(key: string | null | undefined): string | null {
  return programByKey(key)?.name ?? null;
}
