import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ENTRY_POINTS = {
  trackAnthropic: 0,
  trackedAnthropic: 1,
  trackOpenAiCompat: 0,
  trackUnits: 0,
  callRole: 2,
  embed: 2,
  transcribeAudioUrl: 2,
  transcribeAudioBytes: 2,
  trackedAnthropicStream: 0,
} as const;

type EntryPoint = keyof typeof ENTRY_POINTS;

const GATED_FEATURES = new Set(['whatsapp_assistant', 'client_summary', 'file_tagging', 'transcription', 'studio_writer', 'image_design', 'brochure_design']);

function unwrap(node: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)
    ? unwrap(node.expression)
    : node;
}

function literal(node: ts.Expression | undefined): string | undefined {
  if (!node) return undefined;
  const value = unwrap(node);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text;
  if (ts.isTemplateExpression(value)) return value.head.text;
  return undefined;
}

// The gated branches of app_private.ai_feature_of, plus the reviewed voice owner.
function gatedFeature(callSite: string | undefined, role?: string): string | null {
  if (role !== undefined) {
    if (/^(?:writer|script_|creative_)/.test(role)) return 'studio_writer';
    if (/^asset_enrich/.test(role)) return 'file_tagging';
    return null;
  }
  if (!callSite) return null;
  if (GATED_FEATURES.has(callSite)) return callSite;
  if (callSite.startsWith('api/_lib/appAgent') || callSite.includes('wa-agent') || callSite.includes('whatsapp-agent')) return 'whatsapp_assistant';
  if (callSite.startsWith('api/client-summary')) return 'client_summary';
  if (callSite.includes('studio') || /^role:(?:writer|script_|creative_)/.test(callSite)) return 'studio_writer';
  if (callSite.includes('fileAi') || callSite.includes('file-ai') || callSite === 'worker/runEnrichmentJob' || callSite.startsWith('role:asset_enrich')) return 'file_tagging';
  if (callSite === 'worker/runInboundMediaJob') return 'transcription';
  if (callSite.startsWith('worker/runImageJob') || callSite.includes('imageProvider') || callSite.includes('imageGen')) return 'image_design';
  return null;
}

interface Audit {
  violations: string[];
  checked: { file: string; line: number; entry: EntryPoint; feature: string }[];
}

function auditSource(file: string, source: string): Audit {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const imports = new Map<string, EntryPoint>();
  const objects = new Map<string, ts.Expression>();
  const violations: string[] = [];
  const checked: Audit['checked'] = [];

  for (const statement of parsed.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const target = statement.moduleSpecifier.text;
      if (!/(?:aiUsage|ai\/(?:roles|index)|falTranscribe|elevenlabs)$/.test(target.replace(/\.js$/, ''))) continue;
      const clause = statement.importClause;
      if (!clause || clause.isTypeOnly) continue;
      const named = clause.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const specifier of named.elements) {
          const entry = (specifier.propertyName ?? specifier.name).text;
          if (!specifier.isTypeOnly && entry in ENTRY_POINTS) imports.set(specifier.name.text, entry as EntryPoint);
        }
      }
    }
  }

  function resolveObject(node: ts.Expression | undefined, seen = new Set<string>()): { properties: Map<string, ts.Expression>; open: boolean } {
    const properties = new Map<string, ts.Expression>();
    if (!node) return { properties, open: false };
    const value = unwrap(node);
    if (ts.isIdentifier(value)) {
      const object = objects.get(value.text);
      if (!object || seen.has(value.text)) return { properties, open: true };
      seen.add(value.text);
      return resolveObject(object, seen);
    }
    if (ts.isConditionalExpression(value)) {
      const yes = resolveObject(value.whenTrue, seen);
      const no = resolveObject(value.whenFalse, seen);
      return { properties: new Map([...yes.properties, ...no.properties]), open: yes.open || no.open };
    }
    if (!ts.isObjectLiteralExpression(value)) return { properties, open: true };
    let open = false;
    for (const property of value.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = resolveObject(property.expression, seen);
        for (const [key, expression] of spread.properties) properties.set(key, expression);
        open ||= spread.open;
      } else if ((ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property))
        && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
        properties.set(property.name.text, ts.isPropertyAssignment(property) ? property.initializer : property.name);
      }
    }
    return { properties, open };
  }

  function visit(node: ts.Node): void {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      objects.set(node.name.text, node.initializer);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const entry = imports.get(node.expression.text);
      if (entry) {
        let reference = node.arguments[ENTRY_POINTS[entry]];
        if (entry === 'transcribeAudioUrl' || entry === 'transcribeAudioBytes') {
          const options = resolveObject(reference);
          reference = options.properties.get('track');
        }
        const resolved = resolveObject(reference);
        const callSite = literal(resolved.properties.get('callSite'));
        const role = entry === 'callRole' || entry === 'embed'
          ? literal(node.arguments[0]) ?? (callSite === undefined ? literal(resolved.properties.get('trackAs')) : undefined)
          : undefined;
        const tag = resolved.properties.get('feature') ?? resolved.properties.get('trackFeature');
        const tagValue = literal(tag);
        const feature = gatedFeature(callSite, role) ?? gatedFeature(tagValue);
        if (feature) {
          const { line } = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
          const tagged = tagValue !== undefined && tagValue !== '';
          if (!tagged && !resolved.open) violations.push(`${file}:${line + 1} ${entry} reserves ${feature} without a feature tag`);
          else checked.push({ file, line: line + 1, entry, feature });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  return { violations, checked };
}

function productionSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : productionSources(path);
    return entry.isFile() && /\.[cm]?tsx?$/.test(entry.name) && !/\.(?:test|spec)\.[cm]?tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('gated feature tag coverage', () => {
  it('fails an untagged statically mapped call, including identifier and nested transcription options', () => {
    const audit = auditSource('fixture.ts', `
      import { trackedAnthropic, transcribeAudioUrl } from '../aiUsage.js';
      const ref = { area: 'sales', callSite: 'api/_lib/appAgent' };
      trackedAnthropic(client, ref);
      const track = { callSite: 'worker/runInboundMediaJob', feature: 'transcription' };
      transcribeAudioUrl(url, null, { track });
    `);
    expect(audit.violations).toEqual(['fixture.ts:4 trackedAnthropic reserves whatsapp_assistant without a feature tag']);
    expect(audit.checked).toHaveLength(1);
  });

  it('reads the ElevenLabs entry point like the fal one: the tag lives on the track option', () => {
    const audit = auditSource('fixture.ts', `
      import { transcribeAudioBytes } from './elevenlabs.js';
      const track = { area: 'sales', callSite: 'worker/runInboundMediaJob' };
      transcribeAudioBytes(bytes, null, { track, model: 'scribe_v3', language: 'ara' });
    `);
    expect(audit.violations).toEqual(['fixture.ts:4 transcribeAudioBytes reserves transcription without a feature tag']);
  });

  it('audits every budget wrapper in production API and worker code', () => {
    const files = [...productionSources('api'), ...productionSources('worker/src')].map((file) => file.replaceAll('\\', '/'));
    const audits = files.map((file) => auditSource(file, readFileSync(file, 'utf8')));
    expect(audits.flatMap((audit) => audit.violations)).toEqual([]);
    const checked = audits.flatMap((audit) => audit.checked);
    expect(checked).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: 'api/_lib/appAgent/provider.ts', feature: 'whatsapp_assistant' }),
      expect.objectContaining({ file: 'api/_lib/clientSummaryAi.ts', feature: 'client_summary' }),
      expect.objectContaining({ file: 'worker/src/runEnrichmentJob.ts', entry: 'transcribeAudioUrl', feature: 'file_tagging' }),
      expect.objectContaining({ file: 'worker/src/runInboundMediaJob.ts', entry: 'transcribeAudioUrl', feature: 'transcription' }),
      expect.objectContaining({ file: 'worker/src/transcription/recording.ts', entry: 'transcribeAudioBytes', feature: 'transcription' }),
      expect.objectContaining({ file: 'worker/src/studioWriter/context.ts', entry: 'callRole', feature: 'studio_writer' }),
      expect.objectContaining({ file: 'worker/src/studioDesigner/context.ts', entry: 'callRole', feature: 'image_design' }),
    ]));
    expect(checked.some((call) => relative('.', call.file).endsWith('evalEntry.ts'))).toBe(true);
  });
});
