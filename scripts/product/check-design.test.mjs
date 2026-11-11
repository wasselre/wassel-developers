import test from 'node:test';
import assert from 'node:assert/strict';
import { baselineProblems, countGreyBoxes } from './check-design.mjs';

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

test('baseline allows decreases and removals but rejects increases and new files', () => {
  const baseline = { 'src/a.ts': 2, 'src/b.ts': 1 };
  assert.deepEqual(baselineProblems({ 'src/a.ts': 1 }, baseline), []);
  assert.deepEqual(baselineProblems({ 'src/a.ts': 3, 'src/new.ts': 1 }, baseline), [
    'src/a.ts: 2 -> 3',
    'src/new.ts: new file with 1 grey box',
  ]);
});
