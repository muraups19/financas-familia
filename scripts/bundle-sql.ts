/** Concatenates supabase/migrations/*.sql into supabase/setup.sql (one paste in the Supabase SQL Editor). */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const dir = 'supabase/migrations';
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const parts = files.map((f) => `-- >>>>>>>>>> ${f}\n${readFileSync(`${dir}/${f}`, 'utf8').trim()}\n`);
writeFileSync('supabase/setup.sql', [
  '-- Finanças da Família — setup completo do banco (gerado por `npm run sql:bundle`; não edite à mão).',
  '-- Cole TUDO no Supabase → SQL Editor → Run, uma única vez, num projeto novo.',
  '-- Atualizações futuras: rode apenas as migrações novas de supabase/migrations/.',
  '',
  ...parts,
  "-- reload the Data API schema cache so the new functions are visible immediately",
  "notify pgrst, 'reload schema';",
  '',
].join('\n'));
console.log(`supabase/setup.sql ← ${files.join(', ')}`);
