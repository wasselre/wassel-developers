import type Anthropic from '@anthropic-ai/sdk';

type VocabularyRow = { value: string; label_ar: string };

export function buildEnrichmentRequest({ kind, applicable, natureRows, acqRows, rightsRows, stateRows, pcatRows, transcript, blocks }: {
  kind: string;
  applicable: Array<{ value: string; label_ar: string }>;
  natureRows: VocabularyRow[];
  acqRows: VocabularyRow[];
  rightsRows: VocabularyRow[];
  stateRows: VocabularyRow[];
  pcatRows: VocabularyRow[];
  transcript: string;
  blocks: Anthropic.ContentBlockParam[];
}) {
  const menu = (rows: VocabularyRow[]) => rows.map((r) => `${r.value} (${r.label_ar})`).join('، ');
  const pcatValues = pcatRows.map((r) => r.value);
  const natureValues = natureRows.map((r) => r.value);
  const acqValues = acqRows.map((r) => r.value);
  const rightsValues = rightsRows.map((r) => r.value);
  const stateValues = stateRows.map((r) => r.value);
  const subjectValues = applicable.map((r) => r.value);
  const subjectMenu = menu(applicable);
  const props: Record<string, unknown> = {
    description: { type: 'string', description: 'جملة أو جملتان بالعربية تصف محتوى الملف بدقة.' },
    title: { type: 'string', description: 'عنوان عربي قصير ووصفي للملف (٣–٨ كلمات) بدل اسم الملف التقني.' },
    primary_category: { type: 'string', enum: pcatValues, description: 'النوع الرئيسي الوحيد للملف — اختر أنسب قيمة من القائمة فقط. لا تخترع قيمة جديدة.' },
    subjects: { type: 'array', items: { type: 'string', enum: subjectValues }, description: 'التصنيفات الفرعية المنطبقة — من القائمة فقط.' },
    new_subjects: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label_ar: { type: 'string' }, label_en: { type: 'string' },
        },
      },
      description: 'تصنيفات فرعية جديدة غير موجودة في القائمة تريد إضافتها (اتركها فارغة عادةً).',
    },
    asset_nature: { type: 'string', enum: natureValues, description: 'طبيعة الأصل — من القائمة فقط.' },
    tags: { type: 'array', items: { type: 'string' }, description: 'وسوم قصيرة بالعربية للسمات الظاهرة.' },
    detected_names: {
      type: 'array',
      items: { type: 'string' },
      description: 'أسماء المشاريع العقارية أو المطوّرين الظاهرة نصياً في الملف، كما هي بالضبط (مثل «مينا 52»). اتركها فارغة إن لم يظهر اسم واضح — لا تخمّن.',
    },
  };
  if (acqValues.length) props.acquisition_source = { type: 'string', enum: acqValues, description: 'مصدر الحصول — من القائمة فقط.' };
  if (rightsValues.length) props.usage_rights = { type: 'string', enum: rightsValues, description: 'حقوق الاستخدام — من القائمة فقط.' };
  if (stateValues.length) props.production_state = { type: 'string', enum: stateValues, description: 'حالة الإنتاج — من القائمة فقط.' };

  const required = ['description', 'primary_category', 'asset_nature',
    ...(acqValues.length ? ['acquisition_source'] : []),
    ...(rightsValues.length ? ['usage_rights'] : []),
    ...(stateValues.length ? ['production_state'] : [])];
  const tool = {
    name: 'propose_metadata',
    description: 'Propose metadata for a real-estate file.',
    input_schema: { type: 'object' as const, properties: props, required },
  };
  const pcatMenu = menu(pcatRows);
  let prompt =
    `أنت تصنّف ملفاً عقارياً لشركة تطوير عقاري. استدعِ الأداة propose_metadata واملأ كل الحقول.\n` +
    `- النوع الرئيسي primary_category (إلزامي — قيمة واحدة فقط من القائمة): ${pcatMenu}.\n` +
    `  استدلّ بهذه القاعدة — الفيصل وجود نص أو شعار مركّب على الصورة، لا مدى إتقانها:\n` +
    `  • صورة بلا نص أو شعار مركّب (لقطة كاميرا أو رندر ثلاثي الأبعاد لمبنى أو غرفة) → raw_photo. الرندر النظيف صورة خام صالحة لإعادة الاستخدام، وطبيعته تُسجَّل في asset_nature = cgi_render.\n` +
    `  • صورة عليها عنوان أو شعار أو سعر أو دعوة للتواصل — إعلان مركّب جاهز للنشر → design.\n` +
    `  • رسم هندسي فيه أبعاد أو أسماء غرف أو رقم وحدة/فيلا أو اسم دور → unit_plan.\n` +
    `  • مستند أو كتيّب متعدد الصفحات → brochure. الصورة التي يتصدّر بها المشروع → hero_image.\n` +
    `  لا تخترع قيمة جديدة خارج القائمة.\n` +
    `- التصنيفات الفرعية المسموحة (استخدم القيمة الإنجليزية فقط): ${subjectMenu}.\n` +
    `- طبيعة الأصل asset_nature (إلزامي — القيمة الإنجليزية فقط): ${menu(natureRows)}.\n` +
    `  استدلّ: لقطة كاميرا حقيقية → real؛ رسم هندسي أو مخطط أو إنفوجرافيك → graphic_design؛ تصور ثلاثي الأبعاد لمبنى أو حيّز → cgi_render؛ مولّد بالذكاء الاصطناعي → ai_generated؛ لقطة شاشة → screenshot. «أصلي» تعني خرجت من كاميرا — المخطط ليس صورة.\n` +
    (acqValues.length ? `- مصدر الحصول (إلزامي — اختر الأقرب دائماً، لا تتركه فارغاً): ${menu(acqRows)}. استدلّ: تصميم/لقطة من أنظمتنا → internal؛ علامة أو شعار منافس → competitor؛ كتيّب أو رندر أو مخطط مطوّر → developer؛ صورة من عميل → client؛ مصدر عام/سوشيال بلا مالك واضح → public؛ إن لم يتّضح فاختر internal إن بدا من إنتاجنا وإلا unknown.\n` : '') +
    (stateValues.length ? `- حالة الإنتاج (إلزامي — اختر الأقرب دائماً): ${menu(stateRows)}. لقطة شاشة أو ملف غير مصقول → raw؛ تصميم/مخطط مصقول جاهز → final؛ عليه آثار تعديل بيني → edited؛ إن لم يتّضح فاختر raw.\n` : '') +
    (rightsValues.length ? `- حقوق الاستخدام (إلزامي — اختر الأقرب دائماً): ${menu(rightsRows)}. محتوى يبدو من إنتاجنا → approved؛ محتوى منافس أو عليه علامة طرف آخر → do_not_use؛ عند أي شكّ في الملكية → needs_review.\n` : '') +
    `- في detected_names: ضع أسماء المشاريع العقارية أو المطوّرين الظاهرة نصياً داخل الملف كما هي بالضبط (مثل «مينا 52»)، دون تخمين أو إضافة.\n` +
    `لا تخترع أي قيمة خارج القوائم. الحقول الإلزامية أعلاه يجب أن تحمل دائماً أقرب قيمة (لا تتركها فارغة). الوصف والعنوان والوسوم بالعربية.`;
  if (transcript) prompt += `\n\nنص الكلام في الملف (منسوخ آلياً):\n${transcript}`;
  if (kind === 'audio') prompt += `\n\n(هذا ملف صوتي — اعتمد على النص أعلاه.)`;
  return { prompt, props, tool, required, messages: [{ role: 'user' as const, content: [...blocks, { type: 'text' as const, text: prompt }] }] };
}
