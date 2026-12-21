// 下書きの文章の形。AIは使わない。
// ps は意見の材料で、1つの意見に1つ（draft.js の points）。意見ごとに分けて、まぜない。
Object.assign(window.PC, (() => {
  const heading = (p, i) => `(${i + 1}) ${p.title || 'ほかのこと'}`;
  const QUOTED = /「[^」]+」|『[^』]+』[^『]*『[^』]+』|"[^"]+"|“[^”]+”/; // 『』は、資料の名前にも使うので、2つあるとき
  const NUMBER = /^[ \t　]*[(（]([0-9０-９]{1,2})[)）][ \t　]*/;
  const num = (m) => Number(m[1].normalize('NFKC'));
  // 意見が2つからの下書きに、アプリがつける見出し。下書きを分けるときに、これと同じ行をさがす
  const headsOf = (ps) => (ps.length > 1 ? ps.map(heading) : []);

  // 空いている所は、ただ飛ばす。意見が2つからは、(1) (2) と番号をつけて分ける
  function skeleton(c, who, ps) {
    const many = ps.length > 1;
    const body = (p) => [p.t?.point ?? (!many && p.place && `「${p.place}」についてです。`), p.exps.join(''), p.exp, [...p.asks, p.wish].filter(Boolean).join('\n')];
    return [`「${c.name}」について、意見を出します。${who.join('')}`, ...ps.map((p, i) => [many && heading(p, i), ...body(p)].filter(Boolean).join(many ? '\n' : '\n\n'))].join('\n\n');
  }

  // 見出しの行をさがす。本人の文にも「(1)」「(2)」の行があることがあるので、番号だけでは決めない。
  // アプリがつけた見出し（heads）と同じ行が、1つずつ、順にあるときだけ分ける。見出しの言葉を本人が直したときは、番号の行の数が、意見の数とぴったり同じなら分ける。
  // どちらでもなければ空（分けずに、ぜんぶをコピーしてもらう）
  function headings(s, heads = []) {
    if (heads.length < 2) return [];
    const rows = [...s.matchAll(/^.*$/gm)];
    const at = heads.map((h) => { const hit = rows.filter((m) => m[0].trim() === h); return hit.length === 1 ? { index: hit[0].index, skip: hit[0][0].match(NUMBER)[0].length } : null; });
    if (at.every((x, i) => x && (!i || (at[i - 1] && at[i - 1].index < x.index)))) return at;
    const any = [...s.matchAll(new RegExp(NUMBER, 'gm'))];
    return any.length === heads.length && any.every((m, i) => num(m) === i + 1) ? any.map((m) => ({ index: m.index, skip: m[0].length })) : [];
  }
  // 番号で分けた下書きを、1つずつ出せる形にする。書き出し（計画の名前と、私はだれか）は、どれにもつける
  function piecesOf(s, heads) {
    const at = headings(s, heads), top = s.slice(0, at[0]?.index).trim();
    return at.map((m, i) => [top, s.slice(m.index + m.skip, at[i + 1]?.index).trim()].filter(Boolean).join('\n\n'));
  }

  // AIがさがした「◯ページに、「〜」とあります。」の文を、下書きに足す。本人の文は、1文字も変えない。足せる文がなければ空。
  // ページ番号と、資料の言葉の「」が、両方ある行だけを足す（「20ページまで読めました」のような、AIの説明を入れないため）
  function withPages(s, found, heads) {
    const lines = found.split('\n').map((x) => x.replace(/^[\s*#>`・-]+|[\s*`]+$/g, '')).filter((x) => /[0-9０-９]\s*ページ/.test(x) && QUOTED.test(x) && !s.includes(x.replace(NUMBER, '')));
    const at = headings(s, heads);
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
  return { skeleton, headsOf, piecesOf, withPages };
})());
