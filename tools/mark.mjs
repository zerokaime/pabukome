// 運営者が原文と確かめた所を、案件のファイルに書く。ページに、その所の印が出る。
// 使い方: node tools/mark.mjs <案件のid> <確かめた日> <項目…>
//   基本の確認: end（締め切りの日）、mail（メールアドレス）、form（フォームが開くこと）。いくつでも書ける
//   追加の確認: topic <話題のid>（その話題の要約の一部と、押すだけの下書き）
// 例: node tools/mark.mjs kyoto-shogai-sogo 2026-12-20 end form
//     node tools/mark.mjs kagawa-shogai-plan8 2026-12-21 topic kaijo
// いまの中身（締め切りの日、アドレス、話題の文の指紋）を、いっしょに書く。
// あとで中身が変わったら、build.mjs は、その所の印を出さない。
// ファイルは、読みこんで書き出し直さない（行の並びが変わるため）。行を足すだけ。
import { readFileSync, writeFileSync } from 'node:fs';
import { at, formsOf, mailsOf, readJson, todayJst, topicPrint } from './lib.mjs';

const [id, on, ...items] = process.argv.slice(2);
const fail = (why) => { console.error(why); process.exit(1); };
if (!id || !on || !items.length) fail('使い方: node tools/mark.mjs <案件のid> <確かめた日> end mail form | topic <話題のid>');
if (!/^\d{4}-\d\d-\d\d$/.test(on) || Number.isNaN(Date.parse(on)) || on > todayJst()) fail(`確かめた日「${on}」が、日付でないか、今日より先です。`);
const file = at(`data/cases/${id}.json`);
const c = readJson(`data/cases/${id}.json`);

let rec;
if (items[0] === 'topic') {
  const t = items[1];
  if (items.length !== 2) fail('追加の確認は「topic <話題のid>」の形で、1つずつ書きます。');
  const fp = topicPrint(c, t, readJson('data/areas.json'));
  if (!fp) fail(`この案件の要約に、話題「${t}」がありません。ある話題: ${(c.summary?.topics ?? []).map((x) => x.id).join(' ') || 'なし'}`);
  rec = { on, topic: t, fp };
} else {
  rec = { on };
  for (const k of items) {
    if (k === 'end') { if (!c.end) fail('この案件には、締め切りの日がありません。'); rec.end = c.end; }
    else if (k === 'mail') { if (!mailsOf(c).length) fail('この案件には、メールで出す方法がありません。'); rec.mail = mailsOf(c); }
    else if (k === 'form') { if (!formsOf(c).length) fail('この案件には、フォームがありません。'); rec.form = formsOf(c); }
    else fail(`知らない項目「${k}」。基本の確認は end、mail、form です。`);
  }
}

const line = `{ ${Object.entries(rec).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;
const text = readFileSync(file, 'utf8');
const head = '\n  "checked": [\n';
let next;
if (text.includes(head)) {
  // 古い順にならべる。1件は1行なので、head のあとの最初の「  ]」が、checked の終わり
  const close = text.indexOf('\n  ]', text.indexOf(head) + head.length - 1);
  next = `${text.slice(0, close)},\n    ${line}${text.slice(close)}`;
} else {
  const end = text.lastIndexOf('}');
  next = `${text.slice(0, end).trimEnd()},\n  "checked": [\n    ${line}\n  ]\n}\n`;
}
const back = JSON.parse(next);
if (JSON.stringify(back.checked?.find((r) => JSON.stringify(r) === JSON.stringify(rec))) !== JSON.stringify(rec)) fail('書きこみが、うまくいきませんでした。ファイルは変えていません。');
writeFileSync(file, next);
console.log(`${id} に書きました: ${line}`);
