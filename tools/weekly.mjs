// 毎週の自動の仕組み（GitHub Actions が、毎週木曜の午前1時に動かす。.github/workflows/weekly.yml）
// 順に: 1 見る（watch）→ 2 さがす（scout）→ 3 案件を作る（intake）→ 4 締め切りと出し方の確かめ（check.mjs）
//       → 5 要約をつける案件をえらぶ（pick）→ 6 要約（summarize）。最後に、プルリクエストの本文を書く。
// 使い方: node tools/weekly.mjs [本文を書くファイル]
// 環境変数:
//   ANTHROPIC_API_KEY   APIのキー（GitHub の Secrets から。ファイルに書かない）
//   PABUKOME_SUMMARIES  要約をつける数（ふつう10。2026-12-24 に、5から変えた）
//   PABUKOME_MAX_USD    1回で使ってよいドル（ふつう40。2026-12-24 に、25から変えた）
//   PABUKOME_DRY=1      試しだけ。AIを使わず、見る と えらぶ と、原文のPDFの文字が取れるかの確かめだけをして、本文を書く。記録も案件も書かない
//   PABUKOME_ONLY=案件のid  その1件だけに要約をつける（AIを使う。本番の前の試しや、手で足すとき）。さがす、案件を作る、締め切りの確かめ、はしない。前の週の記録も書かない
//   PABUKOME_TRIAL=1    試し（PABUKOME_ONLY といっしょに）。モデルや effort をくらべるために、要約のある案件でも作る。結果は data/trials に置き、案件のファイルは元にもどす
//   PABUKOME_SUMMARY_MODEL、PABUKOME_SUMMARY_EFFORT  要約のモデルと effort を変える（空なら claude-opus-5-6 と medium）
//   PABUKOME_MODEL      さがす係と、案件づくりのモデルを変える（空なら claude-opus-5-5）
//   PABUKOME_MINUTES    この分数をすぎたら、新しい要約を始めない（ふつう240）
//   PABUKOME_MAX_NEW    1回で作る新しい案件の上限（ふつう10）
//   PABUKOME_MAX_NEW_FIRST  初回（前の週の記録がないとき）の上限（ふつう30。いま募集中で、まだ載せていない案件を、真っ先に拾うため）
//   初回は、要約をえらぶときも、締め切りまで14日より短い案件を外さない（2026-12-19、運営者が決めた）
//   PABUKOME_TODAY      日付を決めて動かす（試し用）
//   PABUKOME_MOCK       APIを呼ばずに、まねの答えを使う（試し用。ai.mjs を見る）
// 終わりの番号: APIのエラーで止まったときと、えらんだ案件の要約が1件もできなかったときは 1（本文は書いてから）。GitHub が、失敗をメールで知らせる。
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ledger, ledgerText, MAX_USD, StopError, SUMMARY_MODEL as MODEL } from './ai.mjs';
import { intake } from './intake.mjs';
import { at, jaDate, loadCases, readJson, readJsonIf, ROOT, todayJst } from './lib.mjs';
import { MIN_DAYS, pick } from './pick.mjs';
import { scoutPage, sift } from './scout.mjs';
import { summarize, tryPdf } from './summarize.mjs';
import { excerpt, pageLines, pagesOf, saveState, TARGET, watch, watchLines } from './watch.mjs';

const t0 = Date.now();
const today = process.env.PABUKOME_TODAY || todayJst();
const bodyFile = process.argv[2] || process.env.PABUKOME_PR_BODY || join(tmpdir(), 'pabukome-pr-body.md');
const dry = process.env.PABUKOME_DRY === '1';
const only = (process.env.PABUKOME_ONLY ?? '').trim();
const trial = process.env.PABUKOME_TRIAL === '1';
// 標的だけ（PABUKOME_TARGETS=1）: 見る と さがす をとばして、data/targets.json のまちだけに、案件と要約を作る
const targets = process.env.PABUKOME_TARGETS === '1' ? readJsonIf('data/targets.json', []) : null;
const MAX_NEW = Number(process.env.PABUKOME_MAX_NEW || 10);
const MINUTES = Number(process.env.PABUKOME_MINUTES || 240);
const COUNT = Number(process.env.PABUKOME_SUMMARIES || 10);
const log = (s) => console.log(s);
const minutes = () => Math.round((Date.now() - t0) / 60000);
const placeOf = (c) => (c.level === '国' ? '国' : [c.pref, c.city].filter(Boolean).join(' '));
const short = (s, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);

const R = { stop: null, errors: [], scouted: 0, dup: [], ended: [], created: [], hidden: [], skipped: [], checkBad: [], checkLook: [], checkNote: '', done: [], failed: [], waiting: [] };

// ---- 1件だけ（PABUKOME_ONLY） ----
if (only) { await onlyOne(only); process.exit(); }

// ---- 1 見る ----
log(`# 1 見る（${today}）`);
const w = targets ? { old: readJsonIf('data/watch-state.json', { pages: {}, seen: {} }), pages: [] } : await watch({ log, today });
const ws = targets ? { head: `標的だけの実行です（data/targets.json の ${targets.length}件）。見る と さがす は、とばしました`, failed: [] } : watchLines(w);
log(ws.head);
// 初回: 前の週の記録がない（試しだけの実行は記録を書かないので、初回のまま）
const first = !targets && !Object.keys(w.old.pages ?? {}).length;
const maxNew = targets ? targets.length : first ? Number(process.env.PABUKOME_MAX_NEW_FIRST || 30) : MAX_NEW;
const minDays = first ? 0 : MIN_DAYS;
if (first) log(`初回なので、新しい案件は${maxNew}件まで作る。要約は、締め切りまでの日数で外さずにえらぶ`);

// ---- 2 さがす ----
const done = new Set();
const seen = {};
const items = [];
if (targets) for (const t of targets) {
  const source = { id: `target-${t.pref}-${t.city ?? ''}`, name: [t.pref, t.city].filter(Boolean).join(' '), level: t.level, pref: t.pref, city: t.city ?? '' };
  items.push({ title: t.title, url: t.url, status: '受付中', end: t.end ?? '', source, from: { url: t.url, what: '標的' } });
}
if (!dry) {
  log('# 2 さがす');
  for (const pg of w.pages.filter((p) => p.fresh?.length)) {
    if (R.stop) break;
    try {
      const found = await scoutPage(pg, { today });
      items.push(...found);
      done.add(pg.page.url);
      R.scouted++;
      if (found.length) log(`  ${pg.source.name}: ${found.map((x) => `${x.title}（${x.status}）`).join('、')}`);
    } catch (e) {
      if (e instanceof StopError) R.stop = e;
      else R.errors.push(`さがす: ${pg.source.name} ${pg.page.url}: ${e.message}`);
    }
  }
}

// ---- 3 案件を作る ----
const s = sift(items, { today, cases: loadCases(), seen: w.old.seen ?? {} });
R.dup = s.dup;
R.ended = s.ended;
if (!dry && !R.stop) log(`# 3 案件を作る（候補 ${s.fresh.length}）`);
// 締め切りの近い順に作る（上限をこえて次の週に回るのは、締め切りの遠いもの）。日付のないものは最後
const fresh = [...s.fresh].sort((a, b) => (a.end || '9999').localeCompare(b.end || '9999'));
for (const [i, cand] of fresh.entries()) {
  // 作れなかったものは、見つけたページを「読んだ」にしない（次の週に、もう一度さがす）
  if (dry) break;
  if (R.stop || i >= maxNew) { done.delete(cand.from.url); continue; }
  try {
    const r = await intake(cand, { today });
    if (r.skip) {
      R.skipped.push({ cand, reason: r.skip });
      // たまたま失敗しただけのものは、「読んだ」にしない（次の週に、もう一度見る）
      if (r.retry) done.delete(cand.from.url);
      else if (cand.url) seen[cand.url] = { date: today, why: short(r.skip, 100) };
    } else if (r.hidden) {
      R.hidden.push({ c: r.c, file: r.file, reason: r.hidden });
    } else {
      R.created.push({ c: r.c, file: r.file, cand });
    }
    log(`  ${cand.title}: ${r.skip ? `作らない（${r.skip}）` : r.hidden ? `外した（${r.hidden}）` : `作った ${r.file}`}`);
  } catch (e) {
    done.delete(cand.from.url);
    if (e instanceof StopError) R.stop = e;
    else R.errors.push(`案件づくり: ${cand.title} ${cand.url}: ${e.message}`);
  }
}

// ---- 4 締め切りと出し方の確かめ（check.mjs。すでにある案件も、ぜんぶ見る） ----
if (!dry) {
  log('# 4 締め切りと出し方の確かめ');
  const ck = spawnSync(process.execPath, [join(ROOT, 'tools/check.mjs')], { cwd: ROOT, encoding: 'utf8' });
  // さいごまで動いたか。とちゅうで止まったときは、前の週の結果が残っているので、使わない
  const ran = /件を確かめました/.test(ck.stdout ?? '');
  const res = ran ? readJsonIf('data/check-log.json', { results: {} }) : { results: {} };
  if (!ran) R.checkNote = `check.mjs が、さいごまで動かなかった（${short(ck.error?.message ?? ck.stderr ?? '', 200)}）。新しい案件は、どれも確かめられないので、外した`;
  for (const x of [...R.created]) {
    const r = res.results?.[x.c.id];
    if (!r?.ok) {
      // 新しい案件は、今回の確かめで○になったものだけを残す。ページが開けなかっただけのものは、次の週に、もう一度見る
      const retry = !r || /^開けない/.test(r.note);
      R.created.splice(R.created.indexOf(x), 1);
      R.hidden.push({ c: x.c, file: x.file, retry, reason: `${today}に、自動で作ったが外した（${r ? `check.mjs で×: ${r.note}` : '締め切りの確かめが、動かなかった'}${retry ? '。次の週に、もう一度見る' : ''}）` });
      if (retry) done.delete(x.cand.from.url);
    } else if (r.look) x.look = r.look;
  }
  const fresh = new Set([...R.created, ...R.hidden].map((x) => x.c.id));
  for (const [id, r] of Object.entries(res.results ?? {})) if (!fresh.has(id)) {
    if (!r.ok) R.checkBad.push(`${id}: ${r.note}`);
    if (r.look?.length) R.checkLook.push(`${id}: ${r.look.join('、')}`);
  }
  // 外した案件のファイルは、入れない（hidden のファイルは GitHub に置かない決まり）。中身は、本文に書く
  for (const x of R.hidden) {
    if (x.c.page && !x.retry) seen[x.c.page] = { date: today, why: short(x.reason, 100) };
    rmSync(at(x.file), { force: true });
  }
}

// ---- 5 えらぶ、6 要約 ----
const picked = pick({ today, count: COUNT, cases: loadCases(), minDays });
const { rest, near } = targets ? { rest: [], near: [] } : picked;
// 標的だけのときは、標的のまちの、要約のない受付中の案件ぜんぶを、締め切りの近い順に（14日の決まりは使わない）
const isTarget = (c) => targets.some((t) => t.level === c.level && t.pref === c.pref && (t.city ?? '') === (c.city ?? ''));
const chosen = targets ? loadCases().filter((c) => !c.summary && !c.hidden && c.end >= today && isTarget(c)).sort((a, b) => a.end.localeCompare(b.end)).slice(0, COUNT).map((c) => ({ c })) : picked.chosen;
R.waiting = rest;
R.near = near;
log(`# 5 えらぶ: ${chosen.map(({ c }) => c.id).join('、') || 'なし'}`);
for (const { c } of chosen) {
  if (dry) {
    // お金を使わずに、原文を取ってきて、文字が取れるか（PDFの道具が動くか）だけを見る
    const t = await tryPdf(c);
    if (t.ok) R.pdfOk = (R.pdfOk ?? 0) + 1;
    const reason = `試しだけの実行なので、要約は作っていない。原文は${t.ok ? `読めた（「${t.doc.text}」${t.pages}枚、1枚あたり${t.chars}文字、ページのずれ ${t.offset}、AIに渡すときは${t.parts}つに分ける）` : `読めなかった（${t.reason}）`}`;
    log(`  ${c.id}: ${reason}`);
    R.failed.push({ c, reason });
    continue;
  }
  if (R.stop) { R.failed.push({ c, reason: `とちゅうで止めた（${R.stop.message}）` }); continue; }
  if (minutes() > MINUTES) { R.failed.push({ c, reason: `時間切れ（${MINUTES}分をすぎた）。次の週に回す` }); continue; }
  log(`# 6 要約: ${c.id}`);
  try {
    const r = await summarize(c, { today, log });
    (r.ok ? R.done : R.failed).push({ c, ...r });
    log(`  ${r.ok ? `できた。${r.verify}` : `できなかった: ${r.reason}`}（${r.usd.toFixed(2)}ドル）`);
  } catch (e) {
    if (e instanceof StopError) { R.stop = e; R.failed.push({ c, reason: `とちゅうで止めた（${e.message}）` }); }
    else R.failed.push({ c, reason: e.message });
  }
}

// ---- 記録を書く ----
if (!dry && !targets) saveState(w, done, seen);

// ---- プルリクエストの本文 ----
const L = [];
// 1つの項目は「- 」で始まる。2行目からは、呼ぶ側で、空白2つで字下げしておく
const sec = (title, items, empty) => {
  L.push('', `## ${title}`);
  if (items.length) L.push(...items.map((l) => (l.startsWith('  ') ? l : `- ${l}`)));
  else if (empty) L.push(empty);
};
const indent = (s) => s.split('\n').map((l) => (l ? `  ${l}` : l)).join('\n');
L.push(dry ? `毎週の自動の確認の、試しです（${jaDate(today)}）。AIは使わず、記録も案件も書いていません。プルリクエストも作りません。` : `毎週の自動の確認です（${jaDate(today)}）。マージすると、公開されます。マージの前に、いちばん下の「運営者が見ること」を読んでください。`);
sec('見たページ', [ws.head, `AIに読ませたページ ${R.scouted}（障害や福祉の言葉がある行が、新しく出たページだけ）`]);
sec(`開けずにとばしたページ（${ws.failed.length}）`, ws.failed, 'なし');
sec(
  `新しく拾った案件（${R.created.length}。公開する）`,
  R.created.flatMap(({ c, file, cand, look }) => [
    `**${placeOf(c)} ${c.short}**（${c.end ? `締め切り ${c.end}` : 'これから'}）${c.page} → \`${file}\``,
    ...(cand.replaces ? [`  - 「これから」の案件 \`${cand.replaces}\` が始まったものです。古いファイルをどうするか、決めてください。`] : []),
    ...(look ? [`  - 公式ページで見つからなかったもの（${look}）。たしかめてください。`] : []),
  ]),
  'なし',
);
sec(
  `外した案件（${R.hidden.length}。公開しない。ファイルは入れていない）`,
  R.hidden.map(({ c, reason }) =>
    [
      `${placeOf(c)} ${c.name} ${c.page}: ${reason}`,
      indent(['<details><summary>作ったデータ（直して足すときに使う）</summary>', '', '```json', JSON.stringify({ ...c, hidden: undefined }, null, 2), '```', '</details>'].join('\n')),
    ].join('\n'),
  ),
  'なし',
);
sec('拾ったが、作らなかったもの', [
  ...(R.dup.length ? [`もう載せている案件と同じ、または前の週に外したもの: ${R.dup.length}件（${[...new Set(R.dup.map((x) => x.have))].join('、')}）`] : []),
  ...(R.ended.length ? [`受付が終わったもの、日付がわからないもの: ${R.ended.length}件`] : []),
  ...R.skipped.map(({ cand, reason }) => `${cand.source.name}「${cand.title}」${cand.url}: ${reason}`),
  ...(s.fresh.length > maxNew ? [`1回で作る上限（${maxNew}件）をこえた ${s.fresh.length - maxNew}件は、次の週に回した（締め切りの遠いものから）`] : []),
], 'なし');
sec(
  `要約をつけた案件（${R.done.length}）`,
  R.done.map(({ c, doc, pages, topics, issues, verify, usd }) => `**${placeOf(c)} ${c.short}**: 原文「${doc.text}」${pages}枚、話題 ${topics}。意味の確かめで ${issues}件の指摘${issues ? '（AIが直した）' : ''}。${verify}（${usd.toFixed(2)}ドル）`),
  'なし',
);
sec(`要約をつけられなかった案件（${R.failed.length}）`, R.failed.map(({ c, reason, usd }) => `${placeOf(c)} ${c.short}（${c.id}）: ${reason}${usd ? `（${usd.toFixed(2)}ドル）` : ''}`), 'なし');
// 受付中で、要約をつけなかった案件（今週の枠からもれたもの）。運営者が手で足す候補
const newIds = new Set(R.created.map((x) => x.c.id));
const popText = (pop) => (pop === Infinity ? '国' : pop ? `人口 ${pop.toLocaleString('ja-JP')}` : '人口 わからない');
const cand = ({ c, pop, left }) => `  - ${newIds.has(c.id) ? '【今週拾った】' : ''}${placeOf(c)} ${c.short}（締め切り ${c.end}、あと${left}日、${popText(pop)}）${c.page} \`${c.id}\``;
sec(
  `受付中で、要約をつけなかった案件（${R.waiting.length + R.near.length}。手で足す候補）`,
  [
    ...(R.waiting.length ? [first ? `${COUNT}件の枠からもれたもの（初回なので、締め切りまでの日数では外していない。人口の多い順。来週からは、締め切りまで${MIN_DAYS}日以上のものだけが候補）:` : `${COUNT}件の枠からもれたもの（締め切りまで${MIN_DAYS}日以上。人口の多い順。来週の候補）:`, ...R.waiting.map(cand)] : []),
    ...(R.near.length ? [`締め切りまで${minDays}日より短いもの（締め切りの近い順。自動では要約をつけない）:`, ...R.near.map(cand)] : []),
  ],
  'なし',
);
sec('締め切りと出し方の確かめ（check.mjs）', dry ? ['試しだけなので、動かしていない'] : [...(R.checkNote ? [R.checkNote] : []), ...R.checkBad.map((x) => `×（すでにある案件）${x}`), ...R.checkLook.map((x) => `見なおす（すでにある案件。公式ページで見つからなかったもの）${x}`)], '×はありません。');
sec('AIの利用', [
  ...ledgerText(),
  `1回の上限 ${MAX_USD}ドル（PABUKOME_MAX_USD で変えられる）。金額は、使ったトークンに、表の値段をかけた見込みです。本当の金額は Console で見てください。`,
  ...(R.stop ? [`**止まった理由: ${R.stop.message}**${R.stop.kind === 'budget' ? '' : '（この実行は「失敗」になり、GitHub からメールが届きます）'}`] : []),
  ...R.errors.map((e) => `エラー: ${e}`),
  `かかった時間 ${minutes()}分`,
]);
sec('運営者が見ること', [
  '新しい案件は、AIが公式ページから作りました。フォームの書くもの（ways の need）は、まだ見ていません。フォームを開いて、必須の欄を見て、足してください（決まり4）。',
  '新しい案件の前回の意見の数（prev）は、さがしていません。',
  '要約は、AIが書き、プログラムで言葉と数字を照らし合わせ、別の呼び出しのAIが意味を確かめました。人は、まだ原文と見くらべていません（ページに、そう出ます）。',
  '外した案件は、このプルリクエストに入っていません。載せたいときは、上のデータを直して、手で足してください。',
  'マージすると、公開されます。直したいときは、このブランチに直してから、マージしてください。',
]);
let body = L.join('\n').trim();
if (body.length > 60000) body = `${body.slice(0, 60000)}\n\n（長すぎるので、ここで切りました。くわしくは、Actions の記録を見てください）`;
const title = `毎週の確認 ${today}（新しい案件 ${R.created.length}、要約 ${R.done.length}${R.stop?.kind === 'api' ? '、とちゅうで止まった' : ''}）`;
writeFileSync(bodyFile, `${body}\n`);
writeFileSync(join(dirname(bodyFile), 'pr-title.txt'), `${title}\n`);
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `# ${title}\n\n${body}\n`, { flag: 'a' });
log(`\n${title}\n本文: ${bodyFile}`);
// えらんだ案件があるのに、要約が1件もできなかったとき（試しだけのときは、原文が1件も読めなかったとき）も、失敗にして知らせる
const none = chosen.length > 0 && !(dry ? R.pdfOk : R.done.length);
if (none) log(dry ? '原文のPDFを、1件も読めなかった' : '要約が、1件もできなかった');
process.exitCode = (R.stop && R.stop.kind !== 'budget') || ledger.errors.length || none ? 1 : 0;

// 1件だけに要約をつける。いっしょに、さがす係のAIも1ページだけ動かして、APIの答えの形（JSON）が読めるかを見る（見つかったものは、使わない）
async function onlyOne(id) {
  const c = loadCases().find((x) => x.id === id);
  const stop = !c ? `案件「${id}」がない` : c.summary && !trial ? `「${id}」には、もう要約がある` : c.hidden || !(c.end >= today) ? `「${id}」は、受付中でない` : '';
  const effort = process.env.PABUKOME_SUMMARY_EFFORT || 'medium';
  const lines = [trial ? `試しの実行です（${jaDate(today)}）。モデル ${MODEL}、要約の effort ${effort}。**マージしないでください。** 結果は data/trials にあり、案件のファイルと公開のページは変えていません。見終わったら、閉じます。` : `1件だけの実行です（${jaDate(today)}）。マージすると、公開されます。`, ''];
  let r = { ok: false, reason: stop, usd: 0 }, scout = '';
  if (!stop) {
    log(`# 要約: ${id}`);
    // 試しのときは、要約などを外した写しで作らせ、できた要約を data/trials に移して、案件のファイルを元にもどす
    const file = at(`data/cases/${c.file ?? `${c.id}.json`}`);
    const original = trial ? readFileSync(file, 'utf8') : null;
    let target = c;
    if (trial) {
      const { summary, checked, cross, ...bare } = c;
      const { file: _f, ...plain } = JSON.parse(original);
      delete plain.summary; delete plain.checked; delete plain.cross;
      writeFileSync(file, `${JSON.stringify(plain, null, 2)}\n`);
      target = bare;
    }
    try { r = await summarize(target, { today, log }); } catch (e) { r = { ok: false, reason: e.message, usd: ledger.usd }; }
    if (trial) {
      try {
        if (r.ok) {
          const made = JSON.parse(readFileSync(file, 'utf8')).summary;
          const name = `${c.id}--${MODEL}--${effort}`.replace(/[^A-Za-z0-9._-]/g, '-');
          mkdirSync(at('data/trials'), { recursive: true });
          writeFileSync(at(`data/trials/${name}.json`), `${JSON.stringify({ id: c.id, model: MODEL, effort, on: today, pages: r.pages, topics: r.topics, issues: r.issues, verify: r.verify, usd: Number(ledger.usd.toFixed(2)), minutes: minutes(), summary: made }, null, 2)}\n`);
          lines.push(`- 結果のファイル: data/trials/${name}.json`);
        }
      } finally { writeFileSync(file, original); }
    }
    const source = readJson('data/sources.json').find((x) => x.level === c.level && (x.pref ?? '') === (c.pref ?? '') && (x.city ?? '') === (c.city ?? ''));
    try {
      const page = pagesOf(source)[0], all = await pageLines(page);
      const hit = all.map((l, i) => (TARGET.test(l) ? i : -1)).filter((i) => i >= 0);
      const found = await scoutPage({ source, page, lines: all, fresh: hit }, { today });
      scout = `さがす係のAIは、${source.name}のページ1つ（${excerpt(all, hit).length}行）を読めた。見つけたもの ${found.length}件${found.length ? `（${found.map((x) => x.title).join('、')}）` : ''}`;
    } catch (e) { scout = `さがす係のAIの試しは、できなかった: ${e.message}`; }
  }
  lines.push(r.ok ? `- **${placeOf(c)} ${c.short}** に要約をつけた。原文「${r.doc.text}」${r.pages}枚、話題 ${r.topics}。意味の確かめで ${r.issues}件の指摘。${r.verify}` : `- 要約をつけられなかった: ${r.reason}`);
  if (scout) lines.push(`- ${scout}`);
  lines.push(...ledgerText().map((l) => `- ${l}`), `- かかった時間 ${minutes()}分`, '', '要約は、AIが書き、プログラムで言葉と数字を照らし合わせ、別の呼び出しのAIが意味を確かめました。人は、まだ原文と見くらべていません（ページに、そう出ます）。');
  const title = `${trial ? `試し（マージしない）${MODEL} ${effort}: ` : ''}1件だけの要約 ${id}（${r.ok ? 'できた' : 'できなかった'}）`;
  writeFileSync(bodyFile, `${lines.join('\n')}\n`);
  writeFileSync(join(dirname(bodyFile), 'pr-title.txt'), `${title}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `# ${title}\n\n${lines.join('\n')}\n`, { flag: 'a' });
  log(`\n${title}\n${lines.join('\n')}`);
  process.exitCode = r.ok && !ledger.errors.length ? 0 : 1;
}
