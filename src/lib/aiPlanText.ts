/**
 * Product wording that names Wassel, the vendor, for refusals and notes about the AI services
 * (AI-23 r1). Kept here so the Studio's own code, which must name no company, carries none.
 */
export const NOT_IN_PLAN = { ar: 'ليست ضمن باقتك. تواصل مع وصل.', en: 'Not in your plan. Ask Wassel.' } as const;

/** The designer settings gear's note while the plan offers the designer. */
export const DESIGNER_WORKER_NOTE = {
  ar: 'ما يستخدمه المصمم من الذكاء الاصطناعي يظهر في «استخدام الذكاء الاصطناعي» تحت «تصميم الصور». لا يبدأ المصمم حتى يُفعَّل هنا، وبعد أن تُعدّ وصل عامل الذكاء الاصطناعي لهذه الشركة (يعمل وحده حين يكون هناك عمل).',
  en: 'What the designer uses shows on AI use, under Image design. The designer starts only when it is on here, once Wassel has set up this company\'s AI worker (it starts by itself when there is work).',
} as const;
