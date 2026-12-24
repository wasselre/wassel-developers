// The windows behind "+", which stands on every HQ page: choose what to do, write it, link it to anything, send. The page being looked at is offered as
// the place, and can be changed.
import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { pr, BUILD, DISCUSS, PLAN, type Doc, type GoalDetail, type LiveState, type Product, type TalkDetail } from '../../../data/products';
import type { HqRoute } from '../routes';
import { DecisionForm, DocForm, FormWindow, GoalForm, NowForm, PlacePicker, ReadyForm, StartForm, type Subject } from './forms';
import { CHANGED, Row, Rows, useArea, useMay, useWords } from './parts';

type Kind = 'discussion' | 'idea' | 'goal' | 'problem' | 'document' | 'decision' | 'now' | 'ready';

/** Who sees "+": anyone who may do at least one of its actions. */
export const quickKeys = [DISCUSS, PLAN, BUILD];

export function QuickAction({ route, onClose }: { route: HqRoute; onClose: () => void }) {
  const { source, navigate, reloadTurn } = useArea();
  const { t } = useWords();
  const may = useMay();
  const [open, setOpen] = useState<'list' | Kind>('list');
  const [here, setHere] = useState<Subject>({});
  const [target, setTarget] = useState<{ goal?: GoalDetail; product?: Product } | null>(null);
  const actions: { kind: Kind; title: string; note: string; can: boolean }[] = [
    { kind: 'discussion', title: t('بدء نقاش', 'Start a discussion'), note: t('سؤال أو موضوع يحتاج رأي الفريق', 'A question or a topic for the team'), can: may(DISCUSS) },
    { kind: 'idea', title: t('إضافة فكرة', 'Add an idea'), note: t('قد تصير هدفاً لاحقاً', 'It may become a goal later'), can: may(DISCUSS) },
    { kind: 'problem', title: t('الإبلاغ عن مشكلة', 'Report a problem'), note: t('شيء لا يعمل كما يجب', 'Something does not work as it should'), can: may(DISCUSS) },
    { kind: 'goal', title: t('هدف جديد', 'New goal'), note: t('شيء نريد بناءه', 'Something we want to build'), can: may(PLAN) },
    { kind: 'document', title: t('رفع مستند', 'Upload a document'), note: t('ملف أو نص يُحفظ بنسخه', 'A file or a text, kept with its versions'), can: may(PLAN) || may(BUILD) },
    { kind: 'decision', title: t('حفظ قرار', 'Save a decision'), note: t('ما الذي قررناه', 'What we decided'), can: may(DISCUSS) },
    { kind: 'now', title: t('تحديث «الآن»', 'Update “Now”'), note: t('أين وصل منتج أو هدف', 'Where a product or a goal stands'), can: may(PLAN) || may(BUILD) },
    { kind: 'ready', title: t('إرسال للفحص', 'Send for checking'), note: t('هدف جاهز ليجربه غيرك', 'A goal ready for someone else to try'), can: may(BUILD) },
  ];
  const mine = actions.filter((a) => a.can);
  const placeOf = async (at: HqRoute): Promise<Subject> => {
    const named = async (kind: 'goal' | 'product', id: string): Promise<Subject> => {
      const live = await pr<LiveState>(source, 'live', { items: [{ kind, id }] });
      const it = live[id];
      return it ? { [kind === 'goal' ? 'goalId' : 'productId']: id, label: it.title ?? t(it.nameAr ?? '', it.nameEn ?? '') } : {};
    };
    if (at.name === 'goal') return named('goal', at.id);
    if (at.name === 'product') return named('product', at.id);
    if (at.name === 'discussion' || at.name === 'doc') {
      const it = await pr<TalkDetail | Doc>(source, at.name, { id: at.id });
      return it.goalId ? named('goal', it.goalId) : it.productId ? named('product', it.productId) : {};
    }
    return {};
  };
  // The page being looked at when "+" was pressed is the place offered; the person may choose another.
  useEffect(() => {
    let current = true;
    placeOf(route).then((place) => { if (current) setHere(place); }).catch(() => { /* the person chooses the place */ });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const close = onClose;
  const done = () => { reloadTurn(); window.dispatchEvent(new Event(CHANGED)); };
  return (
    <>
      {open === 'list' && (
        <Overlay open onClose={close} title={t('ماذا تريد أن تضيف؟', 'What do you want to add?')}>
          <Rows label={t('الإجراءات', 'Actions')}>{mine.map((a) => <li key={a.kind}><Row title={a.title} note={a.note} onClick={() => setOpen(a.kind)} /></li>)}</Rows>
        </Overlay>
      )}
      {(open === 'discussion' || open === 'idea' || open === 'problem') && <StartForm kind={open} subject={here} onClose={close} onSaved={(id) => { done(); navigate({ name: 'discussion', id }); }} />}
      {open === 'goal' && <GoalForm place={here.productId ? here : undefined} onClose={close} onSaved={(goal) => { done(); navigate({ name: 'goal', id: goal.id }); }} />}
      {open === 'document' && <DocForm subject={here} pickPlace onClose={close} onSaved={(doc) => { done(); navigate({ name: 'doc', id: doc.id }); }} />}
      {open === 'decision' && <DecisionForm subject={here} pickPlace onClose={close} onSaved={done} />}
      {(open === 'now' || open === 'ready') && !target && <Where kind={open} here={open === 'ready' && !here.goalId ? {} : here} onClose={close} onChosen={setTarget} />}
      {open === 'now' && target && <NowForm subject={target.goal ? { goalId: target.goal.id } : { productId: target.product!.id }} body={(target.goal ?? target.product)!.now?.body ?? ''} mine={(target.goal ?? target.product)!.answersNow} onClose={close} onSaved={done} />}
      {open === 'ready' && target?.goal && <ReadyForm goal={target.goal} onClose={close} onSaved={(goal) => { done(); navigate({ name: 'goal', id: goal.id }); }} />}
    </>
  );
}

/** What the next form writes about, read fresh so it opens on what is stored now. The window hands over, never closes. */
function Where({ kind, here, onClose, onChosen }: { kind: 'now' | 'ready'; here: Subject; onClose: () => void; onChosen: (target: { goal?: GoalDetail; product?: Product }) => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [chosen, setChosen] = useState<Subject | null>(null);
  const place = chosen ?? here;
  const next: { target?: { goal?: GoalDetail; product?: Product } } = {};
  return (
    <FormWindow title={kind === 'now' ? t('تحديث «الآن»', 'Update “Now”') : t('إرسال للفحص', 'Send for checking')} saveLabel={t('التالي', 'Next')} blocked={place.goalId || (kind === 'now' && place.productId) ? undefined : t('اختر أولاً', 'Choose first')}
      onClose={() => (next.target ? onChosen(next.target) : onClose())}
      save={async () => { next.target = place.goalId ? { goal: await pr<GoalDetail>(source, 'goal', { id: place.goalId }) } : { product: await pr<Product>(source, 'product', { id: place.productId }) }; }}>
      <PlacePicker label={kind === 'now' ? t('المنتج أو المنتج الفرعي أو الهدف', 'Product, subproduct or goal') : t('الهدف', 'Goal')} goalsOnly={kind === 'ready'} required value={place} onChange={setChosen} />
    </FormWindow>
  );
}
