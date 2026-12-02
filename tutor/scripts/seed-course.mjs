import { readFileSync, writeFileSync } from 'node:fs';

const course = JSON.parse(readFileSync(new URL('../course-seed.json', import.meta.url), 'utf8'));
const tables = [
  ['curriculum_phrases', course.phrases, 'id lesson display_order kannada roman english usage breakdown review_status'],
  ['curriculum_numbers', course.numbers, 'id numeral group_id kannada roman alar supporting review_status'],
  ['curriculum_decks', course.decks, 'id display_order title'],
  ['curriculum_flashcards', course.flashcards, 'id deck_id display_order headword roman english alar example review_status'],
];

const sql = ['begin;'];
for (const [table, rows, fieldString] of tables) {
  const fields = fieldString.split(' ');
  const updates = fields.slice(1).map(field => `${field} = excluded.${field}`).join(', ');
  const payload = JSON.stringify(rows);
  if (payload.includes('$anna_course$')) throw Error('The SQL quoting delimiter appears in the curriculum');
  sql.push(`insert into public.${table} (${fields.join(', ')})
    select ${fields.join(', ')} from jsonb_populate_recordset(null::public.${table}, $anna_course$${payload}$anna_course$::jsonb)
    on conflict (id) do update set ${updates};`);
}
sql.push('commit;');
const output = sql.join('\n') + '\n';
if (process.argv[2]) writeFileSync(process.argv[2], output);
else process.stdout.write(output);
