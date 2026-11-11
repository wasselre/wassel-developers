import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  CHECK_IDS,
  collectFindings,
  compareBaseline,
  countFindings,
  countGreyBoxes,
  loweredBaseline,
} from './check-design.mjs';

const fixtures = [
  ['no-browser-date', 'const view = <><input type="date" /><input type={\'time\'} /></>;', 'const view = <input type="text" aria-label="Name" />;', 2],
  ['no-browser-dropdown', 'const view = <select aria-label="Choice" />;', 'const view = <div>Choice</div>;', 1],
  ['no-grey-boxes', 'window.confirm("Delete?"); alert("Saved");', 'function confirm() {} confirm(); object.alert();', 2],
  ['no-hand-made-popups', 'const a = <div className="fixed inset-0" />; const css = `.cover { position: fixed; inset: 0; }`;', 'const a = <div className="fixed bottom-0" />; const css = `.bar { position: fixed; bottom: 0; }`;', 2],
  ['named-colours-only', 'const colour = "#123456";', 'const colour = "#F8F5E9"; const border = "rgba(107, 66, 38, 0.20)";', 1],
  ['no-copper-text', 'const view = <p style={{ color: \'#B8734F\' }}>Text</p>;', 'const view = <p style={{ color: \'#6B4226\' }}>Text</p>;', 1],
  ['no-emoji', 'const view = <p>Saved ✅</p>;', 'const view = <p>تم الحفظ</p>;', 1],
  ['latin-digits', 'const view = <p>١٢٣</p>;', 'const view = <p>123</p>;', 3],
  ['labels', 'const view = <input id="name" />;', 'const view = <><label htmlFor="name">Name</label><input id="name" /></>;', 1],
];

for (const [id, failing, passing, expected] of fixtures) {
  test(`${id}: failing and passing fixtures`, () => {
    assert.equal(countFindings(failing, 'fixture.tsx')[id], expected);
    assert.equal(countFindings(passing, 'fixture.tsx')[id], 0);
  });
}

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

test('copper tokens are rejected for text but allowed for rings and icons', () => {
  assert.equal(countFindings('.label { color: var(--standard-copper); }', 'fixture.css')['no-copper-text'], 1);
  assert.equal(countFindings('.button { outline-color: var(--standard-copper); }', 'fixture.css')['no-copper-text'], 0);
  assert.equal(countFindings('const view = <p className="text-[#B8734F]">Text</p>;', 'fixture.tsx')['no-copper-text'], 1);
});

test('labels accept aria names and wrapping labels', () => {
  const source = `
    const view = <>
      <input aria-label="First" />
      <textarea aria-labelledby="second" />
      <label><input type="text" /></label>
      <label htmlFor={third}>Third</label><input id={third} />
    </>;
  `;
  assert.equal(countFindings(source, 'fixture.tsx').labels, 0);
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

test('baseline increase and new file fail, while a decrease asks to lower the baseline', () => {
  const baseline = { 'no-grey-boxes': { 'src/a.ts': 2, 'src/b.ts': 1 }, 'no-emoji': { 'src/a.ts': 1 } };
  const down = compareBaseline({ 'no-grey-boxes': { 'src/a.ts': 2 }, 'no-emoji': {} }, baseline);
  assert.deepEqual(down.problems, []);
  assert.deepEqual(down.decreases.sort(), [
    'no-emoji src/a.ts: 1 -> 0',
    'no-grey-boxes src/b.ts: 1 -> 0',
  ]);

  const up = compareBaseline({ 'no-grey-boxes': { 'src/a.ts': 3, 'src/new.ts': 1 } }, baseline);
  assert.deepEqual(up.problems.sort(), [
    'no-grey-boxes src/a.ts: 2 -> 3',
    'no-grey-boxes src/new.ts: new file with 1',
  ]);
});

test('baseline update lowers counts without raising them or admitting new files', () => {
  const baseline = { 'no-grey-boxes': { 'src/a.ts': 2, 'src/b.ts': 1 } };
  const current = { 'no-grey-boxes': { 'src/a.ts': 4, 'src/b.ts': 0, 'src/new.ts': 1 } };
  assert.deepEqual(loweredBaseline(current, baseline)['no-grey-boxes'], { 'src/a.ts': 2 });
});

test('standard components may never enter the baseline', () => {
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
