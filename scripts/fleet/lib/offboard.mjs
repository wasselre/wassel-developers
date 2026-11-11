/**
 * Resumable company offboarding: registry, wallet, export, hand-over, a 30-day wait,
 * approved removals and a bilingual certificate. Every external operation is injected;
 * dry-run is the default and provider writes require explicit owner switches.
 */
import { createHash } from 'node:crypto';
import { planDestroy } from './workers.mjs';

export const OFFBOARDING_STEPS = Object.freeze([
  'notice', 'close_month', 'export', 'hand_over', 'wait', 'remove', 'certificate',
]);
export const OFFBOARDING_WAIT_DAYS = 30;
export const EXPORT_LINK_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;
const PART_SPECS = Object.freeze([
  ['supabase', 'supabase', 'project'],
  ['vercel', 'vercel', 'project'],
  ['fly', 'fly', 'app'],
  ['cloudPhone', 'whatsapp', 'cloud_phone'],
  ['gateway', 'whatsapp', 'gateway_project'],
  ['adAccounts', 'marketing', 'ad_account'],
  ['telephony', 'calling', 'telephony_link'],
  ['secrets', 'secrets', 'entry'],
  ['outsideBackups', 'outside_backup', 'backup_prefix'],
]);

function publicError(message, code) {
  const error = new Error(message);
  error.offboardSafe = true;
  if (code) error.code = code;
  return error;
}

function safeFailure(error, fallback) {
  return error?.offboardSafe ? error : publicError(fallback);
}

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const entries = Object.keys(value)
    .filter((key) => value[key] !== undefined && typeof value[key] !== 'function')
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`);
  return `{${entries.join(',')}}`;
}

export function canonicalJson(value) {
  return canonical(value);
}

export function listHash(list) {
  return createHash('sha256').update(canonicalJson(list)).digest('hex');
}

function defaultParts(company) {
  if (!company?.slug || !company?.ref) throw publicError('A company with slug and ref is required.');
  const domain = company.domain ?? (company.origin ? new URL(company.origin).hostname : null);
  if (!domain) throw publicError('The company origin or domain is required for the Vercel removal list.');
  return {
    supabase: { id: company.ref },
    vercel: [
      { kind: 'project', id: company.hosting ?? `wd-${company.slug}` },
      { kind: 'domain', id: domain },
    ],
    fly: planDestroy({ company }),
    cloudPhone: { id: null, name: 'none recorded', recorded: false },
    gateway: { id: null, name: 'none recorded', recorded: false },
    adAccounts: [],
    telephony: [],
    secrets: { id: `company/${company.slug}` },
    outsideBackups: { id: `${company.slug}/` },
  };
}

function normalizeEntries(category, value, spec) {
  if (value === undefined || value === null) return [];
  const group = !Array.isArray(value) && typeof value === 'object' ? value : {};
  const values = Array.isArray(value) ? value : Array.isArray(value.items) ? value.items : [value];
  return values.map((entry) => {
    const raw = typeof entry === 'string' ? { id: entry } : entry;
    if (!raw || typeof raw !== 'object') throw publicError(`Invalid ${category} removal entry.`);
    const provider = raw.provider ?? spec[1];
    const kind = (raw.kind === 'destroy_app' ? 'app' : raw.kind) ?? spec[2];
    const id = raw.id ?? raw.ref ?? raw.detail?.name ?? raw.domain ?? raw.project
      ?? (raw.kind === 'destroy_app' ? raw.detail?.name : null) ?? null;
    const recorded = raw.recorded !== false && id !== null;
    const name = raw.name ?? (recorded ? String(id) : 'none recorded');
    const key = raw.key ?? `${provider}:${kind}:${recorded ? String(id) : 'none-recorded'}`;
    return {
      item: {
        key,
        provider,
        kind,
        id: recorded ? String(id) : null,
        name: String(name),
        recorded,
      },
      remove: raw.remove ?? group.remove,
    };
  });
}

function planRemovals(company, parts = {}) {
  const actions = [];
  for (const spec of PART_SPECS) {
    const category = spec[0];
    const entries = normalizeEntries(category, parts[category], spec)
      .sort((a, b) => a.item.key.localeCompare(b.item.key) || canonical(a.item).localeCompare(canonical(b.item)));
    actions.push(...entries);
  }
  const keys = new Set();
  for (const action of actions) {
    if (keys.has(action.item.key)) throw publicError(`Duplicate removal item: ${action.item.key}.`);
    keys.add(action.item.key);
  }
  return { actions, list: actions.map((action) => action.item) };
}

/** A stable, serializable owner-approval list in the fixed provider order. */
export function removalList(company, parts) {
  const supplied = parts ?? defaultParts(company);
  return planRemovals(company, supplied).list;
}

/** Collectors run serially in list order and only after the 30-day wait. */
export async function collectRemovalParts(company, { collectors = {}, parts = {} } = {}) {
  const defaults = defaultParts(company);
  const collected = {};
  for (const [category] of PART_SPECS) {
    if (typeof collectors[category] === 'function') {
      try {
        const value = await collectors[category](company);
        collected[category] = value === undefined ? defaults[category] : value;
      } catch (error) {
        throw safeFailure(error, `${category} removal inventory failed; provider detail redacted.`);
      }
    } else {
      collected[category] = Object.hasOwn(parts, category) ? parts[category] : defaults[category];
    }
  }
  return collected;
}

function iso(now) {
  const value = typeof now === 'function' ? now() : now;
  const date = value instanceof Date ? new Date(value) : new Date(value ?? Date.now());
  if (!Number.isFinite(date.getTime())) throw publicError('The offboarding clock returned an invalid date.');
  return date.toISOString();
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '') || !Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))) {
    throw publicError('--end-date must be a real YYYY-MM-DD date.');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (date.toISOString().slice(0, 10) !== value) throw publicError('--end-date must be a real YYYY-MM-DD date.');
  return value;
}

function freshRecord(company, at) {
  return {
    slug: company.slug,
    startedAt: at,
    endDate: null,
    step: null,
    steps: {},
    approvedListHash: null,
    approvedBy: null,
    finishedAt: null,
  };
}

function normalizeRecord(record, company, at) {
  const normalized = { ...freshRecord(company, at), ...(record ?? {}) };
  normalized.slug = company.slug;
  normalized.steps = structuredClone(record?.steps ?? {});
  return normalized;
}

function sameDetail(a, b) {
  return canonical(a ?? null) === canonical(b ?? null);
}

/** Arabic comes first by owner rule; only dates and the non-secret slug are included. */
export function deletionCertificate(record) {
  const handOverAt = record.steps?.hand_over?.at ?? 'not recorded';
  const removedAt = record.steps?.remove?.at ?? 'not recorded';
  return [
    'إشعار حذف الشركة',
    `الشركة: ${record.slug}`,
    `تاريخ بدء إنهاء الاشتراك: ${record.startedAt}`,
    `تاريخ نهاية الاشتراك: ${record.endDate ?? 'not recorded'}`,
    `تاريخ تأكيد استلام التصدير وبدء القراءة فقط: ${handOverAt}`,
    `تاريخ اكتمال الحذف: ${removedAt}`,
    'تم تنفيذ خطوات إنهاء الاشتراك والحذف الموضحة في سجل الأسطول.',
    '',
    'Company deletion certificate',
    `Company: ${record.slug}`,
    `Offboarding started: ${record.startedAt}`,
    `Subscription end date: ${record.endDate ?? 'not recorded'}`,
    `Export receipt confirmed and read-only started: ${handOverAt}`,
    `Deletion completed: ${removedAt}`,
    'The offboarding and deletion steps recorded in the fleet record were completed.',
  ].join('\n');
}

function printRemovalList(list, hash, log) {
  log('Removal list:');
  log(JSON.stringify(list, null, 2));
  log(`Removal list SHA-256: ${hash}`);
}

/** Runs the seven ordered steps, returning at each wait and resuming after each saved item. */
export async function runOffboarding(options) {
  const {
    company,
    apply = false,
    env = process.env,
    log = console.log,
    collectors = {},
    parts = {},
    now = () => new Date(),
  } = options ?? {};
  if (!company?.slug) throw publicError('A company is required.');
  if ((company.slug === 'test' || company.ring === 'test') && options.allowTest !== true) {
    throw publicError('The test company and test-ring companies require --allow-test.');
  }
  if (apply && env.FLEET_ALLOW_PROVIDER_WRITES !== '1') {
    throw publicError('provider writes are off tonight; --apply requires FLEET_ALLOW_PROVIDER_WRITES=1.');
  }

  const at = iso(now);
  let endDate = validDate(options.endDate ?? options.record?.endDate ?? at.slice(0, 10));
  if (!apply) {
    log(`DRY-RUN: offboarding ${company.slug}; no provider, registry or record write is called.`);
    log(`notice: would set status=offboarding and end_date=${endDate}; sign-ins stay enabled.`);
    log('close_month: would close the wallet through the injected wallet adapter.');
    log(`export: would make a full export with a ${EXPORT_LINK_DAYS}-day link; delivery stays off unless enabled.`);
    log('hand_over: would wait for --confirm-received, then set the company read-only.');
    log(`wait: would retain every resource and outside backup for ${OFFBOARDING_WAIT_DAYS} days after hand-over.`);
    log('remove: would print the deterministic list and require its owner-approved hash before any removal.');
    log('certificate: would record and print the Arabic then English deletion note.');
    return { dryRun: true, changed: false, waiting: false, step: 'notice', endDate, record: options.record ?? null };
  }

  let loaded;
  try {
    loaded = options.record ?? await options.loadRecord?.(company) ?? await options.records?.load?.(company);
  } catch (error) {
    throw safeFailure(error, 'The offboarding record could not be read; provider detail redacted.');
  }
  endDate = validDate(options.endDate ?? loaded?.endDate ?? options.record?.endDate ?? at.slice(0, 10));
  const record = normalizeRecord(loaded, company, at);
  if (record.endDate && options.endDate && record.endDate !== endDate) {
    throw publicError('The recorded end_date cannot be changed during offboarding.');
  }
  record.endDate = endDate;
  const saveRecord = options.saveRecord ?? options.records?.save?.bind(options.records);
  let persist = async () => {};
  if (typeof saveRecord === 'function') {
    persist = async () => {
      try { await saveRecord(structuredClone(record)); } catch (error) {
        throw safeFailure(error, 'The offboarding record could not be saved; provider detail redacted.');
      }
    };
  }

  async function mark(key, state, detail) {
    const previous = record.steps[key];
    const changed = record.step !== key || previous?.state !== state || !sameDetail(previous?.detail, detail);
    record.step = key;
    if (!changed) return false;
    record.steps[key] = { state, at: previous?.at && previous.state === state ? previous.at : iso(now), detail };
    await persist();
    return true;
  }

  async function failing(key, error) {
    const failure = safeFailure(error, `${key} failed; provider detail redacted.`);
    const previousDetail = key === 'remove' ? record.steps[key]?.detail ?? {} : {};
    await mark(key, 'failed', { ...previousDetail, error: failure.message });
    throw failure;
  }

  async function call(operation, fallback, ...args) {
    try { return await operation(...args); } catch (error) { throw safeFailure(error, fallback); }
  }

  if (!loaded || loaded.startedAt !== record.startedAt || loaded.endDate !== endDate || !loaded.steps) {
    await persist();
  }

  for (const key of OFFBOARDING_STEPS) {
    if (record.steps[key]?.state === 'done') continue;
    record.step = key;

    if (key === 'notice') {
      const setStatus = options.setCompanyStatus ?? options.setStatus;
      if (typeof setStatus !== 'function') return failing(key, publicError('setCompanyStatus is required for notice.'));
      await call(setStatus, 'Notice failed; provider detail redacted.', company.slug, 'offboarding');
      await mark(key, 'done', { status: 'offboarding', endDate, signIns: 'unchanged' });
      log(`notice: ${company.slug} is offboarding with end_date=${endDate}; sign-ins keep working.`);
      continue;
    }

    if (key === 'close_month') {
      if (typeof options.closeWallet !== 'function') {
        await mark(key, 'waiting', { reason: 'wallet close not available yet' });
        log('close_month: wallet close not available yet.');
        return { changed: true, waiting: true, step: key, record };
      }
      await call(options.closeWallet, 'Wallet close failed; provider detail redacted.', company);
      await mark(key, 'done', { wallet: 'closed' });
      log('close_month: wallet close completed.');
      continue;
    }

    if (key === 'export') {
      if (typeof options.makeExport !== 'function') return failing(key, publicError('makeExport is required for a full export.'));
      const expectedExpiry = new Date(new Date(at).getTime() + EXPORT_LINK_DAYS * DAY_MS).toISOString();
      const exported = await call(options.makeExport, 'Export failed; provider detail redacted.', company);
      if (!exported?.location || !exported?.checksum || !exported?.expiresAt) {
        return failing(key, publicError('makeExport must return location, expiresAt and checksum.'));
      }
      if (Date.parse(exported.expiresAt) !== Date.parse(expectedExpiry)) {
        return failing(key, publicError(`The export link must expire exactly ${EXPORT_LINK_DAYS} days after creation.`));
      }
      const linkEnabled = options.sendExportLinkEnabled ?? (typeof options.sendExportLink === 'function');
      if (linkEnabled && typeof options.sendExportLink !== 'function') {
        return failing(key, publicError('sendExportLink is required when export-link delivery is enabled.'));
      }
      if (linkEnabled) {
        await call(options.sendExportLink, 'Export-link delivery failed; provider detail redacted.', company, {
          location: exported.location, expiresAt: exported.expiresAt, checksum: exported.checksum,
        });
      }
      const detail = {
        location: exported.location,
        expiresAt: exported.expiresAt,
        checksum: exported.checksum,
        contents: 'database with logins, every file, and readable exports per main record type',
        linkSent: linkEnabled,
      };
      await mark(key, 'done', detail);
      log(`export: full export complete; checksum ${exported.checksum}; link expires ${exported.expiresAt}; link sent: ${linkEnabled}.`);
      continue;
    }

    if (key === 'hand_over') {
      if (options.confirmReceived !== true) {
        await mark(key, 'waiting', { reason: 'waiting for --confirm-received' });
        log('hand_over: waiting for --confirm-received; the company is not read-only yet.');
        return { changed: true, waiting: true, step: key, record };
      }
      if (typeof options.setReadOnly !== 'function') return failing(key, publicError('setReadOnly is required after receipt is confirmed.'));
      await call(options.setReadOnly, 'Read-only hand-over failed; provider detail redacted.', company);
      await mark(key, 'done', { receivedConfirmed: true, readOnly: true });
      log('hand_over: receipt confirmed; the company is now read-only.');
      continue;
    }

    if (key === 'wait') {
      const handOverAt = record.steps.hand_over?.at;
      if (!handOverAt || !Number.isFinite(Date.parse(handOverAt))) {
        return failing(key, publicError('A recorded hand-over date is required before the wait.'));
      }
      const eligibleAt = new Date(Date.parse(handOverAt) + OFFBOARDING_WAIT_DAYS * DAY_MS).toISOString();
      if (Date.parse(at) < Date.parse(eligibleAt)) {
        await mark(key, 'waiting', { eligibleAt, reason: `${OFFBOARDING_WAIT_DAYS}-day hand-over wait` });
        log(`wait: resources and outside backups are retained until ${eligibleAt}.`);
        return { changed: true, waiting: true, step: key, record };
      }
      await mark(key, 'done', { eligibleAt });
      log(`wait: ${OFFBOARDING_WAIT_DAYS}-day wait ended ${eligibleAt}.`);
      continue;
    }

    if (key === 'remove') {
      let resolved;
      let plan;
      try {
        resolved = await collectRemovalParts(company, { collectors, parts });
        plan = planRemovals(company, resolved);
      } catch (error) {
        return failing(key, error);
      }
      const hash = listHash(plan.list);
      printRemovalList(plan.list, hash, log);
      if (record.approvedListHash && record.approvedListHash !== hash) {
        return failing(key, publicError('The removal list changed after its one owner approval; refusing to remove anything.'));
      }
      const previousItems = record.steps.remove?.detail?.items ?? [];
      if (!options.approve) {
        await mark(key, 'waiting', { hash, list: plan.list, items: previousItems, reason: 'owner approval required' });
        log(`remove: stopped before removal. Re-run with --apply --approve ${hash} after owner review.`);
        return { changed: true, waiting: true, step: key, record, list: plan.list, hash };
      }
      if (options.approve !== hash) {
        return failing(key, publicError('The --approve hash does not match the printed removal list.', 'OFFBOARD_APPROVAL_MISMATCH'));
      }
      if (!record.approvedListHash) {
        record.approvedListHash = hash;
        record.approvedBy = options.approvedBy ?? 'owner';
      }

      const previous = new Map(previousItems.map((item) => [item.key, item]));
      const items = plan.list.map((item) => previous.get(item.key) ?? { key: item.key, state: 'waiting', at, detail: 'not attempted' });
      const missing = plan.actions.filter((action) => action.item.recorded && typeof action.remove !== 'function');
      if (missing.length) {
        return failing(key, publicError(`No injected remove() is available for ${missing[0].item.key}; nothing was removed.`));
      }
      await mark(key, 'waiting', { hash, list: plan.list, items, reason: 'approved removal in progress' });

      for (const [index, action] of plan.actions.entries()) {
        if (items[index].state === 'done') continue;
        const item = action.item;
        if (!item.recorded) {
          items[index] = { key: item.key, state: 'done', at: iso(now), detail: 'none recorded' };
        } else {
          try {
            await action.remove(company, item);
          } catch {
            items[index] = { key: item.key, state: 'failed', at: iso(now), detail: 'removal failed; provider detail redacted' };
            await mark(key, 'failed', { hash, list: plan.list, items, error: `Removal failed for ${item.key}; provider detail redacted.` });
            throw publicError(`Removal failed for ${item.key}; provider detail redacted.`);
          }
          items[index] = { key: item.key, state: 'done', at: iso(now), detail: 'removed' };
        }
        log(`remove: ${item.key} — ${items[index].detail}.`);
        await mark(key, 'waiting', { hash, list: plan.list, items, reason: 'approved removal in progress' });
      }

      const setStatus = options.setCompanyStatus ?? options.setStatus;
      if (typeof setStatus !== 'function') return failing(key, publicError('setCompanyStatus is required to mark the company removed.'));
      await call(setStatus, 'The registry could not be marked removed; provider detail redacted.', company.slug, 'removed');
      await mark(key, 'done', { hash, list: plan.list, items });
      continue;
    }

    if (key === 'certificate') {
      const note = deletionCertificate(record);
      const finishedAt = iso(now);
      record.finishedAt = finishedAt;
      await mark(key, 'done', { note, finishedAt });
      log(note);
      continue;
    }
  }

  return { changed: true, waiting: false, step: record.step, record };
}

export const runOffboard = runOffboarding;
