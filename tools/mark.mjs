// 運営者が原文と確かめた所を、案件のファイルに書く。ページに、その所の印が出る。
// 使い方:
//   基本の確認: node tools/mark.mjs <案件のid> [確かめた日] end mail form
//     end（締め切りの日）、mail（メールアドレス）、form（フォームが開くこと）。その案件にあるものを、いくつでも
//   追加の確認: node tools/mark.mjs <案件のid> [確かめた日] topic <話題のid> [運営者の言葉]
//     運営者の言葉は、その日に見た中身（例: "数字の確かめと、下書きの内容と出典ページの整合"）。なければ、決まった言い方が出る
//   確かめた日を直す: node tools/mark.mjs <案件のid> redate <いまの日> <正しい日>
//   言葉を足す・直す: node tools/mark.mjs <案件のid> note <話題のid> "運営者の言葉"（その話題のいちばん新しい記録）
// 確かめた日を書かなければ、記録した日（日本時間）が入る。
// 例: node tools/mark.mjs kyoto-shogai-sogo end form
//     node tools/mark.mjs kagawa-shogai-plan8 2026-12-21 topic kaijo "人数の確かめ"
// いまの中身（締め切りの日、アドレス、話題の文の指紋）を、いっしょに書く。
// あとで中身が変わったら、build.mjs は、その所の印を出さない。
// ファイルは、読みこんで書き出し直さない（行の並びが変わるため）。1件は1行で、行を足すか、その1行だけを書きかえる。
import { readFileSync, writeFileSync } from 'node:fs';
import { at, formsOf, mailsOf, readJson, todayJst, topicPrint } from './lib.mjs';

const args = process.argv.slice(2);
const ok = args.includes('--ok'); // 言いすぎの注意を、運営者と話したうえで通すとき
const [id, ...rest] = args.filter((a) => a !== '--ok');
const fail = (why) => { console.error(why); process.exit(1); };
const isDay = (s) => /^\d{4}-\d\d-\d\d$/.test(s ?? '') && !Number.isNaN(Date.parse(s));
const day = (s) => { if (!isDay(s) || s > todayJst()) fail(`日付「${s}」が、日付でないか、今日より先です。`); return s; };
if (!id || !rest.length) fail('使い方は、tools/mark.mjs のいちばん上に書いてあります。');
const file = at(`data/cases/${id}.json`);
const c = readJson(`data/cases/${id}.json`);
const text = readFileSync(file, 'utf8');
const head = '\n  "checked": [\n';
const lineOf = (rec) => `{ ${Object.entries(rec).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;

// 運営者の言葉。そのまま入れる。言いすぎ（確かめたこと以上を約束する言葉）は、止めて知らせる
const noteOf = (s) => {
  const n = String(s ?? '').trim();
  if (!n || n.length > 80 || /[\n<>]/.test(n)) fail('運営者の言葉は、80字までの1行にしてください。');
  const over = ['保証', '正しい', '正確', 'すべて', '全て', 'ぜんぶ', '全部', '完璧', 'まちがいない', '間違いない', '問題ない', '問題なし', '確実'].filter((w) => n.includes(w));
  if (over.length && !ok) fail(`言いすぎかもしれない言葉があります: ${over.join('、')}。運営者に知らせて、そのままでよければ --ok をつけます。`);
  return n;
};

// その案件の checked の、各行の場所
const rows = () => {
  const s = text.indexOf(head);
  if (s < 0) return [];
  const e = text.indexOf('\n  ]', s + head.length - 1);
  let at0 = s + head.length;
  return text.slice(at0, e).split('\n').map((l) => { const r = { start: at0, line: l }; at0 += l.length + 1; return r; });
};
const write = (next, done) => {
  JSON.parse(next); // こわれていたら、ここで止まる（ファイルは変えない）
  writeFileSync(file, next);
  console.log(`${id}: ${done}`);
};
// 1行だけを書きかえる（行の終わりのコンマは、そのまま）
const replaceRow = (r, rec) => {
  const comma = r.line.trimEnd().endsWith(',') ? ',' : '';
  return `${text.slice(0, r.start)}    ${lineOf(rec)}${comma}${text.slice(r.start + r.line.length)}`;
};
const recOf = (r) => JSON.parse(r.line.trim().replace(/,$/, ''));

if (rest[0] === 'redate') {
  const [, from, to] = rest;
  day(from); day(to);
  let next = text;
  const hit = rows().filter((r) => recOf(r).on === from);
  if (!hit.length) fail(`${from} の記録がありません。`);
  for (const r of hit.reverse()) { const rec = recOf(r); rec.on = to; next = `${next.slice(0, r.start)}    ${lineOf(rec)}${r.line.trimEnd().endsWith(',') ? ',' : ''}${next.slice(r.start + r.line.length)}`; }
  write(next, `${hit.length}件の確かめた日を、${from} から ${to} に直しました。`);
  process.exit(0);
}

if (rest[0] === 'note') {
  const [, t, n] = rest;
  const r = rows().filter((x) => recOf(x).topic === t).at(-1);
  if (!r) fail(`話題「${t}」の記録がありません。`);
  const rec = { ...recOf(r), note: noteOf(n) };
  write(replaceRow(r, rec), `話題「${t}」の記録に、運営者の言葉を入れました: ${rec.note}`);
  process.exit(0);
}

const on = isDay(rest[0]) ? day(rest.shift()) : todayJst();
const items = rest;
if (!items.length) fail('確かめた項目を書いてください（end、mail、form、または topic <話題のid>）。');
let rec;
if (items[0] === 'topic') {
  const t = items[1];
  if (items.length > 3) fail('追加の確認は「topic <話題のid> [運営者の言葉]」の形で、1つずつ書きます。言葉は、" " でかこみます。');
  const fp = topicPrint(c, t, readJson('data/areas.json'));
  if (!fp) fail(`この案件の要約に、話題「${t}」がありません。ある話題: ${(c.summary?.topics ?? []).map((x) => x.id).join(' ') || 'なし'}`);
  rec = { on, topic: t, fp, ...(items[2] !== undefined && { note: noteOf(items[2]) }) };
} else {
  rec = { on };
  for (const k of items) {
    if (k === 'end') { if (!c.end) fail('この案件には、締め切りの日がありません。'); rec.end = c.end; }
    else if (k === 'mail') { if (!mailsOf(c).length) fail('この案件には、メールで出す方法がありません。'); rec.mail = mailsOf(c); }
    else if (k === 'form') { if (!formsOf(c).length) fail('この案件には、フォームがありません。'); rec.form = formsOf(c); }
    else fail(`知らない項目「${k}」。基本の確認は end、mail、form です。`);
  }
}

const line = lineOf(rec);
let next;
if (text.includes(head)) {
  // 古い順にならべる。1件は1行なので、head のあとの最初の「  ]」が、checked の終わり
  const close = text.indexOf('\n  ]', text.indexOf(head) + head.length - 1);
  next = `${text.slice(0, close)},\n    ${line}${text.slice(close)}`;
} else {
  const end = text.lastIndexOf('}');
  next = `${text.slice(0, end).trimEnd()},\n  "checked": [\n    ${line}\n  ]\n}\n`;
}
write(next, `書きました: ${line}`);
