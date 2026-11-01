// GENERATED from src/lib/studioWriter/core/goals.ts by scripts/sync-writer-core.mjs. Edit that file and re-run the script.
/**
 * What a post is for. A person picks the goals on a brief (the first leads), and
 * a writing profile says how it writes each one. The list is the product's; a
 * company switches goals off or rewords them in its brand settings.
 */
export type PostGoalKey =
  | 'introduce' | 'location' | 'design' | 'space' | 'price' | 'payment' | 'status' | 'lifestyle' | 'investment';

export interface PostGoal {
  key: PostGoalKey;
  label_ar: string;
  label_en: string;
  /** What the post must do, for the writer. */
  brief_en: string;
}

export const POST_GOALS: PostGoal[] = [
  { key: 'introduce', label_ar: 'تعريف بالمشروع', label_en: 'Introduce the project',
    brief_en: 'Introduce the project: what it is, who it is for, and the one reason or feeling that makes it worth a look. A first impression, not a spec sheet.' },
  { key: 'location', label_ar: 'الموقع وما حوله', label_en: 'The location',
    brief_en: 'Sell the location: what is near, how the district lives, why the place matters in daily life. Only places, roads and distances that are in the facts.' },
  { key: 'design', label_ar: 'التصميم والتشطيبات', label_en: 'Design and finishes',
    brief_en: 'Sell the design and the finishes: the look, the materials, the details a buyer will see and touch every day.' },
  { key: 'space', label_ar: 'المساحات والوحدات', label_en: 'Space and units',
    brief_en: 'Sell the space: the unit types, sizes and rooms, and how a family lives in them.' },
  { key: 'price', label_ar: 'السعر', label_en: 'The price',
    brief_en: 'Lead with the starting price of the available units, framed as value for what the buyer gets.' },
  { key: 'payment', label_ar: 'الدفع والتمويل', label_en: 'Payment and financing',
    brief_en: 'Lead with how easy it is to pay: the payment plan or financing terms in the facts, and what that means for the buyer.' },
  { key: 'status', label_ar: 'جاهز أو موعد التسليم', label_en: 'Ready, or the delivery date',
    brief_en: 'Lead with where the project stands: ready to move in now, or off-plan with its delivery date, whichever the facts say.' },
  { key: 'lifestyle', label_ar: 'أسلوب الحياة', label_en: 'Lifestyle',
    brief_en: 'Sell the life inside: privacy, calm, family and everyday moments. Mood first, with one or two facts as proof.' },
  { key: 'investment', label_ar: 'الاستثمار', label_en: 'Investment',
    brief_en: 'Frame the unit as a sound place to put money: ownership, the quality of the product, the district. Never promise a return, a profit, a rent or a price rise.' },
];

export const POST_GOAL_KEYS: PostGoalKey[] = POST_GOALS.map((g) => g.key);

/** The goal for a stored key, or null when the key is not one of ours. */
export function postGoal(key: unknown, goals: PostGoal[] = POST_GOALS): PostGoal | null {
  return goals.find((g) => g.key === key) ?? null;
}
