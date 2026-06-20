// Concatenate all migrations (in order) into one file you can paste into the
// Supabase cloud SQL Editor. Run: node scripts/build-prod-bundle.js
// Output: supabase/_prod_bundle.sql (gitignored — regenerate any time).
const fs = require('fs');
const path = require('path');

const MIG = path.join(__dirname, '..', 'supabase', 'migrations');
const OUT = path.join(__dirname, '..', 'supabase', '_prod_bundle.sql');

const files = fs
  .readdirSync(MIG)
  .filter((f) => f.endsWith('.sql'))
  .sort(); // zero-padded names sort in apply order (base_schema first)

let out =
  '-- ============================================================\n' +
  '-- TbiliDog — full production schema bundle (generated)\n' +
  '-- Paste into Supabase cloud SQL Editor and Run, OR prefer:\n' +
  '--   npx supabase link --project-ref <ref> && npx supabase db push\n' +
  '-- ============================================================\n\n';

for (const f of files) {
  out += `\n-- ===== ${f} =====\n`;
  out += fs.readFileSync(path.join(MIG, f), 'utf8').trimEnd() + '\n';
}

fs.writeFileSync(OUT, out);
console.log(`Bundled ${files.length} migrations -> ${OUT}`);
console.log(files.join('\n'));
