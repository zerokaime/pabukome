// 下書きの文章の形。AIは使わない。
// ps は意見の材料で、1つの意見に1つ（draft.js の points）。意見ごとに分けて、まぜない。
Object.assign(window.PC, (() => {
  const heading = (p, i) => `(${i + 1}) ${p.title || 'ほかのこと'}`;
  const NUMBER = /^[ \t　]*[(（]([0-9０-９]{1,2})[)）][ \t　]*/;
  const num = (m) => Number(m[1].normalize('NFKC'));

  // 空いている所は、ただ飛ばす。意見が2つからは、(1) (2) と番号をつけて分ける
  function skeleton(c, who, ps) {
    const many = ps.length > 1;
    const body = (p) => [p.t?.point ?? (!many && p.place && `「${p.place}」についてです。`), p.exps.join(''), p.exp, [...p.asks, p.wish].filter(Boolean).join('\n')];
    return [`「${c.name}」について、意見を出します。${who.join('')}`, ...ps.map((p, i) => [many && heading(p, i), ...body(p)].filter(Boolean).join(many ? '\n' : '\n\n'))].join('\n\n');
  }

  // 番号の行をさがす。番号が1から順にならんでいる所だけを見る。2つより少なければ空
  function headings(s) {
    const at = [];
    for (const m of s.matchAll(new RegExp(NUMBER, 'gm'))) if (num(m) === at.length + 1) at.push(m);
    return at.length < 2 ? [] : at;
  }
  // 番号で分けた下書きを、1つずつ出せる形にする。書き出し（計画の名前と、私はだれか）は、どれにもつける
  function piecesOf(s) {
    const at = headings(s), top = s.slice(0, at[0]?.index).trim();
    return at.map((m, i) => [top, s.slice(m.index + m[0].length, at[i + 1]?.index).trim()].filter(Boolean).join('\n\n'));
  }

  // AIがさがした「◯ページに、〜とあります。」の文を、下書きに足す。本人の文は、1文字も変えない。足せる文がなければ空
  function withPages(s, found) {
    const lines = found.split('\n').map((x) => x.replace(/^[\s*#>`・-]+|[\s*`]+$/g, '')).filter((x) => /[0-9０-９]\s*ページ/.test(x) && !s.includes(x.replace(NUMBER, '')));
    const at = headings(s);
    if (!at.length) {
      const add = lines.map((x) => x.replace(NUMBER, '')).join('\n'), parts = s.split('\n\n');
      if (add) parts.splice(/についてです。$/.test(parts[1]) ? 2 : 1, 0, add);
      return add && parts.join('\n\n');
    }
    let out = s, n = 0;
    for (const [i, m] of [...at.entries()].reverse()) {
      const add = lines.filter((x) => { const k = x.match(NUMBER); return k && num(k) === i + 1; }).map((x) => x.replace(NUMBER, '')).join('\n');
      if (!add) continue;
      const end = s.indexOf('\n', m.index), to = end < 0 ? s.length : end;
      out = `${out.slice(0, to)}\n${add}${out.slice(to)}`;
      n++;
    }
    return n ? out : '';
  }
  return { skeleton, piecesOf, withPages };
})());
