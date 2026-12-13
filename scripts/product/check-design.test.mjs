import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  CHECK_HINTS,
  CHECK_IDS,
  COPPER_TEXT_UTILITIES,
  analyseSource,
  collectFindings,
  compareBaseline,
  countFindings,
  countGreyBoxes,
  definedClasses,
  loweredBaseline,
  sharedClassNames,
} from './check-design.mjs';
import { assertPreviewSource, decodeRawModule, freePort } from './check-design-rendered.mjs';

test('only the device drawings keep real device colours', () => {
  const source = '.a { color: #0095f6; background: linear-gradient(#000, #fff); }';
  const count = (name) => countFindings(source, `src/components/ui/standard/${name}`)['named-colours-only'];
  for (const name of ['PostPreview.css', 'deviceScreens/deviceScreens.css']) assert.equal(count(name), 0, name);
  for (const name of ['DevicePreview.css', 'Button.css']) assert.ok(count(name) > 0, name);
});

test('a class belongs to one page file, and a shared part may be limited to a page', () => {
  const names = (source) => [...definedClasses(source)].sort();
  assert.deepEqual(names('/* .old {} */ .br-row, .br-pair > p { gap: 0; } @media (max-width: 767px) { .br-words:hover { gap: 0; } }'), ['br-pair', 'br-row', 'br-words']);
  assert.deepEqual(names('.mw-page.home { gap: 0; } .box:has(> :is(.one, .two)) { gap: 0; } table .cell, h2 { gap: 0; } @container st-cols (min-width: 1px) { .mine { gap: 0; } }'), ['mine']);
  assert.deepEqual(names('.row:is(:first-child, :last-child) { gap: 0; } .row:not([open]) > .x { gap: 0; }'), ['row']);

  const brand = 'src/pages/Marketing/studio/brand.css', brochures = 'src/pages/Marketing/studio/brochures/brochures.css';
  const rows = { [brand]: '.br-row { display: grid; } .br-words { gap: 0; }', [brochures]: '.br-row { grid-template-columns: 48px 1fr; }' };
  assert.deepEqual(sharedClassNames(rows), { 'br-row': [brand, brochures] });
  assert.deepEqual(sharedClassNames({ ...rows, [brochures]: '.broch-row { gap: 0; }' }), {});
  assert.deepEqual(sharedClassNames({ [brand]: '.mw-page { gap: 0; }', [brochures]: '.mw-page { gap: 1px; }' }), {}, 'a part on the shared list');
  assert.deepEqual(sharedClassNames({ [brand]: '.x { gap: 0; }', 'src/components/ui/standard/Button.css': '.x { gap: 0; }', 'src/dev/x.css': '.x { gap: 0; }' }), {});
});

const fixtures = [
  ['no-browser-date', 'const view = <><input type="date" /><input type={\'time\'} /></>;', 'const view = <input type="text" aria-label="Name" />;', 2],
  ['no-browser-dropdown', 'const view = <select aria-label="Choice" />;', 'const view = <div>Choice</div>;', 1],
  ['no-grey-boxes', 'window.confirm("Delete?"); alert("Saved");', 'function confirm() {} confirm(); object.alert();', 2],
  ['no-hand-made-popups', 'const a = <div className="fixed inset-0" />; const css = `.cover { position: fixed; inset: 0; }`;', 'const a = <div className="fixed bottom-0" />; const css = `.bar { position: fixed; bottom: 0; }`;', 2],
  ['named-colours-only', 'const view = <div style={{ color: "#123456" }} />;', 'const view = <div style={{ color: "#F8F5E9", borderColor: "rgba(107,66,38,.20)" }} />;', 1],
  ['no-copper-text', 'const view = <p style={{ color: \'#B8734F\' }}>Text</p>;', 'const view = <p style={{ color: \'#6B4226\' }}>Text</p>;', 1],
  ['no-emoji', 'const view = <p>Saved ✅</p>;', 'const view = <p>تم الحفظ</p>;', 1],
  ['latin-digits', 'const view = <p>١٢٣</p>;', 'const view = <p>123</p>;', 3],
  ['labels', 'const view = <input id="name" />;', 'const view = <><label htmlFor="name">Name</label><input id="name" /></>;', 1],
  ['no-underlines', 'const a = <><a className="text-earth underline underline-offset-2">A</a><a className="hover:underline">B</a><a style={{ textDecoration: "underline" }}>C</a></>;', 'const a = <><a className="standard-link">A</a><Mark active={editor.isActive("underline")} label={t("doc.editor.underline")} /><b className="font-bold">{style.underline.width}</b></>;', 3],
];

for (const [id, failing, passing, expected] of fixtures) {
  test(`${id}: failing and passing fixtures`, () => {
    assert.equal(countFindings(failing, 'fixture.tsx')[id], expected);
    assert.equal(countFindings(passing, 'fixture.tsx')[id], 0);
  });
}

test('no-field-size-copies: a screen stylesheet may not resize the shared field or picker box', () => {
  assert.equal(countFindings('.x .standard-field__input { padding-block: 12px; } .y .standard-picker-trigger { min-height: 60px; font-size: 18px; }', 'src/pages/X/x.css')['no-field-size-copies'], 3);
  assert.equal(countFindings('.x .standard-field__label { position: absolute; } .y .standard-picker-trigger__label { white-space: nowrap; }', 'src/pages/X/x.css')['no-field-size-copies'], 0);
  assert.equal(countFindings('.standard-field__box { min-height: 44px; }', 'src/components/ui/standard/Field.css')['no-field-size-copies'], 0);
});

test('no-underlines: bracketed variants, conditional inline styles and @apply fail', () => {
  assert.equal(countFindings('const a = <><p className="[&_a]:underline">A</p><p className="data-[open]:underline">B</p><p className="aria-[current=page]:underline">C</p></>;', 'fixture.tsx')['no-underlines'], 3);
  assert.equal(countFindings('const a = <a style={{ textDecoration: on ? "underline" : "none" }}>A</a>;', 'fixture.tsx')['no-underlines'], 1);
  assert.equal(countFindings('const a = <a style={{ textDecoration: "none", color: "underline-ish" }}>A</a>;', 'fixture.tsx')['no-underlines'], 0);
  assert.equal(countFindings('.a { @apply font-bold hover:underline; }', 'fixture.css')['no-underlines'], 1);
  assert.equal(countFindings('.a { @apply font-bold no-underline; }', 'fixture.css')['no-underlines'], 0);
});

test('no-underlines: css underline at rest or on hover fails; none passes', () => {
  assert.equal(countFindings('.a { text-decoration: underline; } .b:hover{text-decoration:underline}', 'fixture.css')['no-underlines'], 2);
  assert.equal(countFindings('.a { text-decoration: none; } .a:hover { background: rgba(107, 66, 38, 0.08); }', 'fixture.css')['no-underlines'], 0);
});

test('checks css files for colours, overlays, emoji and digits', () => {
  const failing = '.cover { position: fixed; inset: 0; color: #123456; } .x::after { content: "✅١"; }';
  const passing = '.bar { position: fixed; bottom: 0; color: #6B4226; border-color: rgba(107, 66, 38, 0.14); }';
  const counts = countFindings(failing, 'fixture.css');
  assert.equal(counts['no-hand-made-popups'], 1);
  assert.equal(counts['named-colours-only'], 1);
  assert.equal(counts['no-emoji'], 1);
  assert.equal(counts['latin-digits'], 1);
  assert.deepEqual(countFindings(passing, 'fixture.css'), Object.fromEntries(CHECK_IDS.map((id) => [id, 0])));
});

test('only the shared Overlay implementation may contain a full-screen surface', () => {
  const css = '.cover { position: fixed; inset: 0; background: rgba(48,40,32,.40); }';
  assert.equal(countFindings(css, 'src/components/ui/standard/Overlay.css')['no-hand-made-popups'], 0);
  assert.equal(countFindings(css, 'src/components/ui/standard/Overlay.css')['named-colours-only'], 0);
  assert.equal(countFindings(css, 'src/components/ui/standard/SearchPicker.css')['no-hand-made-popups'], 1);
  assert.equal(countFindings('const view = <div className="fixed inset-0" />;', 'src/components/ui/standard/Overlay.tsx')['no-hand-made-popups'], 0);
});

test('normalizes hex and functional colour syntax instead of comparing spelling', () => {
  const passing = `
    .a { color: #FFF; background: #ffffffff; border-color: #F8F5E9; }
    .b { color: rgb(142 47 34); border-color: rgba(107 66 38 / .25); }
    .c { color: hsl(0 0% 100%); border-color: rgba(107,66,38,.14); }
  `;
  assert.equal(countFindings(passing, 'fixture.css')['named-colours-only'], 0);
  assert.equal(countFindings('.a { color: #fffffE; }', 'fixture.css')['named-colours-only'], 1);
  assert.equal(countFindings('.a { color: hsl(120 100% 50%); }', 'fixture.css')['named-colours-only'], 1);
});

test('accepts the full earth border opacity range and rejects values outside it', () => {
  for (const alpha of ['0.10', '.14', '0.25', '.30']) {
    assert.equal(countFindings(`.x { border-color: rgba(107,66,38,${alpha}); }`, 'fixture.css')['named-colours-only'], 0, alpha);
  }
  for (const alpha of ['0.09', '0.31']) {
    assert.equal(countFindings(`.x { border-color: rgba(107,66,38,${alpha}); }`, 'fixture.css')['named-colours-only'], 1, alpha);
  }
});

test('ignores URLs, hash fragments and excluded JSX attribute values', () => {
  const css = '.x { background: url("https://x.test/page#abc"); content: "#add"; }';
  const source = `
    const route = "page#123456";
    const url = "https://x.test/page#123456";
    const view = <a id="#add" href="#123456" to="#123456" key="#123456" src="#123456">Link</a>;
  `;
  assert.equal(countFindings(css, 'fixture.css')['named-colours-only'], 0);
  assert.equal(countFindings(source, 'fixture.tsx')['named-colours-only'], 0);
});

test('counts colours in every other string, template and JSX attribute value', () => {
  const source = `
    const palette = ['#123456', 'rgb(1 2 3)'];
    const map = { late: '#123456' };
    ctx.fillStyle = '#abcdef';
    const css = \`.x { color: #123456; background: \${colour}; border-color: rgb(1 2 3); }\`;
    const view = <>
      <rect fill="#123456" stroke="rgb(1 2 3)" color="hsl(120 100% 50%)" />
      <style>{'.other { color: #123456; }'}</style>
    </>;
  `;
  assert.equal(countFindings(source, 'fixture.tsx')['named-colours-only'], 10);
});

test('detects off-palette colours in JSX styles and class arbitrary values', () => {
  const source = 'const view = <div className="text-[#123456]" style={{ background: "rgb(1 2 3)" }} />;';
  assert.equal(countFindings(source, 'fixture.tsx')['named-colours-only'], 2);
  assert.equal(countFindings('const view = <div className="text-[#fff]" />;', 'fixture.tsx')['named-colours-only'], 0);
});

test('flags Tailwind default palette utilities but not the app theme names', () => {
  const source = 'const view = <div className="text-red-700 hover:bg-blue-600 border-brand-earth ring-amber-200 fill-brand-copper" />;';
  assert.equal(countFindings(source, 'fixture.tsx')['named-colours-only'], 3);
});

test('derives every copper text utility from the actual app theme', () => {
  assert.deepEqual(COPPER_TEXT_UTILITIES, ['brand-copper', 'copper-300', 'gold', 'sand-dark']);
  const copper = '<><p className="text-brand-copper" /><p className="text-copper-300" /><p className="text-sand-dark" /><p className="text-gold" /></>';
  const earth = '<p className="text-copper text-copper-200 text-copper-400 text-copper-500" />';
  assert.equal(countFindings(`const view = ${copper};`, 'fixture.tsx')['no-copper-text'], 4);
  assert.equal(countFindings(`const view = ${earth};`, 'fixture.tsx')['no-copper-text'], 0);
});

test('copper tokens are rejected for text but allowed for rings, icons and SVG', () => {
  assert.equal(countFindings('.label { color: var(--standard-copper); }', 'fixture.css')['no-copper-text'], 1);
  assert.equal(countFindings('.label { color: rgb(184 115 79); }', 'fixture.css')['no-copper-text'], 1);
  assert.equal(countFindings('.button { outline-color: var(--standard-copper); }', 'fixture.css')['no-copper-text'], 0);
  assert.equal(countFindings('.icon, .button__icon, svg { color: var(--standard-copper); }', 'fixture.css')['no-copper-text'], 0);
  assert.equal(countFindings('const view = <p className="text-[#B8734F]">Text</p>;', 'fixture.tsx')['no-copper-text'], 1);
  const icons = 'import { ListChecks } from "lucide-react"; const view = <><ListChecks className="text-brand-copper" /><svg className="text-[#B8734F]" /><div style={{ color: "#B8734F" }}>{icon}</div></>;';
  assert.equal(countFindings(icons, 'fixture.tsx')['no-copper-text'], 0);
  assert.equal(countFindings('const mapStyle = { color: "#B8734F" };', 'fixture.ts')['no-copper-text'], 0);
});

test('counts presentation emoji, variation-selector emoji and keycaps only', () => {
  assert.equal(countFindings('const view = <p>© ® ™ ↔ ✓ ✕ →</p>;', 'fixture.tsx')['no-emoji'], 0);
  assert.equal(countFindings('const view = <p>✅ 😀</p>;', 'fixture.tsx')['no-emoji'], 2);
  assert.equal(countFindings('const view = <p>⚠️ ✔️ ❤️</p>;', 'fixture.tsx')['no-emoji'], 3);
  assert.equal(countFindings('const view = <p>1️⃣ #️⃣ *️⃣</p>;', 'fixture.tsx')['no-emoji'], 3);
  assert.equal(countFindings('.x::after { content: "⚠️"; }', 'fixture.css')['no-emoji'], 1);
});

test('scans raw literal source so unicode escapes allow digit converters', () => {
  const escaped = `const first = '${String.fromCharCode(92)}u0660'; const second = '${String.fromCharCode(92)}u0661';`;
  const converter = "const digits = '٠١٢٣٤٥٦٧٨٩'.indexOf(d);";
  assert.equal(countFindings(escaped, 'fixture.ts')['latin-digits'], 0);
  assert.equal(countFindings(converter, 'fixture.ts')['latin-digits'], 10);
});

test('skips test files for emoji and Arabic-Indic digits only', () => {
  const source = 'const view = <input className="text-red-700" aria-label="١ ✅" />;';
  const counts = countFindings(source, 'fixture.test.tsx');
  assert.equal(counts['no-emoji'], 0);
  assert.equal(counts['latin-digits'], 0);
  assert.equal(counts['named-colours-only'], 1);
});

test('labels accept aria names and wrapping labels and skip hidden inputs', () => {
  const source = `
    const view = <>
      <input aria-label="First" />
      <textarea aria-labelledby="second" />
      <label><input type="text" /></label>
      <label htmlFor={third}>Third</label><input id={third} />
      <input type="hidden" name="one" />
      <input type={'hidden'} name="two" />
    </>;
  `;
  assert.equal(countFindings(source, 'fixture.tsx').labels, 0);
  assert.equal(countFindings('const view = <input type="text" />;', 'fixture.tsx').labels, 1);
});

test('design-allow excuses one finding on the same or previous line and reports it', () => {
  const source = `// design-allow latin-digits: converter input
const first = '١';
const second = '٢'; // design-allow latin-digits: requested document
const third = '٣';`;
  const analysis = analyseSource(source, 'fixture.ts');
  assert.equal(analysis.findings['latin-digits'].length, 1);
  assert.equal(analysis.allowed.length, 2);
  assert.deepEqual(analysis.allowed.map((item) => item.reason), ['converter input', 'requested document']);
  assert.equal(analysis.allowed[0].line, 2);
  assert.equal(analysis.allowed[0].column, 16);
});

test('CSS allow comments work on the same line and never apply inside standard pieces', () => {
  const css = '/* design-allow named-colours-only: third-party map */ .x { color: #123456; }';
  const allowed = analyseSource(css, 'fixture.css');
  assert.equal(allowed.findings['named-colours-only'].length, 0);
  assert.equal(allowed.allowed.length, 1);
  const standard = analyseSource(css, 'src/components/ui/standard/fixture.css');
  assert.equal(standard.findings['named-colours-only'].length, 1);
  assert.equal(standard.allowed.length, 0);
});

test('one allow comment excuses only one finding', () => {
  const source = '// design-allow no-grey-boxes: legacy boundary\nalert("one"); alert("two");';
  const analysis = analyseSource(source, 'fixture.ts');
  assert.equal(analysis.allowed.length, 1);
  assert.equal(analysis.findings['no-grey-boxes'].length, 1);
  assert.equal(analysis.findings['no-grey-boxes'][0].column, 15);
});

test('records exact line and column locations and a hint for every check', () => {
  const analysis = analyseSource('const ok = 1;\nalert("stop");', 'fixture.ts');
  assert.deepEqual(analysis.findings['no-grey-boxes'][0], { offset: 14, line: 2, column: 1 });
  for (const id of CHECK_IDS) assert.ok(CHECK_HINTS[id].length > 10, id);
});

test('counts window and bare browser dialogs, not other properties or inert text', () => {
  const source = `
    window.confirm('Delete?');
    window.alert ( 'Saved' );
    window?.prompt('Name?');
    confirm(); alert(); prompt();
    object.confirm(); this.alert(); other.prompt();
    // window.confirm(); confirm();
    const text = "alert()";
    const view = <button onClick={() => window.confirm('Really?')}>Delete</button>;
  `;
  assert.equal(countGreyBoxes(source, 'sample.tsx'), 7);
});

test('ignores local functions and bindings with browser dialog names', () => {
  const source = `
    import { confirm } from './dialog';
    function alert() { alert(); }
    const prompt = () => prompt();
    confirm(); alert(); prompt();
  `;
  assert.equal(countGreyBoxes(source), 0);
});

test('respects parameters, nested scope, hoisting and declarations after calls', () => {
  const source = `
    function local(confirm) { confirm(); }
    function globalCall() { alert(); }
    {
      prompt();
      const prompt = () => undefined;
      alert();
      function alert() {}
    }
    prompt();
    alert();
  `;
  assert.equal(countGreyBoxes(source), 3);
});

test('handles destructuring, catch parameters and loop bindings', () => {
  const source = `
    const { confirm } = dialogs;
    confirm();
    try { alert(); } catch (alert) { alert(); }
    for (const prompt of prompts) { prompt(); }
  `;
  assert.equal(countGreyBoxes(source), 1);
});

test('counts browser globals, element access and wrapped callees', () => {
  const source = `
    globalThis.confirm('Delete?');
    self.alert('Saved');
    window['confirm']('Delete?');
    (window as any).confirm('Delete?');
    window!.alert('Saved');
    (window satisfies Window).prompt('Name?');
    ((globalThis)).prompt('Name?');
    ((self as any)!)['alert']('Saved');
    <Window>window['confirm']('Delete?');
    window[\`prompt\`]('Name?');
    (confirm as any)();
    (((alert!)))();
    object['confirm']();
    (globalThis as any).other();
    window[dialogName]('Not a fixed dialog name');
  `;
  assert.equal(countGreyBoxes(source), 12);
});

test('keeps local shadowing after unwrapping a bare callee', () => {
  const source = `
    function local(confirm) { (confirm as any)(); }
    const alert = () => undefined;
    (alert!)();
    (prompt satisfies typeof prompt)();
  `;
  assert.equal(countGreyBoxes(source), 1);
});

test('baseline renames and splits pass when the project total does not increase', () => {
  const baseline = { 'no-grey-boxes': { 'src/a.ts': 3 } };
  const renamed = compareBaseline({ 'no-grey-boxes': { 'src/b.ts': 3 } }, baseline);
  assert.deepEqual(renamed.problems, []);
  assert.deepEqual(renamed.changes, ['no-grey-boxes src/b.ts: new file']);
  assert.deepEqual(renamed.decreases, ['no-grey-boxes src/a.ts: 3 -> 0']);
  const split = compareBaseline({ 'no-grey-boxes': { 'src/a.ts': 2, 'src/a2.ts': 1 } }, baseline);
  assert.deepEqual(split.problems, []);
});

test('only a project-wide increase fails and file changes retain detail', () => {
  const baseline = { 'no-grey-boxes': { 'src/a.ts': 2, 'src/b.ts': 1 }, 'no-emoji': { 'src/a.ts': 1 } };
  const down = compareBaseline({ 'no-grey-boxes': { 'src/a.ts': 2 }, 'no-emoji': {} }, baseline);
  assert.deepEqual(down.problems, []);
  assert.deepEqual(down.decreases.sort(), [
    'no-emoji src/a.ts: 1 -> 0',
    'no-grey-boxes src/b.ts: 1 -> 0',
  ]);

  const up = compareBaseline({ 'no-grey-boxes': { 'src/a.ts': 3, 'src/new.ts': 1 } }, baseline);
  assert.deepEqual(up.problems, ['no-grey-boxes: project total 3 -> 4']);
  assert.deepEqual(up.changedFiles, [
    { check: 'no-grey-boxes', file: 'src/a.ts', before: 2, count: 3 },
    { check: 'no-grey-boxes', file: 'src/new.ts', before: 0, count: 1 },
  ]);
});

test('baseline update follows moves and refuses every project-total increase', () => {
  const baseline = { 'no-grey-boxes': { 'src/a.ts': 2, 'src/b.ts': 1 } };
  const moved = { 'no-grey-boxes': { 'src/a.ts': 2, 'src/new.ts': 1 } };
  assert.deepEqual(loweredBaseline(moved, baseline)['no-grey-boxes'], moved['no-grey-boxes']);
  const increased = { 'no-grey-boxes': { 'src/a.ts': 4, 'src/new.ts': 1 } };
  assert.throws(() => loweredBaseline(increased, baseline), /may only lower counts/);
  assert.throws(() => loweredBaseline({ 'no-emoji': { 'src/new.ts': 1 } }, baseline), /no-emoji/);
});

test('standard components may never enter the baseline or use allow comments', () => {
  const current = { 'no-emoji': { 'src/components/ui/standard/Example.tsx': 1 } };
  const baseline = { 'no-emoji': { 'src/components/ui/standard/Example.tsx': 1 } };
  const { problems } = compareBaseline(current, baseline);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /zero findings/);
});

test('source collection includes files directly in src and css files', () => {
  const directory = mkdtempSync(join(tmpdir(), 'design-check-'));
  try {
    mkdirSync(join(directory, 'nested'));
    writeFileSync(join(directory, 'root.ts'), 'alert("root");');
    writeFileSync(join(directory, 'nested', 'child.tsx'), 'const view = <input />;');
    writeFileSync(join(directory, 'nested', 'child.css'), '.x { color: #123456; }');
    const current = collectFindings(directory);
    const rootName = join(directory, 'root.ts').replaceAll('\\', '/');
    const childName = join(directory, 'nested', 'child.tsx').replaceAll('\\', '/');
    const cssName = join(directory, 'nested', 'child.css').replaceAll('\\', '/');
    assert.equal(current['no-grey-boxes'][rootName], 1);
    assert.equal(current.labels[childName], 1);
    assert.equal(current['named-colours-only'][cssName], 1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('rendered-check raw module parser accepts Vite JSON and template exports', () => {
  assert.equal(decodeRawModule('export default "line\\nnext";'), 'line\nnext');
  assert.equal(decodeRawModule('export default `const value = 1;\nconst text = "ok";`;'), 'const value = 1;\nconst text = "ok";');
});

test('rendered-check server reuse compares the served source with this worktree', async () => {
  const source = 'const preview = "this worktree";\n';
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/javascript');
    response.end(`export default ${JSON.stringify(source)};`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    const origin = `http://127.0.0.1:${address.port}`;
    await assertPreviewSource(origin, source);
    await assert.rejects(assertPreviewSource(origin, 'const preview = "other worktree";'), /another worktree/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('rendered-check default port comes from the operating system', async () => {
  const port = await freePort();
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
});
