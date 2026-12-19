// 下書きが作られた回数を、回数を数える場所（tools/counter/worker.js）から取ってきて、data/counts.json に書く。AIは使わない。
// 使い方: node tools/count.mjs （build.mjs の前に動かす）
// data/site.json の counterUrl が空なら、何もしない。取れなかったときは、前の数をそのまま残す。
import { writeFileSync } from 'node:fs';
import { at, loadCases, readJson, todayJst } from './lib.mjs';

const site = readJson('data/site.json');
if (!site.counterUrl) {
  console.log('回数は数えていない（data/site.json の counterUrl が空）。何もしなかった');
  process.exit(0);
}

let got;
try {
  const res = await fetch(`${new URL(site.counterUrl).origin}/counts`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; pabukome-count)' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`返事が ${res.status}`);
  got = (await res.json()).cases;
  if (!got || typeof got !== 'object') throw new Error('返事の形がちがう');
} catch (e) {
  console.error(`回数を取れなかった（${e.message}）。data/counts.json は、前のまま`);
  process.exit(1);
}

// いまある案件の数だけを残す。でたらめな id の数は、入れない
const cases = {};
for (const c of loadCases()) {
  const n = got[c.id];
  if (Number.isInteger(n) && n > 0) cases[c.id] = n;
}
writeFileSync(at('data/counts.json'), `${JSON.stringify({ date: todayJst(), cases }, null, 2)}\n`);
console.log(`${todayJst()} の回数を書いた。数のある案件は ${Object.keys(cases).length}件、合わせて ${Object.values(cases).reduce((a, b) => a + b, 0)}回`);
