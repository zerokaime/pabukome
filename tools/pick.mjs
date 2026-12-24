// 毎週の自動の仕組み 4: 要約をつける案件をえらぶ。AIは使わない。
// えらび方（2026-12、運営者が決めた）:
//   要約がなく、一覧から外していない（hidden でない）案件のうち、締め切りまで14日以上あるもの（日本時間で、動かした日から数える）。
//   人口の多い順（data/sources.json の population。国はいつも1番。人口がわからないものは最後）。同じなら、締め切りの近い順。
//   数は、ふつう週に10件（PABUKOME_SUMMARIES で変えられる）。
//   near は、要約のない受付中の案件のうち、締め切りまで14日より短いもの（えらばない。毎週の知らせに、手で足す候補として出す）。
//   初回（12月25日）だけは、14日より短いものも、えらぶ対象にする（2026-12-19、運営者が決めた。weekly.mjs が minDays を渡す）。
// 使い方: node tools/pick.mjs [件数] [日付 2026-12-25]
import { pathToFileURL } from 'node:url';
import { loadCases, readJsonIf, todayJst } from './lib.mjs';

export const MIN_DAYS = 14;
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

export function populationOf(c, sources = readJsonIf('data/sources.json', [])) {
  if (c.level === '国') return Infinity;
  const s = sources.find((x) => x.level === c.level && (x.pref ?? '') === (c.pref ?? '') && (c.level !== '市区町村' || (x.city ?? '') === (c.city ?? '')));
  return Number.isFinite(s?.population) ? s.population : null;
}

export function pick({ today = todayJst(), count = Number(process.env.PABUKOME_SUMMARIES || 10), cases = loadCases(), minDays = MIN_DAYS } = {}) {
  const sources = readJsonIf('data/sources.json', []);
  const base = cases
    .filter((c) => !c.hidden && !c.summary && c.end && days(today, c.end) >= 0)
    .map((c) => ({ c, pop: populationOf(c, sources), left: days(today, c.end) }));
  const all = base
    .filter((x) => x.left >= minDays)
    .sort((a, b) => (b.pop ?? -1) - (a.pop ?? -1) || a.c.end.localeCompare(b.c.end) || a.c.id.localeCompare(b.c.id));
  const near = base.filter((x) => x.left < minDays).sort((a, b) => a.left - b.left || (b.pop ?? -1) - (a.pop ?? -1) || a.c.id.localeCompare(b.c.id));
  return { chosen: all.slice(0, count), rest: all.slice(count), all, near };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [n, day] = process.argv.slice(2);
  const today = day ?? todayJst();
  const { chosen, rest, near } = pick({ today, ...(n && { count: Number(n) }) });
  const line = ({ c, pop, left }) => `${c.id}  ${[c.pref, c.city].filter(Boolean).join(' ') || '国'}  人口 ${pop === Infinity ? '（国）' : pop?.toLocaleString() ?? 'わからない'}  締め切り ${c.end}（あと${left}日）`;
  console.log(`${today} にえらぶもの（${chosen.length}件）:\n${chosen.map(line).join('\n')}`);
  if (rest.length) console.log(`\n次の候補:\n${rest.map(line).join('\n')}`);
  if (near.length) console.log(`\n締め切りまで${MIN_DAYS}日より短いもの（えらばない）:\n${near.map(line).join('\n')}`);
}
