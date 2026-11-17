import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PageReadSchema, ProjectReadSchema, RoomCountSchema, SheetMapSchema } from '../prompts';

/** Fields whose JSON schema is a union (a type list or anyOf), as the API counts them for structured output. */
function unionCount(node: unknown): number {
  if (!node || typeof node !== 'object') return 0;
  const n = node as Record<string, unknown>;
  const here = (Array.isArray(n.type) && n.type.length > 1) || Array.isArray(n.anyOf) || Array.isArray(n.oneOf) ? 1 : 0;
  return here + Object.values(n).reduce<number>((sum, v) => sum + (Array.isArray(v) ? v.reduce<number>((s, x) => s + unionCount(x), 0) : unionCount(v)), 0);
}

describe('structured-output schemas stay within the API limit (release review RV-12)', () => {
  it.each([['read_page', PageReadSchema], ['count_rooms', RoomCountSchema], ['map_sheet', SheetMapSchema], ['read_project', ProjectReadSchema]] as const)(
    '%s has at most 16 union-typed fields', (_name, schema) => {
      expect(unionCount(z.toJSONSchema(schema as z.ZodType))).toBeLessThanOrEqual(16);
    });
});
