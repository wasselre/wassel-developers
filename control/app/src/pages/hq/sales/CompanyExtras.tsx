// The company page's second part (owner, 14 Dec 2026): where the company is (country → region → city → district and
// the office's exact point), what it is worth, its files, and the voice notes in its contacts log.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, ExternalLink, LocateFixed, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { MoneyField, TextField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { FileList } from '@/components/ui/standard/FileList';
import type { StandardFile } from '@/components/ui/standard/files';
import { money } from '@/components/ui/standard/format';
import { readMapsPoint } from '@/lib/urlUtils';
import { HqRefusal, type HqSource } from '../../../data/hq';
import {
  deleteSalesFile, expandMapsLink, loadGeo, salesFileUrl, saveProspect, setActivityOutcome, transcribeVoice, uploadSalesFile,
  type GeoLevel, type GeoPlace, type SalesActivity, type SalesDetail, type SalesFile,
} from '../../../data/sales';
import type { Language } from '../../../i18n';
import { refusalMessage } from '../ui';
import { clock } from '../VoiceRecorder';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { Card, EditActions, Pairs, linkClass, personWords, useSalesWords, whenWords } from './salesUi';
import type { SalesWords } from './salesText';

type Failure = (error: unknown) => void;

/** A place's name in the screen's language (Arabic when it has no English). */
export const placeName = (ar: string | null | undefined, en: string | null | undefined, language: Language) =>
  (language === 'en' ? en || ar : ar || en) ?? '';

/** The places of one level under a parent, loaded once per page; empty until loaded or without a parent. */
export function useGeo(source: HqSource, level: GeoLevel, parent: string | null, needsParent = true) {
  const [items, setItems] = useState<GeoPlace[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    if (needsParent && !parent) { setItems([]); return () => { live = false; }; }
    setItems(null);
    loadGeo(source, level, parent).then((found) => { if (live) setItems(found); }, () => { if (live) { setItems([]); setFailed(true); } });
    return () => { live = false; };
  }, [source, level, parent, needsParent]);
  return { items: items ?? [], loading: items === null, failed };
}

/** Google Maps at a point: an ordinary link, no key and no map service. */
export const mapsLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;
const coords = (lat: number, lng: number) => `${Number(lat).toFixed(6).replace(/\.?0+$/, '')}, ${Number(lng).toFixed(6).replace(/\.?0+$/, '')}`;

type PlaceDraft = { countryId: string; regionId: string; cityId: string; districtId: string; link: string; lat: string; lng: string };

function coordProblem(value: string, limit: number): boolean {
  if (!value.trim()) return false;
  const n = Number(value.trim());
  return !Number.isFinite(n) || Math.abs(n) > limit;
}

// ---------------------------------------------------------------------------------------------------------------

export function LocationCard({ source, detail, canManage, onSaved, onFailure, onShowOnMap }: {
  source: HqSource; detail: SalesDetail; canManage: boolean; onSaved: () => void; onFailure: Failure;
  /** «عرض على الخريطة»: the sales map with this company's pin open. */
  onShowOnMap?: () => void;
}) {
  const { language, w } = useSalesWords();
  const { prospect, location } = detail;
  const [draft, setDraft] = useState<PlaceDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [copied, setCopied] = useState(false);
  const hasOffice = prospect.officeLat !== null && prospect.officeLng !== null;
  const hasPlace = Boolean(location.countryId || location.cityId);

  // BW-3: a company with no place yet starts from what its research city text reads as (region and city).
  const start = location.countryId || location.regionId || location.cityId || location.districtId ? location : { ...location, ...(location.suggested ?? {}) };
  const startEdit = () => setDraft({
    countryId: start.countryId ?? '', regionId: start.regionId ?? '', cityId: start.cityId ?? '', districtId: location.districtId ?? '',
    link: prospect.officeMapsUrl ?? '', lat: prospect.officeLat === null ? '' : String(prospect.officeLat), lng: prospect.officeLng === null ? '' : String(prospect.officeLng),
  });

  const copy = async () => {
    if (!hasOffice) return;
    try {
      await navigator.clipboard?.writeText(coords(prospect.officeLat!, prospect.officeLng!));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // A browser that refuses the clipboard: the coordinates stay visible to copy by hand.
    }
  };

  const save = async (next: PlaceDraft) => {
    setBusy(true);
    try {
      const point = readMapsPoint(next.link);
      await saveProspect(source, prospect.id, {
        countryId: next.countryId || null, regionId: next.regionId || null, cityId: next.cityId || null, districtId: next.districtId || null,
        officeLat: next.lat.trim() ? Number(next.lat) : null, officeLng: next.lng.trim() ? Number(next.lng) : null,
        officeMapsUrl: next.link.trim() && point.kind === 'point' && /^https?:\/\//i.test(next.link.trim()) ? next.link.trim().slice(0, 600) : null,
      });
      setDraft(null);
      setDone(true);
      onSaved();
    } catch (error) {
      onFailure(error);
    } finally {
      setBusy(false);
    }
  };

  const view = !hasPlace && !hasOffice && !prospect.city ? (
    <EmptyLine message={w.noLocation} action={canManage ? { label: w.setLocation, onClick: startEdit } : undefined} />
  ) : (
    <div className="flex flex-col gap-4">
      <Pairs items={[
        { label: w.cityPick, value: location.cityId ? <bdi>{placeName(location.cityAr, location.cityEn, language)}</bdi>
          : prospect.city ? <span className="text-brand-earth"><bdi>{w.typedCity(prospect.city)}</bdi></span> : null },
        { label: w.district, value: location.districtId ? <bdi>{placeName(location.districtAr, location.districtEn, language)}</bdi> : null },
        { label: w.region, value: location.regionId ? <bdi>{placeName(location.regionAr, location.regionEn, language)}</bdi> : null },
        { label: w.country, value: location.countryId ? <bdi>{placeName(location.countryAr, location.countryEn, language)}</bdi> : null },
      ]} />
      <div className="flex flex-col gap-2">
        <p className="text-sm font-bold leading-6 text-brand-earth">{w.office}</p>
        {hasOffice ? (
          <>
            <p className="text-base text-brand-shade"><bdi dir="ltr" className="tabular-nums">{coords(prospect.officeLat!, prospect.officeLng!)}</bdi></p>
            <div className="flex flex-wrap gap-2">
              <a className={`inline-flex min-h-11 items-center gap-1 text-base ${linkClass}`} href={mapsLink(prospect.officeLat!, prospect.officeLng!)}
                target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" size={18} />{w.openInMaps}</a>
              <Button tone="quiet" icon={<Copy aria-hidden="true" />} onClick={() => void copy()} result={copied ? 'saved' : undefined}
                onResultEnd={() => setCopied(false)}>{copied ? w.coordsCopied : w.copyCoords}</Button>
            </div>
          </>
        ) : <p className="text-base text-brand-earth">{w.noOffice}</p>}
      </div>
      {onShowOnMap && (hasOffice || location.cityId || location.districtId) && (
        <div><Button tone="quiet" icon={<MapPin aria-hidden="true" />} onClick={onShowOnMap}>{w.showOnMap}</Button></div>
      )}
    </div>
  );

  return (
    <Card title={w.location} id="sales-location"
      actions={canManage && !draft && (hasPlace || hasOffice || prospect.city)
        ? <Button tone="secondary" onClick={startEdit} result={done ? 'saved' : undefined} onResultEnd={() => setDone(false)}>{w.edit}</Button> : undefined}>
      {draft ? <PlaceForm source={source} draft={draft} onChange={setDraft} busy={busy} onSave={save} onCancel={() => setDraft(null)} w={w} /> : view}
    </Card>
  );
}

function PlaceForm({ source, draft, onChange, busy, onSave, onCancel, w }: {
  source: HqSource; draft: PlaceDraft; onChange: (draft: PlaceDraft) => void; busy: boolean; onSave: (draft: PlaceDraft) => void;
  onCancel: () => void; w: SalesWords;
}) {
  const { language } = useSalesWords();
  const [tried, setTried] = useState(false);
  const [locating, setLocating] = useState<'idle' | 'busy' | 'refused' | 'failed'>('idle');
  const countries = useGeo(source, 'countries', null, false);
  const regions = useGeo(source, 'regions', draft.countryId || null);
  const cities = useGeo(source, 'cities', draft.regionId || null);
  const districts = useGeo(source, 'districts', draft.cityId || null);
  const set = (patch: Partial<PlaceDraft>) => onChange({ ...draft, ...patch });

  // A company with no place yet starts in the first country (Saudi Arabia).
  useEffect(() => {
    if (!draft.countryId && countries.items[0]) set({ countryId: countries.items[0].id });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countries.items]);

  const point = readMapsPoint(draft.link);
  // BW-5: a short Google Maps link is followed by the hq-sales function; its full address carries the point.
  const [expanding, setExpanding] = useState<string | null>(null);
  const [notFollowed, setNotFollowed] = useState<string | null>(null);
  const latest = useRef(draft);
  latest.current = draft;
  const shortLink = point.kind === 'short' ? draft.link.trim() : null;
  useEffect(() => {
    if (!shortLink || notFollowed === shortLink) return undefined;
    let live = true;
    setExpanding(shortLink);
    expandMapsLink(source, shortLink).then((found) => {
      if (!live) return;
      setExpanding(null);
      const read = readMapsPoint(found.url);
      if (read.kind !== 'point') { setNotFollowed(shortLink); return; }
      onChange({ ...latest.current, link: found.url, lat: String(read.lat), lng: String(read.lng) });
    }, () => { if (live) { setExpanding(null); setNotFollowed(shortLink); } });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortLink, source]);
  const linkMessage = !draft.link.trim() || expanding ? undefined
    : point.kind === 'short' ? w.mapsShort : point.kind === 'none' ? w.mapsNone : undefined;
  const pasteLink = (link: string) => {
    const read = readMapsPoint(link);
    onChange({ ...draft, link, ...(read.kind === 'point' ? { lat: String(read.lat), lng: String(read.lng) } : {}) });
  };
  const here = () => {
    if (!navigator.geolocation) { setLocating('failed'); return; }
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating('idle');
        set({ lat: String(Math.round(position.coords.latitude * 1e6) / 1e6), lng: String(Math.round(position.coords.longitude * 1e6) / 1e6) });
      },
      (error) => setLocating(error.code === 1 ? 'refused' : 'failed'),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };
  const problems = {
    lat: coordProblem(draft.lat, 90) ? w.latWrong : undefined,
    lng: coordProblem(draft.lng, 180) ? w.lngWrong : undefined,
    pair: !draft.lat.trim() !== !draft.lng.trim() ? w.pairNeeded : undefined,
  };
  const save = () => {
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    onSave(draft);
  };
  const options = (items: GeoPlace[], empty: string) => [{ value: '', label: empty }, ...items.map((item) => ({ value: item.id, label: placeName(item.ar, item.en, language) }))];
  const failed = countries.failed || regions.failed || cities.failed || districts.failed;

  return (
    <div className="flex flex-col gap-4">
      {failed && <p role="alert" className="text-base text-[#8E2F22]">{w.geoFailed}</p>}
      {countries.items.length > 1 && (
        <SelectField label={w.country} value={draft.countryId} options={options(countries.items, w.chooseCountry)}
          onChange={(countryId) => set({ countryId, regionId: '', cityId: '', districtId: '' })} />
      )}
      <SelectField label={w.region} value={draft.regionId} options={options(regions.items, w.chooseRegion)}
        onChange={(regionId) => set({ regionId, cityId: '', districtId: '' })} disabled={!draft.countryId} />
      <SelectField label={w.cityPick} value={draft.cityId} options={options(cities.items, draft.regionId ? w.chooseCity : w.pickRegionFirst)}
        onChange={(cityId) => set({ cityId, districtId: '' })} disabled={!draft.regionId} />
      <SelectField label={w.district} value={draft.districtId}
        options={options(districts.items, !draft.cityId ? w.pickCityFirst : !districts.loading && districts.items.length === 0 ? w.noDistricts : w.chooseDistrict)}
        onChange={(districtId) => set({ districtId })} disabled={!draft.cityId || (!districts.loading && districts.items.length === 0)} />
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-base font-bold text-brand-shade">{w.office}</legend>
        <div className="flex flex-col gap-1">
          <TextField label={w.mapsLink} value={draft.link} onChange={pasteLink} optional dir="ltr" inputMode="url"
            hint={point.kind === 'point' ? w.mapsRead : w.mapsLinkHint} />
          {/* Said as soon as the link is pasted, not after leaving the box: the next step depends on it. */}
          {expanding && <p role="status" className="text-base text-brand-earth">{w.expandingLink}</p>}
          {linkMessage && <p role="alert" className="text-base text-[#8E2F22]">{linkMessage}</p>}
        </div>
        <div>
          <Button tone="secondary" icon={<LocateFixed aria-hidden="true" />} busy={locating === 'busy'} onClick={here}>
            {locating === 'busy' ? w.locating : w.useMyLocation}
          </Button>
          {locating === 'refused' && <p role="alert" className="mt-1 text-base text-[#8E2F22]">{w.locationRefused}</p>}
          {locating === 'failed' && <p role="alert" className="mt-1 text-base text-[#8E2F22]">{w.locationFailed}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label={w.lat} value={draft.lat} onChange={(lat) => set({ lat })} optional dir="ltr" inputMode="decimal"
            error={tried ? problems.lat : undefined} />
          <TextField label={w.lng} value={draft.lng} onChange={(lng) => set({ lng })} optional dir="ltr" inputMode="decimal"
            error={tried ? problems.lng : undefined} />
        </div>
        {tried && problems.pair && <p role="alert" className="text-base text-[#8E2F22]">{problems.pair}</p>}
      </fieldset>
      <EditActions>
        <Button tone="main" busy={busy} onClick={save}>{w.saveLocation}</Button>
        <Button tone="quiet" onClick={onCancel} disabled={busy}>{w.cancel}</Button>
      </EditActions>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export function ValueCard({ source, detail, canManage, onSaved, onFailure }: {
  source: HqSource; detail: SalesDetail; canManage: boolean; onSaved: () => void; onFailure: Failure;
}) {
  const { language, w } = useSalesWords();
  const { prospect } = detail;
  const [draft, setDraft] = useState<{ projects: number | null; deal: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const has = prospect.projectsValueSar !== null || prospect.dealValueSar !== null;
  const startEdit = () => setDraft({
    projects: prospect.projectsValueSar === null ? null : Number(prospect.projectsValueSar),
    deal: prospect.dealValueSar === null ? null : Number(prospect.dealValueSar),
  });
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      await saveProspect(source, prospect.id, { projectsValueSar: draft.projects, dealValueSar: draft.deal });
      setDraft(null);
      setDone(true);
      onSaved();
    } catch (error) {
      onFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const amount = (value: number | null) => (value === null ? null : <bdi>{money(Number(value), language)}</bdi>);
  return (
    <Card title={w.valueCard} id="sales-value" help={w.valueHelp}
      actions={canManage && !draft && has ? <Button tone="secondary" onClick={startEdit} result={done ? 'saved' : undefined} onResultEnd={() => setDone(false)}>{w.edit}</Button> : undefined}>
      {draft ? (
        <div className="flex flex-col gap-4">
          <MoneyField label={w.projectsValue} value={draft.projects} onChange={(projects) => setDraft({ ...draft, projects })} optional />
          <MoneyField label={w.dealValue} value={draft.deal} onChange={(deal) => setDraft({ ...draft, deal })} optional />
          <EditActions>
            <Button tone="main" busy={busy} onClick={save}>{w.saveValues}</Button>
            <Button tone="quiet" onClick={() => setDraft(null)} disabled={busy}>{w.cancel}</Button>
          </EditActions>
        </div>
      ) : has ? (
        <Pairs items={[
          { label: w.dealValue, value: amount(prospect.dealValueSar), wide: true },
          { label: w.projectsValue, value: amount(prospect.projectsValueSar), wide: true },
        ]} />
      ) : <EmptyLine message={w.noValues} action={canManage ? { label: w.setValues, onClick: startEdit } : undefined} />}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------

const FILES_SHOWN = 5;
const REMOVE_AFTER_MS = 5_500;
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.mp3,.m4a,.aac,.wav,.ogg,.webm,application/pdf,image/*,audio/*';

type Upload = { id: string; file: File; status: 'uploading' | 'failed'; error?: string };

/** The company's documents, pictures and voice notes not tied to a contact: add, open, and delete with «تراجع». */
export function FilesCard({ source, detail, canManage, onChanged, onFailure }: {
  source: HqSource; detail: SalesDetail; canManage: boolean; onChanged: () => void; onFailure: Failure;
}) {
  const { language, w } = useSalesWords();
  const { prospect } = detail;
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // A removal waits for the undo time; leaving the page carries out the ones still waiting.
  useEffect(() => () => {
    for (const [id, timer] of pending.current) {
      clearTimeout(timer);
      void deleteSalesFile(source, id).catch(() => undefined);
    }
    pending.current.clear();
  }, [source]);

  const upload = async (item: Upload) => {
    setUploads((current) => [...current.filter((entry) => entry.id !== item.id), { ...item, status: 'uploading', error: undefined }]);
    try {
      await uploadSalesFile(source, prospect.id, item.file);
      setUploads((current) => current.filter((entry) => entry.id !== item.id));
      onChanged();
    } catch (error) {
      const message = refusalMessage(error, language);
      setUploads((current) => current.map((entry) => (entry.id === item.id ? { ...entry, status: 'failed', error: message } : entry)));
    }
  };
  const add = (files: File[]) => {
    for (const file of files) void upload({ id: `up-${Date.now()}-${Math.random().toString(36).slice(2)}`, file, status: 'uploading' });
  };

  const kept = detail.files.filter((file) => file.activityId === null && !hidden.has(file.id));
  const rows: StandardFile[] = [
    ...uploads.map((item): StandardFile => ({ id: item.id, name: item.file.name, type: item.file.type, size: item.file.size, status: item.status, error: item.error })),
    ...kept.map((file): StandardFile => ({
      id: file.id, name: file.name, type: file.mime, size: Number(file.size), status: 'done',
      meta: file.kind === 'voice' && file.durationS !== null ? w.voiceFileMeta(clock(file.durationS))
        : w.fileBy(personWords(file.byName, w.noName) ?? '—', whenWords(file.createdAt, language, new Date(), true)),
    })),
  ];
  const shown = all ? rows : rows.slice(0, FILES_SHOWN);
  const resolveUrl = async (file: StandardFile) => (await salesFileUrl(source, file.id)).url;
  const retry = (id: string) => { const item = uploads.find((entry) => entry.id === id); if (item) void upload(item); };
  const remove = (id: string) => {
    if (id.startsWith('up-')) { setUploads((current) => current.filter((entry) => entry.id !== id)); return; }
    setHidden((current) => new Set(current).add(id));
    pending.current.set(id, setTimeout(() => {
      pending.current.delete(id);
      deleteSalesFile(source, id).then(onChanged, (error) => {
        setHidden((current) => { const next = new Set(current); next.delete(id); return next; });
        onFailure(error);
      });
    }, REMOVE_AFTER_MS));
  };
  const restore = (file: StandardFile) => {
    const timer = pending.current.get(file.id);
    if (timer) clearTimeout(timer);
    pending.current.delete(file.id);
    setHidden((current) => { const next = new Set(current); next.delete(file.id); return next; });
  };

  return (
    <Card title={w.files} id="sales-files">
      <div className="flex flex-col gap-3">
        {rows.length === 0 && <EmptyLine message={w.noFiles} />}
        {rows.length > 0 && (canManage ? (
          <FileList files={shown} label={w.filesOf(prospect.name)} resolveUrl={resolveUrl} onRetry={retry} onRemove={remove} onRestore={restore} />
        ) : <FileList files={shown} label={w.filesOf(prospect.name)} resolveUrl={resolveUrl} onRetry={retry} />)}
        {rows.length > FILES_SHOWN && (
          <button type="button" className={`self-start text-base ${linkClass}`} aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? w.showLess : w.showAll(rows.length)}
          </button>
        )}
        {canManage && <FileAdder onAdd={add} accept={ACCEPT} label={w.addFile} hint={w.filesHint} />}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------

/** A contact's voice note in the log: «استماع», then the text as it comes, and copying it into «ماذا حدث». */
export function VoiceInLog({ source, activity, canManage, onChanged, onFailure }: {
  source: HqSource; activity: SalesActivity; canManage: boolean; onChanged: () => void; onFailure: Failure;
}) {
  const { w } = useSalesWords();
  const voice = activity.voice as SalesFile;
  const undo = useOptionalUndo();
  const [removing, setRemoving] = useState(false);
  const removal = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Leaving the page carries out a removal still waiting for its undo time.
  useEffect(() => () => {
    if (removal.current) { clearTimeout(removal.current); void deleteSalesFile(source, voice.id).catch(() => undefined); }
  }, [source, voice.id]);
  // BW-4: «حذف التسجيل» waits for «تراجع»; then the function lets the file go with its stored copy, and the contact
  // keeps «حُذف التسجيل الصوتي».
  const remove = () => {
    setRemoving(true);
    setUrl(null);
    removal.current = setTimeout(() => {
      removal.current = null;
      deleteSalesFile(source, voice.id).then(onChanged, (error) => { setRemoving(false); onFailure(error); });
    }, REMOVE_AFTER_MS);
    undo?.show({ message: w.voiceDeleted, duration: REMOVE_AFTER_MS - 500, undo: () => {
      if (removal.current) clearTimeout(removal.current);
      removal.current = null;
      setRemoving(false);
    } });
  };
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState(false);
  const [copied, setCopied] = useState(false);
  const listen = async () => {
    setLoading(true);
    try {
      setUrl((await salesFileUrl(source, voice.id)).url);
    } catch (error) {
      onFailure(error);
    } finally {
      setLoading(false);
    }
  };
  const start = async () => {
    setBusy(true);
    setOff(false);
    try {
      await transcribeVoice(source, voice.id);
      onChanged();
    } catch (error) {
      if (error instanceof HqRefusal && error.code === 'transcription_not_set_up') setOff(true);
      else onFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    const text = (voice.transcript ?? '').trim();
    if (!text) return;
    setBusy(true);
    try {
      const joined = activity.outcome ? `${activity.outcome}\n\n${text}` : text;
      await setActivityOutcome(source, activity.id, joined.slice(0, 2000));
      setCopied(true);
      onChanged();
    } catch (error) {
      onFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const status = voice.transcriptStatus;
  const already = Boolean(voice.transcript && activity.outcome?.includes(voice.transcript.trim()));
  if (removing) return <p className="text-sm text-brand-earth">{w.voiceRemoved}</p>;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-brand-earth/15 bg-brand-sand/20 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-bold text-brand-earth">{w.voiceNote}{voice.durationS !== null && <> · <bdi dir="ltr">{clock(voice.durationS)}</bdi></>}</span>
        {!url && <Button tone="quiet" busy={loading} onClick={() => void listen()}>{w.listen}</Button>}
        {canManage && <Button tone="quiet" onClick={remove}>{w.deleteVoice}</Button>}
      </div>
      {url && <audio controls autoPlay src={url} aria-label={w.voiceNote} className="w-full max-w-md" />}
      {/* Those who only view never ask the transcriber, so no time is promised to them. */}
      {status === 'pending' && (canManage ? (
        <p role="status" className="text-base text-brand-shade">{w.transcribing} <span className="block text-sm text-brand-earth">{w.transcribingHint}</span></p>
      ) : <p className="text-base text-brand-earth">{w.transcribingViewer}</p>)}
      {status === 'done' && voice.transcript && (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-bold text-brand-earth">{w.transcriptLabel}</p>
          <p className="whitespace-pre-line break-words text-base leading-7 text-brand-shade"><bdi>{voice.transcript}</bdi></p>
          {canManage && !already && (
            <div><Button tone="secondary" busy={busy} onClick={() => void copy()}>{w.copyToOutcome}</Button></div>
          )}
          {copied && <p role="status" className="text-sm text-brand-earth">{w.copiedToOutcome}</p>}
        </div>
      )}
      {status === 'failed' && (
        <div className="flex flex-col gap-1">
          <p role="alert" className="text-base text-[#8E2F22]">{w.transcriptFailed}</p>
          {canManage && <div><Button tone="secondary" busy={busy} onClick={() => void start()}>{w.retryTranscript}</Button></div>}
        </div>
      )}
      {status === 'none' && canManage && !off && <div><Button tone="secondary" busy={busy} onClick={() => void start()}>{w.transcribe}</Button></div>}
      {off && <p role="status" className="text-base text-brand-earth">{w.transcriptOff}</p>}
    </div>
  );
}

/** The voice notes of this company still being turned into text. */
export function usePendingVoices(detail: SalesDetail | null): string[] {
  return useMemo(() => (detail?.activities ?? []).map((activity) => activity.voice)
    .filter((voice): voice is SalesFile => Boolean(voice) && voice!.transcriptStatus === 'pending').map((voice) => voice.id), [detail]);
}

/**
 * What happened in a contact, and (BW-1) «كتابة ما حدث» / «تعديل ما حدث» for those who manage, where the database lets
 * it be written afterwards (hq_sales_activity_outcome): a contact with no text yet, or one with a voice note (kept or
 * deleted). A contact logged in words keeps its words.
 */
export function OutcomeInLog({ source, activity, canManage, onChanged, onFailure }: {
  source: HqSource; activity: SalesActivity; canManage: boolean; onChanged: () => void; onFailure: Failure;
}) {
  const { w } = useSalesWords();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const writable = canManage && (activity.outcome === null || Boolean(activity.voice) || Boolean(activity.voiceRemoved));
  const save = async () => {
    if (draft === null) return;
    setTried(true);
    if (!draft.trim()) return;
    setBusy(true);
    try {
      await setActivityOutcome(source, activity.id, draft.trim().slice(0, 2000));
      setDraft(null);
      onChanged();
    } catch (error) {
      onFailure(error);
    } finally {
      setBusy(false);
    }
  };
  if (draft !== null) {
    return (
      <div className="flex flex-col gap-2">
        <TextField label={w.outcomeField} value={draft} onChange={setDraft} textarea rows={3} required
          error={tried && !draft.trim() ? w.writeHappened : undefined} />
        <EditActions>
          <Button tone="main" busy={busy} onClick={() => void save()}>{w.saveOutcome}</Button>
          <Button tone="quiet" onClick={() => { setDraft(null); setTried(false); }} disabled={busy}>{w.cancel}</Button>
        </EditActions>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-1">
      {activity.outcome
        ? <p className="whitespace-pre-line break-words text-base leading-7 text-brand-shade"><bdi>{activity.outcome}</bdi></p>
        : <p className="text-base text-brand-earth">{activity.voice ? w.voiceOnly : w.noOutcome}</p>}
      {writable && (
        <Button tone="quiet" onClick={() => setDraft(activity.outcome ?? '')}>{activity.outcome ? w.editOutcome : w.writeOutcome}</Button>
      )}
    </div>
  );
}
