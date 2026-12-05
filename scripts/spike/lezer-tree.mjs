/** lezer-tree.mjs — Lezer の木をそのまま見る：node scripts/spike/lezer-tree.mjs "ソース" … */
import { parser } from '@lezer/javascript';
for (const src of process.argv.slice(2)) { console.log(JSON.stringify(src)); console.log('   ', parser.parse(src).toString()); }
