import { useEffect, useRef, useState } from 'react';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { useHas } from '@/lib/access/useAccess';
import { uploadFile } from '@/lib/files/client';
import { privateFileUrl } from '@/lib/files/privateUrls';
import { CTA_PRESETS, EMPTY_BRAND, type BrandGoalChange, type BrandSettings, type CompanyFacts } from '@/lib/studioWriter/core';
import { supabase } from '@/lib/supabase';
import { marketingBrandDraft, marketingFailure, MarketingReadFeedback, useMarketingAction as useAct, useMarketingDraft, useMarketingFence, useMarketingRead, useMarketingWriterApi as useWriterApi } from '../MarketingFeedback';
import { MarketingPageHead } from '../MarketingPageHead';
import { MarketingButton, MarketingSaveBar } from '../StandardControls';
import { useStudio } from '../StudioWorkspace';
import type { BrandPart } from './brand/BrandCard';
import { BrandSample } from './brand/BrandSample';
import { colourCodeOk } from './brand/colourCode';
import { ColoursCard, LogoCard, TypeCard } from './brand/LookCards';
import { CompanyCard, CtasCard, GoalsCard, RulesCard } from './brand/VoiceCards';
import { useLoad } from './common';
import { studioAccountFrom, StudioColumns } from './pieces';
import './brand.css';

/** A new colour starts here until one is chosen. */
const NEW_COLOUR = '#000000';
/** Each card's own part of the brand, so a card can say that its words are not saved yet. */
const PARTS: Record<BrandPart, (b: BrandSettings) => unknown> = {
  logo: (b) => b.logo_file_id, colors: (b) => b.colors, type: (b) => b.fonts, company: (b) => [b.name_ar, b.name_en, b.website],
  rules: (b) => b.house_rules, goals: (b) => b.goals, ctas: (b) => b.ctas,
};

/**
 * Who the writer writes as. Anything left empty reads the company profile, then the
 * product's neutral defaults. Saving needs studio.brand; the database enforces it.
 */
export function BrandPage() {
  const s = useStudio();
  const api = useWriterApi();
  const canEdit = useHas("marketing", "studio.brand");
  const q = useLoad(async () => ({ brand: await api.brand(), company: await api.company() }));
  const { busy, run , bind, feedback, notice, resultFor } = useAct();
  const [acknowledgedBrand, setAcknowledgedBrand] = useState<BrandSettings | null>(null);
  const serverBrand = acknowledgedBrand && acknowledgedBrand.version > (q.data?.brand.version ?? 0) ? acknowledgedBrand : q.data?.brand ?? EMPTY_BRAND;
  const [b, setB, clearDraft] = useMarketingDraft<BrandSettings>('marketing-brand', serverBrand, {
    ready: Boolean(q.data), canEdit, version: `brand:${serverBrand.version}`, clean: (value) => marketingBrandDraft(value, serverBrand.version), serialize: ({ version: _version, ...editable }) => editable,
  });
  const company: CompanyFacts | null = q.data?.company ?? null;
  const logoRead = useMarketingRead(async () => b.logo_file_id && supabase ? (await privateFileUrl(supabase, b.logo_file_id)).url : '', [b.logo_file_id]);
  const logo = logoRead.data ?? '';
  const set = (patch: Partial<BrandSettings>) => setB((x) => ({ ...x, ...patch }));
  const ctas = b.ctas.length ? b.ctas : CTA_PRESETS;
  const goal = (key: BrandGoalChange["key"]) => b.goals.find((g) => g.key === key);
  const setGoal = (key: BrandGoalChange["key"], patch: Partial<BrandGoalChange>) => set({ goals: [...b.goals.filter((g) => g.key !== key), { key, on: goal(key)?.on ?? true, ...goal(key), ...patch }] });
  const undo = useOptionalUndo(), fence = useMarketingFence();
  const current = useRef({ b, canEdit, busy }); current.current = { b, canEdit, busy };
  const removeRow = (key: 'colors' | 'house_rules' | 'ctas', index: number) => {
    if (!canEdit || busy) return;
    const rows = key === 'ctas' ? ctas : b[key], next = rows.filter((_, i) => i !== index);
    set({ [key]: next });
    undo?.show({ message: s.text('أُزيل الصف من التغييرات.', 'Row removed from your changes.'), duration: 5000, undo: () => {
      const latest = current.current;
      if (!fence.current() || !latest.canEdit || latest.busy || latest.b.version !== b.version || JSON.stringify(latest.b[key]) !== JSON.stringify(next)) throw new Error(marketingFailure(s.ar, true));
      setB((value) => ({ ...value, [key]: rows }));
    } });
  };
  const now = marketingBrandDraft(b, 0), kept = marketingBrandDraft(serverBrand, 0);
  const dirty = JSON.stringify(now) !== JSON.stringify(kept);
  const changed = (part: BrandPart) => canEdit && JSON.stringify(PARTS[part](now)) !== JSON.stringify(PARTS[part](kept));
  // The cards that show their fields. Coming back to an unfinished edit opens its cards again; a save or a discard closes them.
  const [editing, setEditing] = useState<BrandPart[]>([]);
  const card = (part: BrandPart) => ({ b, set, canEdit, changed: changed(part), editing: editing.includes(part),
    onEdit: (open: boolean) => setEditing((parts) => [...parts.filter((other) => other !== part), ...(open ? [part] : [])]) });
  const reopened = useRef(false);
  useEffect(() => {
    if (!q.data || reopened.current) return;
    reopened.current = true;
    setEditing((Object.keys(PARTS) as BrandPart[]).filter(changed));
  });
  const phone = useNarrowScreen();
  const look = studioAccountFrom(b, company, s.ar, logo);
  const badColour = b.colors.some((c) => !colourCodeOk(c.hex));
  const stop = busy || !q.data || !dirty || badColour;
  const saveBar = canEdit && (
    <div className="br-save">
      <MarketingSaveBar>
        {notice}
        <MarketingButton disabled={busy || !dirty} onClick={() => { clearDraft(serverBrand); setEditing([]); }}>{s.text("تجاهل التغييرات", "Discard changes")}</MarketingButton>
        <MarketingButton className="app-btn primary" disabled={stop} disabledReason={badColour && !busy ? s.text("صحّح رمز اللون أولاً.", "Fix the colour code first.") : undefined} result={resultFor("studio/BrandPage.tsx:10058")} onClick={bind("studio/BrandPage.tsx:10058", async () => { const saved = await api.saveBrand(b); setAcknowledgedBrand(saved); clearDraft(saved); setEditing([]); }, s.text("حُفظت الهوية.", "Brand saved."), stop)} busy={Boolean(busy)}>{s.text("حفظ الهوية", "Save the brand")}</MarketingButton>
      </MarketingSaveBar>
    </div>
  );
  return (
    <>
      {/* Always there: a message put straight before the page's blocks leaves Chrome's self-measuring boxes without a size. */}
      <div className="br-said">{feedback}</div>
      <MarketingPageHead title={s.text("الهوية", "Brand")} help={s.text("اسم الشركة وألوانها وخطوطها وقواعدها. يكتب بها الكاتب، ولن يذكر غيرها.", "The company's name, colours, fonts and rules. The writer writes as this company and names no other.")} />
      <MarketingReadFeedback reads={[q, logoRead]} />
      {q.data && !q.denied && <fieldset className="marketing-form-fields br-page" disabled={busy}>
        <StudioColumns stickySide side={<BrandSample look={look} />} main={<>
          <div className="br-board">
            <LogoCard logo={logo} canEdit={canEdit} changed={changed('logo')} onFile={(file) => void run(async () => { const row = await uploadFile(file); set({ logo_file_id: row.id }); })} />
            <ColoursCard {...card('colors')} newHex={NEW_COLOUR} onRemove={(i) => removeRow('colors', i)} />
            <TypeCard {...card('type')} />
            <CompanyCard {...card('company')} company={company} />
            <RulesCard {...card('rules')} onRemove={(i) => removeRow('house_rules', i)} />
            <GoalsCard b={b} canEdit={canEdit} changed={changed('goals')} setGoal={setGoal} />
            <CtasCard {...card('ctas')} ctas={ctas} color={look.color} onRemove={(i) => removeRow('ctas', i)} />
          </div>
          {!phone && saveBar}
        </>} />
        {phone && saveBar}
      </fieldset>}
    </>
  );
}
