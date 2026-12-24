import type { ArrivalSide, Budget, Goal, Level, PrefId, Text } from './types.ts';
import { PREF, levelText } from './prefs.ts';

/** Structured, verifiable result of a spoken/typed command. It can only set options that exist; it can never invent places or roads. */
export interface ParsedCommand {
  destination?: { kind: 'saved'; key: 'home' | 'work' } | { kind: 'search'; query: string };
  roundTrip?: { minutes?: number; km?: number };
  goal?: Goal;
  levels: Partial<Record<PrefId, Level>>;
  budget?: Budget;
  side?: ArrivalSide;
  avoidDisliked?: boolean;
  understood: Text[];
  conflicts: Text[];
  confirm: boolean; // show the extracted preferences before applying
  empty: boolean;
}

export function normalizeAr(s: string): string {
  return s.toLowerCase().replace(/[\u064B-\u065F\u0670\u0640\u200e\u200f]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[ىئ]/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[،؛,.;:!?؟"']/g, ' ').replace(/\s+/g, ' ').trim();
}

const CONCEPTS: [PrefId, RegExp][] = [
  ['bridges', /(كباري|كبري|كوبري|جسور(?! (ال)?صغيره)|جسر(?! صغير)|(?<!small )\bbridges?\b|flyovers?)/],
  ['tunnels', /(انفاق|نفق|\btunnels?\b)/],
  ['bumps', /(مطبات|مطب|\bspeed bumps?\b|\bbumps?\b)/],
  ['roundabouts', /(دوارات|دوار\b|دوارا|ميادين|\broundabouts?\b)/],
  ['signals', /(اشارات|اشاره|\btraffic (lights?|signals?)\b)/],
  ['residential', /(الاحياء|احياء|الحارات|حارات|سكنيه|\bneighbou?rhoods?\b|\bresidential\b)/],
  ['motorways', /(طرق سريعه|الطرق السريعه|(?<!فوق )طريق سريع|الهاي ?واي|(?<!over (a |the )?)\bhighways?\b|\bmotorways?\b|\bfreeways?\b)/],
  ['tolls', /(رسوم|\btolls?\b)/],
  ['dirt', /(ترابي|ترابيه|تراب|\bdirt\b)/],
  ['sand', /(رمليه|رملي|رمل|\bsand(y)?\b)/],
  ['gravel', /(حصويه|حصي|\bgravel\b)/],
  ['unpaved', /(غير معبد|غير المعبد|غير مسفلت|\bunpaved\b)/],
  ['narrow', /(ضيقه|ضيق|\bnarrow\b)/],
  ['steep', /(انحدار|منحدر|طلعات|\bsteep\b)/],
  ['curvy', /(منعطفات|متعرج|ملفات|\bcurv(y|es)\b|\bwinding\b)/],
  ['hardLefts', /(يسار صعب|لفات يسار|الانعطافات اليسري|\bleft turns?\b)/],
  ['uturns', /(يوتيرن|يو تيرن|دوران للخلف|الدوران للخلف|\bu-? ?turns?\b)/],
  ['turns', /(لفات|انعطافات|الانعطاف|\bturns\b)/],
  ['merges', /(اندماج|\bmerg(e|es|ing)\b)/],
  ['flood', /(تجمع مياه|تجمعات مياه|تجمعات المياه|سيول|\bflood(ing|ed)?\b)/],
  ['remote', /(نائيه|مقطوعه|\bremote\b)/],
  ['traffic', /(زحمه|زحام|ازدحام|\btraffic jams?\b|\bcongestion\b)/],
  ['crossings', /(عبور الشارع فوق|العبور فوق طريق سريع|\bcross(ing)? over (a |the )?highways?\b)/],
  ['smallBridges', /(جسور صغيره|جسر صغير|الجسور الصغيره|(?<!سفن ال)عباره|عبارات|\bsmall bridges?\b|\bculverts?\b)/],
  ['ferries', /(سفن|سفينه|\bferr(y|ies)\b)/],
];
const POSITIVE: [PrefId, RegExp][] = [
  ['preferFuel', /(محطات وقود|محطه وقود|محطات بنزين|محطه بنزين|بنزين|\b(fuel|gas|petrol) stations?\b)/],
  ['preferServices', /(خدمات|\bservices\b)/],
  ['preferLit', /(مضاء|مضاءه|منور|اناره|\blit\b|\blighting\b)/],
  ['preferMain', /(شوارع رييسيه|الشوارع الرييسيه|طرق رييسيه|\bmain (roads?|streets?)\b)/],
  ['preferMultilane', /(متعدد المسارات|متعدده المسارات|\bmulti-?lane\b)/],
  ['preferPaved', /((?<!غير )(?<!غير ال)معبد|مسفلت|(?<!un)\bpaved\b)/],
];
const HARD = /(بدون|بلا|من غير|دون|ممنوع|ابدا|لا تدخلني|لا تمر|لا تمرني|لا تاخذني|ما ابي|ما ابغي|\bwithout\b|\bno\b|\bnever\b|\bdon'?t\b)/;
const SOFT = /(تجنب|قلل|تقليل|اقل|يفضل|خفف|\bavoid\b|\bfewer\b|\bless\b|\breduce\b)/;
const MAYBE = /(قدر الامكان|قدر المستطاع|لو امكن|اذا امكن|حاول|\bif possible\b|\bas (few|much) as possible\b|\btry\b)/;
const NUMS: Record<string, number> = { نصف: 0.5, نص: 0.5, ربع: 0.25, خمس: 5, خمسه: 5, عشر: 10, عشره: 10, 'ربع ساعه': 15, عشرين: 20, ثلاثين: 30, اربعين: 40, five: 5, ten: 10, twenty: 20, thirty: 30, an: 1, one: 1, two: 2, half: 0.5, ثلاث: 3 };
const num = (s: string | undefined) => (s === undefined ? NaN : /^\d/.test(s) ? Number(s) : (NUMS[s] ?? NaN));
const N = '(\\d+(?:\\.\\d+)?|خمسه?|عشره?|عشرين|ثلاثين|اربعين|five|ten|twenty|thirty)';

export function parseCommand(raw: string): ParsedCommand {
  const t = normalizeAr(raw.slice(0, 500));
  const out: ParsedCommand = { levels: {}, understood: [], conflicts: [], confirm: false, empty: false };
  const say = (ar: string, en: string) => out.understood.push({ ar, en });

  // clause-wise: a negation governs the items after it, across "ولا / و / or", until the next verb
  const clauses = t.split(/(?=\b(?:avoid|without|but|with|via|take me)\b|(?:^| )(?:بدون|تجنب|بلا|من غير|دون|لكن|بحيث|واختر|اختر|وابي|ابي|ابغي|لا تدخلني|لا تمر|ما ابي|قلل|ودني|وصلني)(?= |$))/);
  const gentle = MAYBE.test(t);
  for (const c of clauses) {
    const hard = HARD.test(c), soft = SOFT.test(c);
    if (hard || soft) {
      for (const [id, re] of CONCEPTS) {
        if (!re.test(c)) continue;
        if (id === 'turns' && (out.levels.uturns || out.levels.hardLefts)) continue;
        out.levels[id] = hard && !gentle ? 'forbid' : 'avoid';
      }
    } else for (const [id, re] of POSITIVE) if (re.test(c)) out.levels[id] = 'avoid';
  }
  if (/(التي لا احبها|اللي ما احبها|ما احبها|لا احبها|i (don'?t|do not) like|i dislike)/.test(t)) { out.avoidDisliked = true; say('تجنب قائمة الشوارع غير المرغوبة', 'Avoid your disliked streets'); }

  // goal
  const goals: [Goal, RegExp, Text][] = [
    ['comfort', /(مريح|الراحه|comfortable|comfy|smooth)/, { ar: 'المسار الأكثر راحة', en: 'Most comfortable route' }],
    ['fastest', /(اسرع|الاسرع|مستعجل|fastest|quickest|hurry)/, { ar: 'المسار الأسرع', en: 'Fastest route' }],
    ['shortest', /(اقصر|الاقصر|shortest)/, { ar: 'المسار الأقصر', en: 'Shortest route' }],
    ['simple', /(اسهل|سهل|بسيط|اقل تعقيد|simple|easy|easiest)/, { ar: 'المسار الأقل تعقيدًا', en: 'Simplest route' }],
    ['eco', /(اقتصادي|توفير|اوفر|اقل استهلاك|eco\b|economical|save fuel)/, { ar: 'المسار الأقل استهلاكًا', en: 'Lowest consumption' }],
    ['scenic', /(سياحي|منظر|مناظر|جميل|scenic|beautiful)/, { ar: 'المسار السياحي', en: 'Scenic route' }],
  ];
  const hit = goals.filter(([, re]) => re.test(t));
  if (hit[0]) { out.goal = hit[0][0]; say(hit[0][2].ar, hit[0][2].en); }
  if (hit.length > 1) out.conflicts.push({ ar: `طلبت أكثر من هدف: ${hit.map((h) => h[2].ar).join(' و')}`, en: `Several goals requested: ${hit.map((h) => h[2].en).join(' and ')}` });

  // round trip: "walk around for an hour and come back"
  const hours = /(?:(\d+(?:\.\d+)?|نصف|نص|ربع|half|an|one|two)\s*(?:an )?(?:ساعه|ساعات|hours?))|(ساعتين)|(?:^| )(ساعه)(?: ونصف| ونص)?/.exec(t);
  const minutes = new RegExp(`${N}\\s*(?:دقيقه|دقايق|دقائق|minutes?|mins?)`).exec(t);
  const km = /(\d+(?:\.\d+)?)\s*(?:كيلومتر|كيلو|كم|km|kilomet)/.exec(t);
  const loop = /(ارجع|نرجع|العوده|لنقطه البدايه|جوله|اتمشي|تمشيه|round ?trip|loop|come back|drive around)/.test(t);
  const mins = hours ? (hours[2] ? 120 : hours[3] ? (/ساعه (ونصف|ونص)/.test(t) ? 90 : 60) : num(hours[1]) * 60) : minutes ? num(minutes[1]) : NaN;
  if (loop && (Number.isFinite(mins) || km)) {
    out.roundTrip = { ...(Number.isFinite(mins) ? { minutes: Math.round(mins) } : {}), ...(km ? { km: Number(km[1]) } : {}) };
    say(`جولة تعود لنقطة البداية: ${out.roundTrip.minutes ? `${out.roundTrip.minutes} دقيقة` : `${out.roundTrip.km} كم`}`, `Loop back to the start: ${out.roundTrip.minutes ? `${out.roundTrip.minutes} min` : `${out.roundTrip.km} km`}`);
  } else {
    // extra time
    const pct = /(\d+)\s*(?:%|٪|بالميه|في الميه|percent)/.exec(t);
    const extra = /(زاد|زياده|اطول|اضافي|اضافيه|تاخر|تاخير|extra|longer|more)/.test(t);
    if (pct && extra) { out.budget = { kind: 'percent', value: Number(pct[1]) }; say(`وقت إضافي حتى ${pct[1]}%`, `Up to ${pct[1]}% extra time`); }
    else if (Number.isFinite(mins) && (extra || minutes)) { out.budget = { kind: 'minutes', value: Math.round(mins) }; say(`وقت إضافي حتى ${Math.round(mins)} دقيقة`, `Up to ${Math.round(mins)} extra minutes`); }
    else if (/(مهما طال|مهما زاد|الوقت ما يهم|no matter how long|time doesn'?t matter)/.test(t)) { out.budget = { kind: 'none' }; say('دون حد للوقت الإضافي', 'No limit on extra time'); }
  }

  // arrival side
  const right = /(علي يميني|علي اليمين|جهه اليمين|يميني|on my right|right side)/.test(t), left = /(علي يساري|علي اليسار|جهه اليسار|يساري|on my left|left side)/.test(t);
  if (right && left) out.conflicts.push({ ar: 'حددت اليمين واليسار معًا لجهة الوصول', en: 'Both right and left were requested for arrival' });
  else if (right || left) { out.side = right ? 'right' : 'left'; say(right ? 'الوصول والوجهة على اليمين' : 'الوصول والوجهة على اليسار', right ? 'Arrive with the destination on the right' : 'Arrive with the destination on the left'); }

  // destination
  // group 2 catches the Arabic "لـ" prefix: "ودني للبيت"
  const dest = /(?:ودني|وديني|خذني|وصلني|اوصل|اروح|طريق|توجه|take me|drive me|navigate|go|route)\s+(?:الي|to)\s+(.+)|(?:take me|drive me)\s+(home|to work)|(?:ودني|وديني|خذني|وصلني)\s+ل(.+)|(?:^| )(?:الي)\s+(.+)|(?:ودني|وديني|خذني|وصلني|وصلوني)\s+(?!(?:من|في|عبر|عن|علي|مع|ب?طريق|بدون|بلا|دون|باسرع|باقصر|اسرع|اقصر|بسرعه)(?: |$))(.+)/.exec(t);
  const la = dest?.[3];
  let q = (dest?.[1] ?? dest?.[2]?.replace(/^to /, '') ?? (la?.startsWith('ل') ? `ال${la.slice(1)}` : la) ?? dest?.[4] ?? dest?.[5] ?? '').split(/ (?:بدون|بلا|من غير|دون|بحيث|حتي|لكن|مع|وتجنب|تجنب|ولا|علي|عن طريق|قدر|ولو|لو|without|avoid|avoiding|with|via|but|so that|on|even|no|if)(?= |$)/)[0]!.trim();
  if (/^(البيت|بيت|بيتي|المنزل|منزلي|home)$/.test(q)) { out.destination = { kind: 'saved', key: 'home' }; say('الوجهة: البيت', 'Destination: home'); }
  else if (/^(الدوام|الشغل|العمل|عملي|دوامي|work|the office)$/.test(q)) { out.destination = { kind: 'saved', key: 'work' }; say('الوجهة: العمل', 'Destination: work'); }
  else if (q && !/^(الوجهه|وجهتي|the destination|destination)$/.test(q) && !/^نقطه البدايه/.test(q)) {
    out.destination = { kind: 'search', query: q };
    say(`الوجهة: ${q}`, `Destination: ${q}`);
  }

  for (const [id, level] of Object.entries(out.levels) as [PrefId, Level][]) say(`${PREF[id].label.ar}: ${levelText(level, PREF[id].positive).ar}`, `${PREF[id].label.en}: ${levelText(level, PREF[id].positive).en}`);
  if (out.levels.residential === 'forbid' && out.levels.motorways === 'forbid') out.conflicts.push({ ar: 'منع الأحياء والطرق السريعة معًا قد يجعل المسار مستحيلًا', en: 'Forbidding both neighbourhoods and highways may leave no route' });
  if (out.goal === 'fastest' && Object.values(out.levels).filter((l) => l === 'forbid').length > 1) out.conflicts.push({ ar: 'طلبت الأسرع مع أكثر من منع صارم؛ سيُقدَّم المنع على السرعة', en: 'Fastest plus several hard bans: the bans win over speed' });
  out.empty = !out.understood.length;
  // a "no X" phrase becomes a hard constraint, so ambiguous or conflicting requests are always shown first
  out.confirm = out.conflicts.length > 0 || out.destination?.kind === 'search' || out.empty || Object.keys(out.levels).length > 3;
  return out;
}

const GOALS: Goal[] = ['fastest', 'shortest', 'comfort', 'simple', 'eco', 'scenic', 'vehicle'];
/** Whitelists the output of an external AI parser: anything that is not a known option is dropped. */
export function sanitizeCommand(x: unknown): ParsedCommand {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const out: ParsedCommand = { levels: {}, understood: [], conflicts: [], confirm: true, empty: false };
  if (o.levels && typeof o.levels === 'object') for (const [k, v] of Object.entries(o.levels)) if (k in PREF && (v === 'avoid' || v === 'forbid' || v === 'allow')) out.levels[k as PrefId] = v;
  if (GOALS.includes(o.goal as Goal)) out.goal = o.goal as Goal;
  const b = o.budget as Budget | undefined;
  if (b && (b.kind === 'none' || ((b.kind === 'minutes' || b.kind === 'percent') && b.value >= 0 && b.value <= 1000))) out.budget = b;
  if (o.side === 'right' || o.side === 'left') out.side = o.side;
  const d = o.destination as { kind?: string; key?: string; query?: unknown } | undefined;
  if (d?.kind === 'saved' && (d.key === 'home' || d.key === 'work')) out.destination = { kind: 'saved', key: d.key };
  if (d?.kind === 'search' && typeof d.query === 'string') out.destination = { kind: 'search', query: d.query.slice(0, 120) }; // looked up in the real index; coordinates from the AI are never accepted
  const r = o.roundTrip as { minutes?: unknown; km?: unknown } | undefined;
  if (r && (typeof r.minutes === 'number' || typeof r.km === 'number')) out.roundTrip = { minutes: typeof r.minutes === 'number' ? r.minutes : undefined, km: typeof r.km === 'number' ? r.km : undefined };
  for (const [id, level] of Object.entries(out.levels) as [PrefId, Level][]) out.understood.push({ ar: `${PREF[id].label.ar}: ${levelText(level, PREF[id].positive).ar}`, en: `${PREF[id].label.en}: ${levelText(level, PREF[id].positive).en}` });
  out.empty = !out.understood.length && !out.goal && !out.budget && !out.side && !out.destination && !out.roundTrip;
  return out;
}
