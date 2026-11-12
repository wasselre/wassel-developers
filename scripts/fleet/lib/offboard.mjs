/**
 * Resumable company offboarding: notice, owner-settled billing, export, hand-over,
 * a 30-day wait, incrementally approved removals and a bilingual certificate.
 * External operations are injected; dry-run is the default and provider writes are gated.
 */
import { createHash } from 'node:crypto';
import { nightlyPlan } from './outsideBackup.mjs';
import { planDestroy, runPlan } from './workers.mjs';

export const OFFBOARDING_STEPS = Object.freeze([
  'notice', 'close_month', 'export', 'hand_over', 'wait', 'remove', 'certificate',
]);
export const OFFBOARDING_WAIT_DAYS = 30;
export const EXPORT_LINK_DAYS = 14;
export const EXPORT_EARLIEST_DAYS = 3;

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

function defaultParts(company, options = {}) {
  if (!company?.slug || !company?.ref) throw publicError('A company with slug and ref is required.');
  const domain = company.domain ?? (company.origin ? new URL(company.origin).hostname : null);
  if (!domain) throw publicError('The company origin or domain is required for the Vercel removal list.');
  const removeWorker = typeof options.workerExec === 'function' || typeof options.runWorkerPlan === 'function'
    ? async (targetCompany) => (options.runWorkerPlan ?? runPlan)(planDestroy({ company: targetCompany }), {
      exec: options.workerExec,
      dryRun: false,
      log: options.log ?? console.log,
    })
    : undefined;
  return {
    supabase: { id: company.ref },
    vercel: [
      { kind: 'project', id: company.hosting ?? `wd-${company.slug}` },
      { kind: 'domain', id: domain },
    ],
    fly: {
      items: planDestroy({ company }),
      remove: removeWorker,
    },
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
export async function collectRemovalParts(company, { collectors = {}, parts = {}, ...options } = {}) {
  const defaults = defaultParts(company, options);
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

export function riyadhCalendarDate(value) {
  const date = value instanceof Date ? value : new Date(value ?? Date.now());
  if (!Number.isFinite(date.getTime())) throw publicError('The offboarding clock returned an invalid date.');
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type) => parts.find((entry) => entry.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function shiftCalendarDate(value, days) {
  const date = validDate(value);
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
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

function printRemovalList(list, hash, log, title = 'Removal list:') {
  log(title);
  log(JSON.stringify(list, null, 2));
  log(`Removal list SHA-256: ${hash}`);
}

function statementAmount(statement) {
  const value = statement?.closingSar ?? statement?.closing_sar;
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Money movement remains an owner command; this runner never executes it. */
export function ownerSettlementCommands(company, statement = {}) {
  const closing = statementAmount(statement);
  const amount = statement.amount ?? (closing === null ? '<n>' : Math.abs(closing).toFixed(2));
  if (statement.kind === 'invoice' || (statement.kind === undefined && closing !== null && closing < 0)) {
    return [statement.invoiceCommand
      ?? `Owner invoice command not available yet; issue the final invoice for SAR ${amount} through the reviewed owner billing process.`];
  }
  const to = statement.to ?? 'card|transfer';
  const creditNote = statement.creditNote ?? statement.credit_note ?? '<ref>';
  return [statement.refundCommand
    ?? `node scripts/fleet/billing.mjs refund --slug ${company.slug} --amount ${amount} --to ${to} --credit-note ${creditNote}`];
}

function finalCompanyPlan(company, at) {
  const registry = { companies: { [company.slug]: { ...company, status: 'active' } } };
  return { registry, plan: nightlyPlan(registry, { now: at }) };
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
  if (apply && !options.endDate) throw publicError('--end-date is required with --apply.');

  const at = iso(now);
  const today = riyadhCalendarDate(at);
  let endDate = validDate(options.endDate ?? options.record?.endDate ?? today);
  if (!apply) {
    log(`DRY-RUN: offboarding ${company.slug}; no provider, registry or record write is called.`);
    log(`notice: would record end_date=${endDate}; registry status and normal operations stay unchanged.`);
    log(`close_month: would wait until the Riyadh date is after ${endDate}, close the final statement, then wait for owner settlement.`);
    log(`export: would run no earlier than ${shiftCalendarDate(endDate, -EXPORT_EARLIEST_DAYS)} with a ${EXPORT_LINK_DAYS}-day link.`);
    log(`hand_over: would wait until after ${endDate}, take one final company-only outside copy, then set read-only and status=offboarding.`);
    log(`wait: would retain every resource and outside backup for ${OFFBOARDING_WAIT_DAYS} days after hand-over.`);
    log('remove: would resume the stored approved list and print only newly discovered items for a new owner approval.');
    log('certificate: would record and print the Arabic then English deletion note.');
    return { dryRun: true, changed: false, waiting: false, step: 'notice', endDate, record: options.record ?? null };
  }

  let loaded;
  try {
    loaded = options.record ?? await options.loadRecord?.(company) ?? await options.records?.load?.(company);
  } catch (error) {
    throw safeFailure(error, 'The offboarding record could not be read; provider detail redacted.');
  }
  endDate = validDate(options.endDate);
  const record = normalizeRecord(loaded, company, at);
  if (record.endDate && record.endDate !== endDate) {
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
    const savedDetail = structuredClone(detail);
    const changed = record.step !== key || previous?.state !== state || !sameDetail(previous?.detail, savedDetail);
    record.step = key;
    if (!changed) return false;
    record.steps[key] = { state, at: previous?.at && previous.state === state ? previous.at : iso(now), detail: savedDetail };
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

  async function waitForEndDate(key) {
    if (today > endDate) return false;
    await mark(key, 'waiting', { endDate, timeZone: 'Asia/Riyadh', reason: 'subscription end date has not passed' });
    log(`${key}: waiting until the Asia/Riyadh calendar date is after ${endDate}.`);
    return true;
  }

  if (!loaded || loaded.startedAt !== record.startedAt || loaded.endDate !== endDate || !loaded.steps) {
    await persist();
  }

  for (const key of OFFBOARDING_STEPS) {
    if (record.steps[key]?.state === 'done') continue;
    record.step = key;

    if (key === 'notice') {
      await mark(key, 'done', { endDate, registryStatus: 'unchanged', signIns: 'unchanged' });
      log(`notice: recorded end_date=${endDate}; ${company.slug} keeps its registry status and runs normally until hand-over.`);
      continue;
    }

    if (key === 'close_month') {
      if (await waitForEndDate(key)) return { changed: true, waiting: true, step: key, record };
      const month = endDate.slice(0, 7);
      let detail = record.steps.close_month?.detail ?? { month };
      if (!detail.statementClosed) {
        if (typeof options.closeMonth !== 'function') {
          await mark(key, 'waiting', { month, reason: 'final statement not available yet' });
          log('close_month: final statement not available yet.');
          return { changed: true, waiting: true, step: key, record };
        }
        const statement = await call(options.closeMonth, 'Final statement failed; provider detail redacted.', company, { month });
        detail = {
          month,
          statementClosed: true,
          closingSar: statementAmount(statement),
          kind: statement?.kind,
          amount: statement?.amount,
          to: statement?.to,
          creditNote: statement?.creditNote ?? statement?.credit_note,
          invoiceCommand: statement?.invoiceCommand,
          refundCommand: statement?.refundCommand,
        };
      }
      if (!options.walletSettledByOwner) {
        await mark(key, 'waiting', { ...detail, reason: 'waiting for --wallet-settled-by-owner <ref>' });
        for (const command of ownerSettlementCommands(company, detail)) log(`close_month: owner settlement: ${command}`);
        log('close_month: waiting for --wallet-settled-by-owner <ref>; this command never moves money itself.');
        return { changed: true, waiting: true, step: key, record };
      }
      await mark(key, 'done', { month, walletSettledByOwner: options.walletSettledByOwner });
      log(`close_month: final statement ${month} closed; owner settlement recorded as ${options.walletSettledByOwner}.`);
      continue;
    }

    if (key === 'export') {
      const availableOn = shiftCalendarDate(endDate, -EXPORT_EARLIEST_DAYS);
      if (today < availableOn) {
        await mark(key, 'waiting', { availableOn, timeZone: 'Asia/Riyadh', reason: 'export opens three days before the end date' });
        log(`export: waiting until ${availableOn} (Asia/Riyadh), three days before end_date=${endDate}.`);
        return { changed: true, waiting: true, step: key, record };
      }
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
      if (await waitForEndDate(key)) return { changed: true, waiting: true, step: key, record };
      if (options.confirmReceived !== true) {
        await mark(key, 'waiting', { reason: 'waiting for --confirm-received' });
        log('hand_over: waiting for --confirm-received; the company is not read-only yet.');
        return { changed: true, waiting: true, step: key, record };
      }
      if (typeof options.runNightly !== 'function') {
        await mark(key, 'waiting', { reason: 'final outside copy not available yet' });
        log('hand_over: final outside copy not available yet; registry status and write access are unchanged.');
        return { changed: true, waiting: true, step: key, record };
      }
      const scoped = finalCompanyPlan(company, at);
      const report = await call(options.runNightly, 'Final outside copy failed; provider detail redacted.', {
        ...(options.nightlyDependencies ?? {}),
        ...scoped,
        now: () => new Date(at),
        protectedSlugs: [company.slug],
      });
      if (report?.ok !== true || report.results?.length !== 1 || report.results[0]?.slug !== company.slug || !report.results[0]?.ok) {
        return failing(key, publicError('The final outside copy did not record one successful company-only result.'));
      }
      if (typeof options.setReadOnly !== 'function') return failing(key, publicError('setReadOnly is required after the final outside copy.'));
      await call(options.setReadOnly, 'Read-only hand-over failed; provider detail redacted.', company);
      const setStatus = options.setCompanyStatus ?? options.setStatus;
      if (typeof setStatus !== 'function') return failing(key, publicError('setCompanyStatus is required at hand-over.'));
      await call(setStatus, 'The registry could not be marked offboarding; provider detail redacted.', company.slug, 'offboarding');
      await mark(key, 'done', {
        receivedConfirmed: true, readOnly: true, status: 'offboarding', finalOutsideCopyDate: scoped.plan[0].date,
      });
      log('hand_over: final outside copy succeeded; the company is read-only and its registry status is offboarding.');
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
        resolved = await collectRemovalParts(company, {
          collectors, parts, workerExec: options.workerExec, runWorkerPlan: options.runWorkerPlan, log,
        });
        plan = planRemovals(company, resolved);
      } catch (error) {
        return failing(key, error);
      }
      const previousDetail = record.steps.remove?.detail ?? {};
      let approvals = structuredClone(previousDetail.approvals ?? []);
      if (!approvals.length && record.approvedListHash && previousDetail.list) {
        approvals = [{ hash: record.approvedListHash, list: previousDetail.list, approvedBy: record.approvedBy ?? 'owner' }];
      }
      let approvedList = structuredClone(previousDetail.approvedList ?? approvals.flatMap((approval) => approval.list));
      const previousItems = previousDetail.items ?? [];

      if (!approvedList.length && !approvals.length) {
        const hash = listHash(plan.list);
        printRemovalList(plan.list, hash, log);
        if (options.approve && options.approve !== hash) {
          return failing(key, publicError('The --approve hash does not match the printed removal list.', 'OFFBOARD_APPROVAL_MISMATCH'));
        }
        if (options.approve === hash) {
          approvals = [{ hash, list: plan.list, approvedBy: options.approvedBy ?? 'owner', at }];
          approvedList = structuredClone(plan.list);
          record.approvedListHash = hash;
          record.approvedBy = options.approvedBy ?? 'owner';
        } else {
          await mark(key, 'waiting', {
            hash, list: plan.list, approvedList: [], approvals: [], items: previousItems, reason: 'owner approval required',
          });
          log(`remove: stopped before removal. Re-run with --apply --end-date ${endDate} --approve ${hash} after owner review.`);
          return { changed: true, waiting: true, step: key, record, list: plan.list, hash };
        }
      }

      const approvedKeys = new Set(approvedList.map((item) => item.key));
      const pendingActions = plan.actions.filter((action) => !approvedKeys.has(action.item.key));
      let pendingList = pendingActions.map((action) => action.item);
      let pendingHash = pendingList.length ? listHash(pendingList) : null;
      if (pendingList.length) printRemovalList(pendingList, pendingHash, log, 'New removal items requiring a new owner approval:');

      const knownHashes = new Set(approvals.map((approval) => approval.hash));
      if (options.approve && pendingHash && options.approve === pendingHash) {
        approvals.push({ hash: pendingHash, list: pendingList, approvedBy: options.approvedBy ?? 'owner', at });
        approvedList = [...approvedList, ...structuredClone(pendingList)];
        record.approvedListHash = pendingHash;
        record.approvedBy = options.approvedBy ?? 'owner';
        pendingActions.length = 0;
        pendingList = [];
        pendingHash = null;
      } else if (options.approve && !knownHashes.has(options.approve)) {
        return failing(key, publicError('The --approve hash does not match a stored approval or the printed new-item list.', 'OFFBOARD_APPROVAL_MISMATCH'));
      }

      const currentActions = new Map(plan.actions.map((action) => [action.item.key, action]));
      const actions = approvedList.map((item) => ({ ...(currentActions.get(item.key) ?? {}), item }));
      const previous = new Map(previousItems.map((item) => [item.key, item]));
      const items = approvedList.map((item) => previous.get(item.key) ?? { key: item.key, state: 'waiting', at, detail: 'not attempted' });
      const missing = actions.filter((action, index) => action.item.recorded && items[index].state !== 'done' && typeof action.remove !== 'function');
      if (missing.length) {
        return failing(key, publicError(`No injected remove() is available for ${missing[0].item.key}; no approved item was removed.`));
      }
      const savedDetail = () => ({
        hash: record.approvedListHash,
        list: approvedList,
        approvedList,
        approvals,
        items,
        pendingList,
        pendingHash,
        reason: pendingList.length ? 'approved items may resume; new items need owner approval' : 'approved removal in progress',
      });
      await mark(key, 'waiting', savedDetail());

      for (const [index, action] of actions.entries()) {
        if (items[index].state === 'done') continue;
        const item = action.item;
        if (!item.recorded) {
          items[index] = { key: item.key, state: 'done', at: iso(now), detail: 'none recorded' };
        } else {
          try {
            await action.remove(company, item);
          } catch {
            items[index] = { key: item.key, state: 'failed', at: iso(now), detail: 'removal failed; provider detail redacted' };
            await mark(key, 'failed', { ...savedDetail(), error: `Removal failed for ${item.key}; provider detail redacted.` });
            throw publicError(`Removal failed for ${item.key}; provider detail redacted.`);
          }
          items[index] = { key: item.key, state: 'done', at: iso(now), detail: 'removed' };
        }
        log(`remove: ${item.key} — ${items[index].detail}.`);
        await mark(key, 'waiting', savedDetail());
      }

      if (pendingList.length) {
        await mark(key, 'waiting', savedDetail());
        log(`remove: approved items resumed; the new items still require --approve ${pendingHash}.`);
        return { changed: true, waiting: true, step: key, record, list: pendingList, hash: pendingHash, approvedList };
      }

      const setStatus = options.setCompanyStatus ?? options.setStatus;
      if (typeof setStatus !== 'function') return failing(key, publicError('setCompanyStatus is required to mark the company removed.'));
      await call(setStatus, 'The registry could not be marked removed; provider detail redacted.', company.slug, 'removed');
      await mark(key, 'done', { ...savedDetail(), reason: 'all approved removals completed' });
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
