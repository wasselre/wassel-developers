/**
 * Read-only account inventory collectors. Provider readers are injected, dry-run is the default,
 * and every row is a worksheet entry rather than an instruction to change a provider.
 */

export const INVENTORY_PROVIDERS = Object.freeze(['supabase', 'vercel', 'fly', 'gcp']);

const CLI_NAMES = { vercel: 'vercel', fly: 'fly', gcp: 'gcloud' };

function list(value, key) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.[key])) return value[key];
  return [];
}

function text(value, fallback = 'unknown') {
  return value === undefined || value === null || value === '' ? fallback : String(value);
}

function dateValue(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value < 1_000_000_000_000 ? value * 1000 : value;
    return new Date(milliseconds).toISOString();
  }
  return String(value);
}

function baseRow(provider, kind, name, values = {}) {
  return {
    provider,
    kind,
    name: text(name, 'unnamed'),
    state: text(values.state),
    lastActivity: dateValue(values.lastActivity),
    monthlyUsd: Number.isFinite(values.monthlyUsd) ? values.monthlyUsd : null,
    registrySlug: null,
    note: values.note ?? '',
  };
}

/** Reads GET /v1/projects through the injected Supabase Management API client. */
export async function supabaseProjects(api) {
  const projects = list(await api('/projects'), 'projects');
  return projects.map((project) => ({
    ...baseRow('supabase', 'project', project.name, {
      state: project.status,
      lastActivity: project.created_at ?? project.createdAt,
      note: project.region ? `region: ${project.region}` : '',
    }),
    ref: project.id ?? project.ref ?? null,
  }));
}

/** Uses an explicit scope, the environment's scope, or exactly one visible team. */
export async function resolveVercelScope({ scope = null, environmentScope = null, listTeams } = {}) {
  const selected = scope || environmentScope;
  if (selected) return selected;
  const page = typeof listTeams === 'function' ? await listTeams() : null;
  const teams = list(page, 'teams');
  const next = page?.pagination?.next ?? page?.next ?? null;
  if (teams.length === 1 && next === null) {
    const [team] = teams;
    const value = typeof team === 'string' ? team : team?.slug ?? team?.id ?? team?.name;
    if (value) return value;
  }
  throw Object.assign(new Error('choose --vercel-scope'), { code: 'VERCEL_SCOPE_REQUIRED' });
}

/** Reads every project page through an injected JSON reader; null means there is no next page. */
export async function vercelProjects(run) {
  const projects = [];
  const seenCursors = new Set();
  let cursor;
  do {
    const page = await run(cursor);
    if (page?.status === 'action_required') {
      const code = page.reason === 'missing_scope' ? 'VERCEL_SCOPE_REQUIRED' : 'VERCEL_ACTION_REQUIRED';
      throw Object.assign(new Error(code === 'VERCEL_SCOPE_REQUIRED' ? 'choose --vercel-scope' : 'Vercel requires action'), { code });
    }
    projects.push(...list(page, 'projects'));
    cursor = page?.pagination?.next ?? page?.next ?? null;
    if (cursor !== null) {
      const key = String(cursor);
      if (seenCursors.has(key)) throw new Error('Vercel repeated a pagination cursor.');
      seenCursors.add(key);
    }
  } while (cursor !== null);
  return projects.map((project) => baseRow('vercel', 'project', project.name, {
    state: project.paused ? 'paused' : project.status ?? project.state,
    lastActivity: project.updatedAt ?? project.updated_at ?? project.createdAt ?? project.created_at,
  }));
}

/** Reads Fly apps, including their organization and latest deployment, through an injected reader. */
export async function flyApps(run) {
  const apps = list(await run(), 'apps');
  return apps.map((app) => {
    const deploy = app.latestDeploy ?? app.latestDeployment ?? app.latest_deploy ?? app.LatestDeploy;
    const organization = app.organization?.name ?? app.organization?.slug
      ?? app.organization ?? app.Organization ?? app.organizationSlug ?? null;
    const deployState = typeof deploy === 'object' ? deploy?.status ?? deploy?.state : null;
    const notes = [];
    if (organization) notes.push(`organization: ${typeof organization === 'object' ? organization.name : organization}`);
    if (deployState) notes.push(`latest deploy: ${deployState}`);
    return baseRow('fly', 'app', app.name ?? app.Name, {
      state: app.status ?? app.Status ?? app.state,
      lastActivity: (typeof deploy === 'object' ? deploy?.createdAt ?? deploy?.created_at ?? deploy?.updatedAt : deploy)
        ?? app.latestDeployAt ?? app.updatedAt ?? app.updated_at,
      note: notes.join('; '),
    });
  });
}

/** Reads Google Cloud projects through an injected JSON reader. */
export async function gcpProjects(run) {
  const projects = list(await run(), 'projects');
  return projects.map((project) => baseRow('gcp', 'project', project.projectId ?? project.project_id ?? project.name, {
    state: project.lifecycleState ?? project.lifecycle_state ?? project.status,
    lastActivity: project.createTime ?? project.create_time ?? project.createdAt,
    note: project.name && project.projectId && project.name !== project.projectId ? `display name: ${project.name}` : '',
  }));
}

function budgetAmount(budget) {
  const amount = budget.amount?.specifiedAmount ?? budget.amount?.specified_amount
    ?? budget.specifiedAmount ?? budget.budgetAmount ?? budget.amount;
  if (amount === undefined || amount === null) return 'amount not reported';
  if (typeof amount === 'string' || typeof amount === 'number') return String(amount);
  const currency = amount.currencyCode ?? amount.currency_code ?? '';
  const units = String(amount.units ?? amount.value ?? '0');
  const nanos = Number(amount.nanos ?? 0);
  const fraction = nanos ? String(Math.abs(nanos)).padStart(9, '0').replace(/0+$/, '') : '';
  const sign = nanos < 0 && Number(units) === 0 ? '-' : '';
  return `${currency} ${sign}${units}${fraction ? `.${fraction}` : ''}`.trim();
}

function hasNotificationRecipients(budget) {
  const rule = budget.notificationsRule ?? budget.notifications_rule ?? {};
  const channels = rule.monitoringNotificationChannels ?? rule.monitoring_notification_channels ?? [];
  const emails = rule.emailRecipients ?? rule.email_recipients ?? budget.recipients ?? [];
  return (Array.isArray(channels) && channels.length > 0)
    || (Array.isArray(emails) && emails.length > 0)
    || Boolean(rule.pubsubTopic ?? rule.pubsub_topic)
    || rule.disableDefaultIamRecipients === false
    || rule.disable_default_iam_recipients === false;
}

/** Reads budgets for one billing account and flags a budget with no notification recipients. */
export async function gcpBudgets(run, billingAccount) {
  if (!billingAccount) throw new Error('A billing account is required to read budgets.');
  const budgets = list(await run(billingAccount), 'budgets');
  return budgets.map((budget) => {
    const recipients = hasNotificationRecipients(budget);
    return baseRow('gcp', 'budget', budget.displayName ?? budget.display_name ?? budget.name, {
      state: budget.state ?? 'configured',
      note: `Budget ${budgetAmount(budget)}; ${recipients ? 'notification recipients configured' : 'no recipients'}`,
    });
  });
}

/** Keeps project rows when any billing account's independent budget read fails. */
export async function gcpInventory({ projects, budgets, billingAccounts = [] }) {
  const rows = await gcpProjects(projects);
  const unread = [];
  if (!billingAccounts.length) unread.push({ provider: 'gcp budgets', reason: '--billing-account was not provided' });
  for (const [index, billingAccount] of billingAccounts.entries()) {
    try {
      rows.push(...await gcpBudgets(budgets, billingAccount));
    } catch (error) {
      unread.push({ provider: 'gcp budgets', reason: `billing account ${index + 1}: ${failureReason('gcp', error)}` });
    }
  }
  return { rows, unread };
}

/** Fills registry slugs using the canonical ref and hosting names for each company. */
export function matchRegistry(rows, registry) {
  const source = registry?.companies ?? registry ?? {};
  const companies = Array.isArray(source) ? source : Object.values(source);
  for (const row of rows) {
    row.registrySlug = null;
    for (const company of companies) {
      if (!company?.slug) continue;
      const matches = (row.provider === 'supabase' && row.ref && row.ref === company.ref)
        || (row.provider === 'vercel' && row.name === (company.hosting ?? `wd-${company.slug}`))
        || (row.provider === 'fly' && row.name === `wd-${company.slug}-ai`);
      if (matches) {
        row.registrySlug = company.slug;
        break;
      }
    }
  }
  return rows;
}

function throwawayName(name) {
  return /(^|[-_])(tmp|temp|test|demo|scratch|throwaway|spike|experiment|sandbox)([-_0-9]|$)/i.test(name);
}

/** Returns words for the owner only; this function never performs the suggested action. */
export function suggest(row, foreignPrefixes = []) {
  const name = String(row.name ?? '');
  if (foreignPrefixes.some((prefix) => prefix && name.toLowerCase().startsWith(String(prefix).toLowerCase()))) {
    return 'belongs to another project; leave';
  }
  if (String(row.state).toLowerCase().includes('paused')) return 'owner decides; paused projects cost nothing';
  if (row.kind === 'budget' && String(row.note).includes('no recipients')) return 'owner decides whether alerts are needed';
  if (!row.registrySlug && row.provider === 'vercel' && throwawayName(name)) return "delete after the owner's yes";
  if (row.registrySlug) return 'registry match; review monthly';
  return 'not in the registry; include in the weekly summary';
}

function failureReason(provider, error) {
  if (error?.code === 'ENOENT') return `${CLI_NAMES[provider] ?? provider} CLI is missing`;
  if (error?.code === 'VERCEL_SCOPE_REQUIRED') return 'choose --vercel-scope';
  if (error?.notSignedIn) return `${CLI_NAMES[provider] ?? provider} CLI is not signed in`;
  if (provider === 'supabase' && error?.message === 'SUPABASE_ACCESS_TOKEN is not set.') return 'SUPABASE_ACCESS_TOKEN is not set';
  if (error?.status === 401 || error?.status === 403) return `${provider} access was denied`;
  return `${provider} could not be read`;
}

/** Runs selected readers independently so one unavailable provider does not hide the others. */
export async function collectInventory({ providers = INVENTORY_PROVIDERS, readers = {}, dryRun = true } = {}) {
  const rows = [];
  const unread = [];
  for (const provider of providers) {
    if (dryRun) {
      unread.push({ provider, reason: 'dry run; pass --live to read' });
      continue;
    }
    if (typeof readers[provider] !== 'function') {
      unread.push({ provider, reason: 'no reader configured' });
      continue;
    }
    try {
      const collected = await readers[provider]();
      if (Array.isArray(collected)) rows.push(...collected);
      else {
        rows.push(...(collected?.rows ?? []));
        unread.push(...(collected?.unread ?? []));
      }
    } catch (error) {
      unread.push({ provider, reason: failureReason(provider, error) });
    }
  }
  return { rows, unread };
}

function cell(value) {
  return String(value ?? '—').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
}

/** Renders the owner worksheet and the weekly lines for resources absent from the registry. */
export function inventoryMarkdown({ rows, unread = [], foreignPrefixes = [] }) {
  const lines = [
    '# Account inventory',
    '',
    'Read-only worksheet. The final column is for the owner to complete later.',
    '',
  ];
  for (const item of unread) lines.push(`- ${item.provider}: not read: ${item.reason}`);
  if (unread.length) lines.push('');
  lines.push(
    '| Provider | Kind | Name | State | Last activity | Monthly USD | Registry | Suggestion | Keep or delete |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const row of rows) {
    const values = [
      row.provider,
      row.kind,
      row.name,
      row.state,
      row.lastActivity,
      Number.isFinite(row.monthlyUsd) ? row.monthlyUsd.toFixed(2) : null,
      row.registrySlug,
      row.suggestion ?? suggest(row, foreignPrefixes),
      '',
    ];
    lines.push(`| ${values.map(cell).join(' | ')} |`);
  }
  const unknown = rows.filter((row) => !row.registrySlug);
  lines.push('', '## Unknown items for the weekly summary', '');
  if (!unknown.length) lines.push('None.');
  for (const row of unknown) lines.push(`- ${row.provider} ${row.kind}: ${row.name}`);
  lines.push('');
  return lines.join('\n');
}
