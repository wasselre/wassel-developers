import { describe, expect, it } from 'vitest';
import { piecesOf, templateOf } from './CodeBuilder';

describe('code pieces', () => {
  it('turns a template into pieces and back', () => {
    const t = '{building}-{floor}{seq:02}';
    expect(piecesOf(t)).toEqual([{ kind: 'building' }, { kind: 'text', text: '-' }, { kind: 'floor' }, { kind: 'seq', digits: 2 }]);
    expect(templateOf(piecesOf(t))).toBe(t);
    expect(templateOf(piecesOf('U{seq}'))).toBe('U{seq:01}');
    expect(templateOf([{ kind: 'text', text: 'A{b}' }, { kind: 'number' }])).toBe('Ab{number}');
  });
});
