-- Approved starter writing profiles.
--
-- A new company has no past posts to learn from, so it would have no way of
-- writing on its first day. These five ship with the product: general ways of
-- writing a real-estate post, written for this purpose and holding no company's
-- name, project, price or slogan. They carry no example posts. A company keeps
-- them, edits them (each edit is a new version it approves again) or archives
-- them once it has learned its own.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE _starter(spec jsonb) ON COMMIT DROP;
INSERT INTO _starter(spec) VALUES
($spec${
  "name_en": "Feature list", "name_ar": "قائمة مزايا",
  "description_en": "A short headline, then the project's features as a clear list. Reads fast and suits a project with plenty to show.",
  "description_ar": "عنوان قصير ثم مزايا المشروع في قائمة واضحة. يُقرأ بسرعة ويناسب مشروعًا لديه الكثير ليعرضه.",
  "job": {
    "goals_suited": ["design", "space", "lifestyle", "introduce"],
    "goal_notes": [
      {"goal": "design", "note": "The list names finishes and design details the facts hold; the headline says what they add up to.", "note_ar": "تذكر القائمة التشطيبات وتفاصيل التصميم الموجودة في المعلومات، ويقول العنوان ما تعنيه معًا."},
      {"goal": "space", "note": "The list carries unit types, rooms and areas; never move a number between unit types.", "note_ar": "تحمل القائمة أنواع الوحدات والغرف والمساحات، ولا يُنقل رقم من نوع إلى آخر."},
      {"goal": "lifestyle", "note": "The headline carries the feeling; the list is the proof.", "note_ar": "يحمل العنوان الإحساس، والقائمة هي الدليل."},
      {"goal": "introduce", "note": "The headline says what the project is; the list gives the three strongest reasons to look.", "note_ar": "يقول العنوان ما هو المشروع، وتعطي القائمة أقوى ثلاثة أسباب للنظر فيه."}
    ],
    "default_cta": "اطلب التفاصيل"
  },
  "design": {
    "guide": "VOICE: Saudi-friendly Modern Standard Arabic, second person, warm and direct.\nHEADLINES: one idea in at most six words. A noun phrase or a short promise the facts support, never a question.\nLINES: each feature line is one fact, starting with the thing itself, with no verbs where a noun will do.\nNUMBERS: write a number only when it is a fact; keep the unit next to it.\nWORDS THEY USE: plain names of rooms, finishes and services.\nWHAT THEY NEVER DO: repeat the headline in a line, stack adjectives, or list a feature the facts do not hold.",
    "guide_ar": "الأسلوب: عربية فصيحة قريبة من السعودي، بصيغة المخاطب، دافئة ومباشرة.\nالعناوين: فكرة واحدة في ست كلمات على الأكثر. عبارة اسمية أو وعد قصير تدعمه المعلومات، لا سؤال.\nالأسطر: كل سطر معلومة واحدة تبدأ بالشيء نفسه، بلا أفعال حين يكفي الاسم.\nالأرقام: لا يُكتب رقم إلا إن كان معلومة، وتبقى الوحدة بجانبه.\nالكلمات المستخدمة: أسماء واضحة للغرف والتشطيبات والخدمات.\nما لا يفعلونه: تكرار العنوان في سطر، أو تكديس الصفات، أو ذكر ميزة لا تقولها المعلومات.",
    "pieces": [
      {"key": "headline", "label_en": "Headline", "label_ar": "العنوان", "what": "One idea that frames the list.", "what_ar": "فكرة واحدة تمهّد للقائمة.", "count_min": 1, "count_max": 1, "words_max": 6, "required": true, "patterns": ["بيتك في [حي]", "كل ما تحتاجه في مكان واحد"]},
      {"key": "features", "label_en": "Feature lines", "label_ar": "أسطر المزايا", "what": "The project's strongest features, one per line.", "what_ar": "أقوى مزايا المشروع، ميزة في كل سطر.", "count_min": 3, "count_max": 5, "words_max": 5, "required": true, "patterns": ["[نوع الوحدة] بـ[رقم] غرف", "مواقف خاصة", "قرب [معلم]"]}
    ]
  },
  "caption": {
    "guide": "VOICE: the same warm voice.\nHOW IT OPENS: one line naming the project and what it offers.\nWHAT FOLLOWS: two or three short lines that add what the design left out.\nHOW IT ENDS: where the project stands, then a plain invitation.",
    "guide_ar": "الأسلوب: الأسلوب الدافئ نفسه.\nكيف يبدأ: سطر يذكر المشروع وما يقدمه.\nما يتبع ذلك: سطران أو ثلاثة قصيرة تضيف ما لم يقله التصميم.\nكيف ينتهي: حالة المشروع ثم دعوة بسيطة.",
    "lines_min": 3, "lines_max": 6, "chars_max": 500, "emojis_max": 2,
    "patterns": ["في [مشروع]، [ميزة] و[ميزة] في مكان واحد.", "راسلنا لمعرفة التفاصيل."]
  },
  "extra_rules": ["A feature line never exceeds five words."],
  "extra_rules_ar": {"A feature line never exceeds five words.": "سطر الميزة لا يتجاوز خمس كلمات."},
  "examples": []
}$spec$::jsonb),
($spec${
  "name_en": "Location and nearby", "name_ar": "الموقع والقرب",
  "description_en": "Sells the place: what is near and how daily life runs from here. Needs landmarks or drive times in the facts.",
  "description_ar": "يبيع المكان: ما حوله وكيف تسير الحياة اليومية منه. يحتاج إلى معالم أو أوقات قيادة في المعلومات.",
  "job": {
    "goals_suited": ["location", "lifestyle", "introduce"],
    "goal_notes": [
      {"goal": "location", "note": "Every nearby line names a real place from the facts; minutes appear only when a time fact exists.", "note_ar": "كل سطر قرب يذكر مكانًا حقيقيًا من المعلومات، ولا تظهر الدقائق إلا مع معلومة وقت."},
      {"goal": "lifestyle", "note": "Say what the closeness gives the family, then name the place.", "note_ar": "قل ما يعطيه القرب للعائلة ثم اذكر المكان."},
      {"goal": "introduce", "note": "Open with the district, then what makes it worth living in.", "note_ar": "ابدأ بالحي ثم ما يجعله مكانًا يستحق السكن."}
    ],
    "default_cta": "اكتشف المشروع"
  },
  "design": {
    "guide": "VOICE: calm and concrete, second person.\nHEADLINES: the district or the daily benefit, at most six words.\nLINES: each line is one place from the facts, with its time or distance only when the facts hold it.\nNUMBERS: minutes and kilometres exactly as the facts state them.\nWORDS THEY USE: the names of roads, stations and landmarks.\nWHAT THEY NEVER DO: invent a landmark, or say near without naming what is near.",
    "guide_ar": "الأسلوب: هادئ ومحدد، بصيغة المخاطب.\nالعناوين: الحي أو الفائدة اليومية، ست كلمات على الأكثر.\nالأسطر: كل سطر مكان واحد من المعلومات، مع الوقت أو المسافة فقط إن وُجدا.\nالأرقام: الدقائق والكيلومترات كما وردت في المعلومات.\nالكلمات المستخدمة: أسماء الطرق والمحطات والمعالم.\nما لا يفعلونه: اختراع معلم، أو قول «قريب» دون ذكر ما هو قريب منه.",
    "pieces": [
      {"key": "headline", "label_en": "Headline", "label_ar": "العنوان", "what": "The place or the daily benefit.", "what_ar": "المكان أو الفائدة اليومية.", "count_min": 1, "count_max": 1, "words_max": 6, "required": true, "patterns": ["في قلب [حي]", "كل شيء قريب منك"]},
      {"key": "nearby", "label_en": "Nearby lines", "label_ar": "أسطر القرب", "what": "Real places near the project.", "what_ar": "أماكن حقيقية قريبة من المشروع.", "count_min": 2, "count_max": 4, "words_max": 6, "required": true, "patterns": ["[رقم] دقائق إلى [معلم]", "بجوار [معلم]"]}
    ]
  },
  "caption": {
    "guide": "VOICE: calm and concrete.\nHOW IT OPENS: the district and why it matters in daily life.\nWHAT FOLLOWS: one or two places from the facts.\nHOW IT ENDS: where the project stands, then a plain invitation.",
    "guide_ar": "الأسلوب: هادئ ومحدد.\nكيف يبدأ: الحي ولماذا يهم في الحياة اليومية.\nما يتبع ذلك: مكان أو مكانان من المعلومات.\nكيف ينتهي: حالة المشروع ثم دعوة بسيطة.",
    "lines_min": 2, "lines_max": 5, "chars_max": 450, "emojis_max": 2,
    "patterns": ["[مشروع] في [حي]، قريب من [معلم].", "اكتشف الموقع معنا."]
  },
  "extra_rules": ["Leave the nearby lines empty and say so in gap when the facts name no place."],
  "extra_rules_ar": {"Leave the nearby lines empty and say so in gap when the facts name no place.": "اترك أسطر القرب فارغة واذكر ذلك في الملاحظة إن لم تذكر المعلومات أي مكان."},
  "examples": []
}$spec$::jsonb),
($spec${
  "name_en": "Project spec ad", "name_ar": "إعلان مواصفات",
  "description_en": "The numbers up front: unit types, areas, the starting price and the payment terms, laid out so a buyer can decide to ask.",
  "description_ar": "الأرقام أولًا: أنواع الوحدات والمساحات وسعر البداية وشروط الدفع، مرتبة ليقرر المشتري أن يسأل.",
  "job": {
    "goals_suited": ["price", "space", "payment", "status", "investment"],
    "goal_notes": [
      {"goal": "price", "note": "The price line leads, using the starting price of available units only.", "note_ar": "يتقدم سطر السعر، بسعر بداية الوحدات المتاحة فقط."},
      {"goal": "space", "note": "Lead with unit types and areas per type; never move a number between types.", "note_ar": "ابدأ بأنواع الوحدات ومساحاتها لكل نوع، ولا تنقل رقمًا بين الأنواع."},
      {"goal": "payment", "note": "The spec lines carry the payment plan exactly as the facts state it.", "note_ar": "تحمل الأسطر خطة الدفع كما وردت في المعلومات."},
      {"goal": "status", "note": "The headline says ready or off-plan; a delivery date stays expected.", "note_ar": "يقول العنوان جاهز أو على الخارطة، ويبقى موعد التسليم متوقعًا."},
      {"goal": "investment", "note": "State ownership facts only: never a return, a rent or a price rise.", "note_ar": "اذكر معلومات التملك فقط، دون عائد أو إيجار أو ارتفاع سعر."}
    ],
    "default_cta": "اطلب التفاصيل"
  },
  "design": {
    "guide": "VOICE: factual and confident, no decoration.\nHEADLINES: the project's main offer in at most six words.\nLINES: one fact per line, ordered from what a buyer asks first: type, area, rooms, price, payment.\nNUMBERS: exact, with the unit; prices written with the currency in the facts.\nWORDS THEY USE: «تبدأ من», «مساحات من», «غرف نوم».\nWHAT THEY NEVER DO: round a number, add a discount, or show a price for units that are not available.",
    "guide_ar": "الأسلوب: واقعي وواثق بلا زخرفة.\nالعناوين: العرض الرئيسي للمشروع في ست كلمات على الأكثر.\nالأسطر: معلومة في كل سطر، بالترتيب الذي يسأل به المشتري: النوع، المساحة، الغرف، السعر، الدفع.\nالأرقام: دقيقة مع وحدتها، والأسعار بالعملة الواردة في المعلومات.\nالكلمات المستخدمة: «تبدأ من»، «مساحات من»، «غرف نوم».\nما لا يفعلونه: تقريب رقم، أو إضافة خصم، أو عرض سعر لوحدات غير متاحة.",
    "pieces": [
      {"key": "headline", "label_en": "Headline", "label_ar": "العنوان", "what": "The main offer.", "what_ar": "العرض الرئيسي.", "count_min": 1, "count_max": 1, "words_max": 6, "required": true, "patterns": ["[نوع الوحدة] في [حي]", "[نوع الوحدة] جاهزة للسكن"]},
      {"key": "specs", "label_en": "Spec lines", "label_ar": "أسطر المواصفات", "what": "Unit types, areas, rooms and payment, one fact per line.", "what_ar": "أنواع الوحدات والمساحات والغرف والدفع، معلومة في كل سطر.", "count_min": 3, "count_max": 6, "words_max": 6, "required": true, "patterns": ["مساحات من [رقم] م²", "[رقم] غرف نوم", "دفعة أولى [رقم]٪"]},
      {"key": "price_line", "label_en": "Price line", "label_ar": "سطر السعر", "what": "The starting price of the available units, when the facts have it.", "what_ar": "سعر بداية الوحدات المتاحة إن وُجد في المعلومات.", "count_min": 0, "count_max": 1, "words_max": 7, "required": false, "patterns": ["تبدأ الأسعار من [رقم]"]}
    ]
  },
  "caption": {
    "guide": "VOICE: factual and warm.\nHOW IT OPENS: the project and its unit types.\nWHAT FOLLOWS: the numbers the design carried, in a sentence or two, and one thing the design left out.\nHOW IT ENDS: where the project stands, then a plain invitation.",
    "guide_ar": "الأسلوب: واقعي ودافئ.\nكيف يبدأ: المشروع وأنواع وحداته.\nما يتبع ذلك: الأرقام التي حملها التصميم في جملة أو جملتين، وشيء لم يقله التصميم.\nكيف ينتهي: حالة المشروع ثم دعوة بسيطة.",
    "lines_min": 3, "lines_max": 7, "chars_max": 600, "emojis_max": 1,
    "patterns": ["[مشروع]: [نوع الوحدة] بمساحات من [رقم] م².", "اطلب التفاصيل الكاملة."]
  },
  "extra_rules": ["Every number on the design is cited in claims."],
  "extra_rules_ar": {"Every number on the design is cited in claims.": "كل رقم على التصميم يُذكر مصدره في الإثباتات."},
  "examples": []
}$spec$::jsonb),
($spec${
  "name_en": "Project slogan", "name_ar": "شعار المشروع",
  "description_en": "One strong line on the design and little else. Builds recognition for a project; the caption carries the detail.",
  "description_ar": "سطر قوي واحد على التصميم وقليل غيره. يبني معرفة المشروع، ويحمل الكابشن التفاصيل.",
  "job": {
    "goals_suited": ["introduce", "lifestyle", "design"],
    "goal_notes": [
      {"goal": "introduce", "note": "The slogan says what kind of place this is; the caption names it and says where.", "note_ar": "يقول الشعار أي نوع من الأماكن هذا، ويذكر الكابشن اسمه ومكانه."},
      {"goal": "lifestyle", "note": "The slogan is a feeling the facts can stand behind.", "note_ar": "الشعار إحساس تسنده المعلومات."},
      {"goal": "design", "note": "The slogan points at the look; the caption gives one or two details.", "note_ar": "يشير الشعار إلى الشكل، ويعطي الكابشن تفصيلًا أو تفصيلين."}
    ],
    "default_cta": "اكتشف المشروع"
  },
  "design": {
    "guide": "VOICE: short, memorable, a little poetic, never vague.\nHEADLINES: at most six words, one image or feeling.\nLINES: an optional second line that grounds the slogan in a fact.\nNUMBERS: none on the slogan.\nWHAT THEY NEVER DO: use a superlative, copy a slogan from an example, or promise what the facts do not show.",
    "guide_ar": "الأسلوب: قصير يُحفظ، فيه شيء من الشعر، ولا غموض فيه.\nالعناوين: ست كلمات على الأكثر، صورة أو إحساس واحد.\nالأسطر: سطر ثانٍ اختياري يربط الشعار بمعلومة.\nالأرقام: لا أرقام في الشعار.\nما لا يفعلونه: صيغ التفضيل، أو نسخ شعار من مثال، أو وعد لا تظهره المعلومات.",
    "pieces": [
      {"key": "slogan", "label_en": "Slogan", "label_ar": "الشعار", "what": "The one line people should remember.", "what_ar": "السطر الذي يبقى في الذاكرة.", "count_min": 1, "count_max": 1, "words_max": 6, "required": true, "patterns": ["حيث تبدأ [فكرة]", "[فكرة] تستحقها عائلتك"]},
      {"key": "sub_line", "label_en": "Second line", "label_ar": "السطر الثاني", "what": "One fact that grounds the slogan.", "what_ar": "معلومة تربط الشعار بالواقع.", "count_min": 0, "count_max": 1, "words_max": 8, "required": false, "patterns": ["[نوع الوحدة] في [حي]"]}
    ]
  },
  "caption": {
    "guide": "VOICE: warm and unhurried.\nHOW IT OPENS: picks up the slogan's idea in plain words.\nWHAT FOLLOWS: what the project is and where.\nHOW IT ENDS: where the project stands, then a plain invitation.",
    "guide_ar": "الأسلوب: دافئ وهادئ.\nكيف يبدأ: يلتقط فكرة الشعار بكلمات بسيطة.\nما يتبع ذلك: ما هو المشروع وأين.\nكيف ينتهي: حالة المشروع ثم دعوة بسيطة.",
    "lines_min": 2, "lines_max": 5, "chars_max": 400, "emojis_max": 2,
    "patterns": ["[مشروع] في [حي].", "تعرّف عليه أكثر."]
  },
  "extra_rules": ["The slogan holds no number."],
  "extra_rules_ar": {"The slogan holds no number.": "لا رقم في الشعار."},
  "examples": []
}$spec$::jsonb),
($spec${
  "name_en": "Family message", "name_ar": "رسالة عائلية",
  "description_en": "Speaks to a family about the life inside the home, with one or two facts as proof.",
  "description_ar": "يخاطب العائلة عن الحياة داخل البيت، مع معلومة أو اثنتين كدليل.",
  "job": {
    "goals_suited": ["lifestyle", "space", "design"],
    "goal_notes": [
      {"goal": "lifestyle", "note": "Mood first: a moment at home, then one fact that makes it true.", "note_ar": "الإحساس أولًا: لحظة في البيت ثم معلومة تجعلها حقيقية."},
      {"goal": "space", "note": "Rooms become moments: a room for each child, a majlis for guests, only when the facts hold them.", "note_ar": "تتحول الغرف إلى لحظات: غرفة لكل طفل، مجلس للضيوف، إن كانت في المعلومات."},
      {"goal": "design", "note": "The look is felt through how the family uses it.", "note_ar": "يُحَس الشكل من طريقة استخدام العائلة له."}
    ],
    "default_cta": "احجز زيارتك"
  },
  "design": {
    "guide": "VOICE: warm, second person, speaks to the parents.\nHEADLINES: a moment or a wish in at most seven words.\nLINES: one short message that ties the moment to the home.\nNUMBERS: rarely, and only rooms or areas from the facts.\nWHAT THEY NEVER DO: exaggerate, name a family, or promise a way of life the facts cannot show.",
    "guide_ar": "الأسلوب: دافئ بصيغة المخاطب، يخاطب الوالدين.\nالعناوين: لحظة أو أمنية في سبع كلمات على الأكثر.\nالأسطر: رسالة قصيرة تربط اللحظة بالبيت.\nالأرقام: نادرًا، وفقط الغرف أو المساحات من المعلومات.\nما لا يفعلونه: المبالغة، أو ذكر اسم عائلة، أو وعد بحياة لا تظهرها المعلومات.",
    "pieces": [
      {"key": "headline", "label_en": "Headline", "label_ar": "العنوان", "what": "A moment or a wish.", "what_ar": "لحظة أو أمنية.", "count_min": 1, "count_max": 1, "words_max": 7, "required": true, "patterns": ["مساحة تجمع عائلتك", "بيت يكبر معكم"]},
      {"key": "message", "label_en": "Message", "label_ar": "الرسالة", "what": "One short line that ties the moment to the home.", "what_ar": "سطر قصير يربط اللحظة بالبيت.", "count_min": 0, "count_max": 1, "words_max": 10, "required": false, "patterns": ["[نوع الوحدة] صُممت لراحة عائلتك"]}
    ]
  },
  "caption": {
    "guide": "VOICE: warm and close.\nHOW IT OPENS: speaks to the family directly.\nWHAT FOLLOWS: what in the home makes that possible, from the facts.\nHOW IT ENDS: where the project stands, then a plain invitation to visit.",
    "guide_ar": "الأسلوب: دافئ وقريب.\nكيف يبدأ: يخاطب العائلة مباشرة.\nما يتبع ذلك: ما في البيت يجعل ذلك ممكنًا، من المعلومات.\nكيف ينتهي: حالة المشروع ثم دعوة بسيطة للزيارة.",
    "lines_min": 2, "lines_max": 5, "chars_max": 450, "emojis_max": 2,
    "patterns": ["لعائلتك مكان يليق بها.", "احجز زيارتك."]
  },
  "extra_rules": ["Never name a person or a family."],
  "extra_rules_ar": {"Never name a person or a family.": "لا تذكر اسم شخص أو عائلة."},
  "examples": []
}$spec$::jsonb);

WITH made AS (
  INSERT INTO public.mos_writing_profiles(origin, name_ar, name_en, status, current_version, approved_version, approved_at)
  SELECT 'starter', spec->>'name_ar', spec->>'name_en', 'approved', 1, 1, now() FROM _starter
  RETURNING id, name_en
)
INSERT INTO public.mos_writing_profile_versions(profile_id, version, spec, source, built_from)
SELECT m.id, 1, s.spec, 'starter', '{"starter": true}'::jsonb
  FROM made m JOIN _starter s ON s.spec->>'name_en' = m.name_en;

COMMIT;
