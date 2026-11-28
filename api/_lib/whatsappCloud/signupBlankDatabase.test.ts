import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
// @ts-expect-error A plain script helper, shared with no build.
import { bootAssistantDatabase } from '../../../scripts/lib/assistant-database.mjs';
import { prepareSignupDatabase } from './signupTestDatabase';

describe('official signup blank-database replay', () => {
  it('boots and replays the signup and BSUID migrations on a second offline disposable database', async () => {
    let db: PGlite | undefined;
    try {
      db = await bootAssistantDatabase('./');
      await prepareSignupDatabase(db, false);
      for (const file of ['20261112700600_whatsapp_cloud_signup.sql', '20261112700700_whatsapp_cloud_bsuid_threads.sql', '20261128150000_whatsapp_cloud_secret_retry.sql']) {
        await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
      }
      expect((await db.query("select count(*)::int as count from public.app_whatsapp_cloud_lines")).rows[0]).toEqual({ count: 0 });
      expect((await db.query("select to_regprocedure('public.app_whatsapp_cloud_signup_begin(text,text,text,boolean)') is not null as present")).rows[0]).toEqual({ present: true });
    } finally {
      await db?.close();
    }
  }, 120_000);
});
