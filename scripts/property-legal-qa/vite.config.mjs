// Disposable synthetic PostgreSQL + actual field/inventory components. No remote client.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { createInventoryDatabase, ids } from '../inventory-qa/database.mjs';
const db = await createInventoryDatabase(resolve('node_modules/@electric-sql/pglite/dist/index.js'));
await db.exec('ALTER TABLE models ADD COLUMN updated_at timestamptz DEFAULT now()');
const models = (await db.query('SELECT * FROM models')).rows;
const unit = models.find(model => model.name === 'units');
unit.schema.sections[0].fields.push({ id: 'floor', name: 'floor', type: 'dropdown', options: [
  { id: 'ground', value: 'ارضي', label_ar: 'أرضي', label_en: 'Ground' },
  { id: 'first', value: 'اول', label_ar: 'أول', label_en: '1st' },
  { id: 'second', value: '2', label_ar: 'ثاني', label_en: '2nd' },
] });
unit.schema.sections[0].label_ar = 'التصميم الداخلي';
unit.schema.sections[0].label_en = 'Layout';
unit.schema.sections[0].fields.push({ id:'components',name:'unit_components',type:'multiselect',label_ar:'مكونات الوحدة',label_en:'Unit Components',options:[
  {id:'kitchen',value:'مطبخ',label_ar:'مطبخ',label_en:'Kitchen'},
] });
await db.query('UPDATE models SET schema=$1 WHERE id=$2', [unit.schema, unit.id]);
await db.exec(readFileSync(resolve('supabase/migrations/20261006062931_property_legal_fields.sql'), 'utf8'));
await db.exec(readFileSync(resolve('supabase/migrations/20261006064052_unit_component_quantities.sql'), 'utf8'));
await db.query("UPDATE records SET data=data || $1::jsonb WHERE id=$2", [{ unit_levels: ['ارضي','اول'], farz_unit_id: '0002007253152',unit_components:['مطبخ'] }, ids.unit]);
export default defineConfig({
  plugins: [react(), { name: 'property-legal-fixture', configureServer(server) {
    server.middlewares.use(async (req,res,next) => {
      if (!req.url.startsWith('/.inventory-qa/')) return next();
      res.setHeader('Content-Type','application/json');
      if (req.url === '/.inventory-qa/bootstrap') {
        res.end(JSON.stringify({ ids,
          models: (await db.query('SELECT * FROM models')).rows.map(model => ({ ...model,
            label_ar: model.name, label_en: model.name, icon: 'Building2', card_config: {}, maps_config: {} })),
          records: (await db.query('SELECT * FROM records')).rows,
          users: (await db.query('SELECT * FROM users')).rows,
        }));
      } else if (req.url === '/.inventory-qa/component-save') {
        try {
          const chunks=[]; for await (const chunk of req) chunks.push(chunk);
          const value=JSON.parse(Buffer.concat(chunks).toString());
          const result=await db.query('UPDATE records SET data=data || $1::jsonb WHERE id=$2 RETURNING *',[
            {unit_component_counts:value},ids.unit,
          ]);
          res.end(JSON.stringify({data:result.rows[0],error:null}));
        } catch(error) {res.end(JSON.stringify({data:null,error:error.message}));}
      } else res.end(JSON.stringify({ data: [], error: null }));
    });
  } }],
  resolve: { alias: [
    { find: '@/lib/supabase', replacement: resolve('scripts/inventory-qa/supabase.ts') },
    { find: '@', replacement: resolve('src') },
  ], dedupe: ['react','react-dom'] },
  define: { __BUILD_VERSION__: JSON.stringify('property-legal-local-qa') },
  server: { host: '127.0.0.1', port: 5189, strictPort: true },
});
