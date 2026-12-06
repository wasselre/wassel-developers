/**
 * «Read files with AI» (owner brief, 6 Dec 2026): any CSV or Excel file; the AI proposes which file column holds
 * each import field, the person checks or changes every choice from lists, and the rows then go to the original
 * preview task unchanged. The file stays in this tab: only its first rows go to the AI, and nothing is written
 * until the person records the preview and applies it there.
 */
import { createContext, useContext, useMemo, useRef, useState } from 'react';
import type { Row } from '@/lib/propertyManagement/api';
import { readerStep, ReaderStepError } from '@/lib/reader/api';
import { loadSheets, sheetPreview, type Grid } from '@/lib/reader/sheet';
import {
  columnSamples, dataRows, FIELD_GROUPS, FIELD_WORDS, fromAiAnswer, guessFromHeaders, importRows, mappingReady, setFieldColumn, sharedColumns,
  type Cycle, type FieldMatch, type IdType, type ImportAiAnswer, type ImportField, type ImportMapping,
} from '@/lib/propertyManagement/importAi';
import { IMPORT_COLUMNS } from '@/lib/propertyManagement/csv';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { FileInputLabel } from '@/components/ui/standard/FileAdder';
import { UploadProgress } from '@/components/ui/standard/FileList';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { StatusChip } from '@/components/ui/standard/Chips';
import { pmMay } from './designScope';
import { PmCard, usePmText } from './standardPm';
import './pmImportAi.css';

/** How the screen asks the AI: the project reader's route, metered and switched (api/projects-reader.ts, map_import). */
export interface PmImportAi { map: (preview: string, ar: boolean) => Promise<ImportAiAnswer> }
export const PmImportAiContext = createContext<PmImportAi>({ map: (preview, ar) => readerStep<ImportAiAnswer>({ action: 'map_import', preview }, ar) });

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = '.csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';
type AiState = 'asking' | 'done' | 'off' | 'failed';
interface Stage { file: File; sheets: Record<string, Grid>; mapping: ImportMapping; ai: AiState; aiMessage: string }

const CYCLES: [Cycle, string, string][] = [['monthly', 'شهري', 'Monthly'], ['quarterly', 'ربع سنوي', 'Quarterly'], ['semiannual', 'نصف سنوي', 'Every six months'], ['annual', 'سنوي', 'Yearly']];
const ID_TYPES: [IdType, string, string][] = [['national_id', 'هوية وطنية', 'National ID'], ['iqama', 'إقامة', 'Iqama'], ['passport', 'جواز سفر', 'Passport'],
  ['commercial_registration', 'سجل تجاري', 'Commercial registration'], ['other', 'أخرى', 'Other']];

export function PmImportAiTask({ onClose, onDone }: { onClose: () => void; onDone: (file: File, rows: Row[]) => void }) {
  const { t, isAr } = usePmText(), ai = useContext(PmImportAiContext), run = useRef(0);
  const [reading, setReading] = useState(false), [error, setError] = useState(''), [stage, setStage] = useState<Stage | null>(null);
  const rows = useMemo(() => stage ? importRows(stage.sheets, stage.mapping) : [], [stage]);

  const take = async (file: File) => {
    const id = ++run.current;
    setError(''); setStage(null); setReading(true);
    let sheets: Record<string, Grid>;
    try {
      if (file.size > MAX_BYTES) throw new Error('too_big');
      sheets = Object.fromEntries(Object.entries(await loadSheets(file)).filter(([, grid]) => grid.some((r) => r.some((c) => c.trim()))));
    } catch (reason) {
      if (id !== run.current) return;
      setReading(false);
      setError(String((reason as Error)?.message) === 'too_big' ? t('الملف أكبر من 10 ميغابايت. قسّمه وحاول مرة أخرى.', 'The file is over 10 MB. Split it and try again.')
        : t('تعذرت قراءة هذا الملف. احفظه بصيغة CSV أو XLSX وحاول مرة أخرى.', 'This file could not be read. Save it as CSV or XLSX and try again.'));
      return;
    }
    if (id !== run.current) return;
    setReading(false);
    if (!Object.keys(sheets).length) { setError(t('الملف فارغ.', 'The file is empty.')); return; }
    const guess = guessFromHeaders(sheets);
    if (!pmMay('pm.import.ai')) {
      setStage({ file, sheets, mapping: guess, ai: 'off', aiMessage: t('لا تملك صلاحية القراءة بالذكاء الاصطناعي، فطابِق الأعمدة بنفسك.', 'You do not have AI reading, so match the columns yourself.') });
      return;
    }
    setStage({ file, sheets, mapping: guess, ai: 'asking', aiMessage: '' });
    try {
      const answer = await ai.map(sheetPreview(file.name, sheets), isAr);
      if (id !== run.current) return;
      setStage((old) => old && old.file === file ? { ...old, mapping: fromAiAnswer(sheets, answer), ai: 'done' } : old);
    } catch (reason) {
      if (id !== run.current) return;
      const message = reason instanceof ReaderStepError ? reason.message : t('تعذرت مطابقة الأعمدة بالذكاء الاصطناعي.', 'The AI could not match the columns.');
      setStage((old) => old && old.file === file ? { ...old, ai: reason instanceof ReaderStepError && reason.stopsRun ? 'off' : 'failed', aiMessage: message } : old);
    }
  };

  const change = (next: ImportMapping) => setStage((old) => old && { ...old, mapping: next });
  const asking = stage?.ai === 'asking';
  const disabledReason = reading ? t('انتظر قراءة الملف.', 'Wait for the file to be read.')
    : !stage ? t('اختر ملفاً أولاً.', 'Choose a file first.')
      : asking ? t('انتظر مطابقة الذكاء الاصطناعي، أو طابِق بنفسك بعد انتهائها.', 'Wait for the AI’s matching to finish.')
        : !mappingReady(stage.mapping) ? t('اختر عمود اسم الوحدة أو رقمها.', 'Choose the column with the unit name or number.')
          : rows.length < 1 ? t('لا صفوف تحت صف العناوين.', 'There are no rows under the header row.')
            : rows.length > 2000 ? t('الملف أكثر من 2000 صف. قسّمه وحاول مرة أخرى.', 'The file has more than 2000 rows. Split it and try again.') : undefined;

  return <TaskPage title={t('قراءة ملف بالذكاء الاصطناعي', 'Read a file with AI')} onClose={onClose}
    primary={{ label: t('متابعة إلى المعاينة', 'Continue to the preview'), disabledReason, onClick: () => { if (stage && !disabledReason) onDone(stage.file, rows); } }}>
    <div className="pm-standard pm-ai-map">
      <p>{t('اختر أي ملف CSV أو Excel. يقترح الذكاء الاصطناعي العمود المناسب لكل حقل، وتراجع أنت كل اختيار. لا يُرسل إليه إلا أول صفوف الملف، ولا يُحفظ شيء قبل المعاينة والتطبيق.',
        'Choose any CSV or Excel file. The AI proposes the column for each field and you check every choice. Only the file’s first rows are sent to it, and nothing is saved before the preview and apply.')}</p>
      <FileInputLabel className="standard-button standard-button--secondary standard-file-button" ariaLabel={t('ملف CSV أو Excel', 'CSV or Excel file')} multiple={false} accept={ACCEPT}
        disabled={reading || asking}
        onAdd={(files) => { const file = files[0]; if (file && !reading && !asking) void take(file); }}>
        {stage ? t('اختيار ملف آخر', 'Choose another file') : t('اختيار ملف CSV أو Excel', 'Choose a CSV or Excel file')}
      </FileInputLabel>
      <p className="pm-standard__note">{t('CSV أو XLSX أو XLS · من صف واحد إلى 2000 صف', 'CSV, XLSX or XLS · 1–2000 rows')}</p>
      {reading && <UploadProgress label={t('جارٍ قراءة الملف', 'Reading the file')} />}
      {error && <RevealedFailureBanner placement="in-place" message={error} attempt={1} />}
      {stage && <MappingView stage={stage} rows={rows.length} onChange={change} />}
    </div>
  </TaskPage>;
}

function MappingView({ stage, rows, onChange }: { stage: Stage; rows: number; onChange: (mapping: ImportMapping) => void }) {
  const { t, isAr } = usePmText(), { sheets, mapping } = stage;
  const grid = sheets[mapping.sheet] ?? [];
  const header = (grid[mapping.header_row] ?? []).map((c) => String(c ?? '').trim());
  const width = Math.max(0, ...grid.slice(0, 40).map((r) => r.length));
  const columnLabel = (j: number) => t('العمود', 'Column') + ' ' + (j + 1) + (header[j] ? ' · ' + header[j] : '');
  const columns = [{ value: '', label: t('ليس في الملف', 'Not in the file') }, ...Array.from({ length: width }, (_, j) => ({ value: String(j), label: columnLabel(j) }))];
  const headerRows = grid.slice(0, 15).map((r, i) => ({ value: String(i), label: t('الصف', 'Row') + ' ' + (i + 1) + ' · ' + r.filter((c) => c.trim()).slice(0, 3).join(' · ') }));
  const matched = IMPORT_COLUMNS.filter((f) => mapping.fields[f].column !== null).length;
  const shared = sharedColumns(mapping);
  const word = (pairs: [string, string, string][], value: string) => pairs.find(([v]) => v === value)?.[isAr ? 1 : 2] ?? '';
  return <>
    <PmCard title={t('الملف المختار', 'Chosen file')}>
      <p><bdi>{stage.file.name}</bdi></p>
      {stage.ai === 'asking' && <UploadProgress label={t('يطابق الذكاء الاصطناعي الأعمدة', 'The AI is matching the columns')} />}
      {stage.ai === 'done' && <p className="pm-ai-map__status"><StatusChip tone="success">{t('طابقه الذكاء الاصطناعي', 'Matched by AI')}</StatusChip>{t('راجع كل اختيار قبل المتابعة.', 'Check every choice before you continue.')}</p>}
      {(stage.ai === 'off' || stage.ai === 'failed') && <RevealedFailureBanner placement="in-place" attempt={1}
        message={stage.aiMessage + ' ' + t('طابقنا الأعمدة من أسمائها فقط؛ راجع كل اختيار.', 'The columns were matched by their names only; check each one.')} />}
      {mapping.notes && <p className="pm-standard__note"><bdi>{mapping.notes}</bdi></p>}
      <p role="status">{t('الحقول المطابقة', 'Fields matched')}: <bdi>{matched}</bdi> / <bdi>{IMPORT_COLUMNS.length}</bdi> · {t('الصفوف', 'Rows')}: <bdi>{rows}</bdi>
        {!mappingReady(mapping) && <> · <span className="pm-ai-map__missing">{t('اسم الوحدة يحتاج عموداً', 'The unit name still needs a column')}</span></>}</p>
      {Object.keys(sheets).length > 1 && <SearchPicker label={t('الورقة', 'Sheet')} noRecent value={mapping.sheet}
        options={Object.keys(sheets).map((name) => ({ value: name, label: name }))} onChange={(name) => onChange(guessFromHeaders(sheets, name))} />}
      <SearchPicker label={t('صف العناوين', 'Header row')} noRecent value={String(mapping.header_row)} options={headerRows}
        onChange={(value) => onChange({ ...guessFromHeaders(sheets, mapping.sheet, Number(value)), cycles: mapping.cycles, idTypes: mapping.idTypes, date_order: mapping.date_order, notes: mapping.notes })} />
      {shared.length > 0 && <p className="pm-standard__note">{t('عمود واحد مختار لأكثر من حقل', 'One column is chosen for more than one field')}: <bdi>{shared.map(columnLabel).join(' · ')}</bdi></p>}
    </PmCard>
    {FIELD_GROUPS.map((group) => <PmCard key={group.key} title={t(group.ar, group.en)}>
      <ul className="pm-ai-map__fields">
        {group.fields.map((field) => <FieldRow key={field} field={field} match={mapping.fields[field]} options={columns}
          samples={columnSamples(sheets, mapping, mapping.fields[field].column)} onChange={(column) => onChange(setFieldColumn(sheets, mapping, field, column))} />)}
      </ul>
    </PmCard>)}
    {(Object.keys(mapping.cycles).length > 0 || Object.keys(mapping.idTypes).length > 0) && <PmCard title={t('معاني القيم', 'What the values mean')}>
      <ul className="pm-ai-map__fields">
        {Object.entries(mapping.cycles).map(([printed, meaning]) => <li key={'c' + printed} className="pm-ai-map__field">
          <SearchPicker label={t('دورة السداد', 'Payment cycle') + ': ' + printed} noRecent value={meaning}
            options={[{ value: '', label: t('غير معروفة', 'Unknown') }, ...CYCLES.map(([value]) => ({ value, label: word(CYCLES, value) }))]}
            onChange={(value) => onChange({ ...mapping, cycles: { ...mapping.cycles, [printed]: value as Cycle | '' } })} />
        </li>)}
        {Object.entries(mapping.idTypes).map(([printed, meaning]) => <li key={'i' + printed} className="pm-ai-map__field">
          <SearchPicker label={t('نوع الهوية', 'ID type') + ': ' + printed} noRecent value={meaning}
            options={[{ value: '', label: t('غير معروف', 'Unknown') }, ...ID_TYPES.map(([value]) => ({ value, label: word(ID_TYPES, value) }))]}
            onChange={(value) => onChange({ ...mapping, idTypes: { ...mapping.idTypes, [printed]: value as IdType | '' } })} />
        </li>)}
      </ul>
    </PmCard>}
    {dataRows(sheets, mapping).length > rows && <p className="pm-standard__note">{t('تُترك الصفوف التي لا تحمل أي حقل مطابق.', 'Rows that hold no matched field are left out.')}</p>}
  </>;
}

function FieldRow({ field, match, options, samples, onChange }: { field: ImportField; match: FieldMatch; options: { value: string; label: string }[]; samples: string[]; onChange: (column: number | null) => void }) {
  const { t, isAr } = usePmText();
  const chip = match.column === null ? null
    : match.source === 'person' ? <StatusChip tone="quiet">{t('اخترته أنت', 'Set by you')}</StatusChip>
      : match.source === 'header' ? <StatusChip tone="quiet">{t('من اسم العمود', 'From the column name')}</StatusChip>
        : <StatusChip tone={match.confidence === 'high' ? 'success' : 'sand'}>{match.confidence === 'high' ? t('ثقة عالية', 'High confidence') : match.confidence === 'medium' ? t('ثقة متوسطة', 'Medium confidence') : t('ثقة منخفضة', 'Low confidence')}</StatusChip>;
  return <li className="pm-ai-map__field">
    <SearchPicker label={FIELD_WORDS[field][isAr ? 0 : 1]} noRecent options={options} value={match.column === null ? '' : String(match.column)}
      onChange={(value) => onChange(value === '' ? null : Number(value))} />
    {match.column !== null && <p className="pm-ai-map__meta">{chip}{samples.length > 0 && <span className="pm-ai-map__samples">{t('مثل', 'e.g.')} <bdi>{samples.join(' · ')}</bdi></span>}</p>}
  </li>;
}
