// 案件のページの下書き作り。「思うこと」をいくつ押しても、1つの下書きになる。書いたことは、この端末の中にだけ残す。
(() => {
  const { store } = PC;
  const $ = (id) => document.getElementById(id);
  const c = JSON.parse($('case-data').textContent);
  const KEY = `pabukome:draft:${c.id}`;
  const form = $('draft-form');
  const text = $('text');
  const reply = $('reply'); // AIの返事の欄。要約のない案件にだけある
  const fromAI = (on) => { if (reply) $('from-ai').hidden = !on; };
  // 要約にないことを書くときの「どう思いますか」で、役所へのお願いになるもの
  const ANY = {
    '足りない。もっと書いてほしい': 'この所を、もっとくわしく書いてください。',
    'よいと思う。進めてほしい': 'この内容を、ぜひ進めてください。',
    'わかりにくい': 'だれが読んでもわかるように書いてください。',
  };
  const OTHERS = ['other', 'other2', 'other3'];
  const isOther = (id) => OTHERS.includes(id);
  const agree = (say) => /よい$/.test(say); // 「この見込みでよい」など。同じ話題の、ほかの「思うこと」とは、いっしょにえらべない
  const START = c.topics.length ? [] : [{ topic: 'other', say: '' }];
  let picked = START; // 押した順。say は「思うこと」の言葉。自分の言葉で書くときは空
  let last = '';      // 最後に作った骨組み。自分で書き直したかどうかを見分ける
  let heads = [];     // いまの文章に、アプリがつけた見出し（「(1) 家での介助」など）。1つずつに分けるときに使う
  let kept = false;   // この端末に残してあるか。ほかの画面で消されたことに気づくため
  let counted = false; // この端末で、この案件の下書きを、もう数えたか
  let before = '';    // 作り直す前や、AIがさがした文を足す前の文章。「前の文章にもどす」で使う
  let beforeHeads = [];

  const go = (el) => { el.focus({ preventScroll: true }); el.scrollIntoView(); };
  const has = (topic, say) => picked.some((p) => p.topic === topic && p.say === say);
  const ids = () => [...new Set(picked.map((p) => p.topic))];
  const boxes = (name) => [...form.querySelectorAll(`input[name="${name}"]`)];
  const checked = (name) => boxes(name).filter((i) => i.checked).map((i) => i.value);
  const value = (id) => $(id)?.value.trim() ?? '';
  const every = [...c.topics.map((t) => t.id), ...OTHERS];

  // 要約の中の「思うこと」を、押せるようにする
  const says = [...document.querySelectorAll('[data-topic]')];
  for (const li of says) {
    const topic = li.dataset.topic, say = li.dataset.say = 'own' in li.dataset ? '' : li.textContent;
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: li.textContent });
    // 読み上げで、どの話題のボタンかがわかるように、話題の名前を名前の後ろにつける（見た目は変わらない）
    const area = c.topics.find((t) => t.id === topic)?.area;
    if (area) b.setAttribute('aria-label', `${li.textContent}（${area}）`);
    b.addEventListener('click', () => {
      if (has(topic, say)) picked = picked.filter((p) => p.topic !== topic || p.say !== say);
      else picked = [...picked.filter((p) => p.topic !== topic || !p.say || !say || agree(p.say) === agree(say)), { topic, say }];
      if (topic === 'other' && !has('other', '')) picked = picked.filter((p) => !isOther(p.topic));
      update();
    });
    li.replaceChildren(b);
  }

  function read() {
    const each = {};
    for (const id of every) {
      const e = { exps: checked(`exps-${id}`), any: checked(`any-${id}`)[0] ?? '', place: value(`place-${id}`), exp: value(`exp-${id}`), wish: value(`wish-${id}`) };
      if (e.exps.length || e.any || e.place || e.exp || e.wish) each[id] = e;
    }
    return { picked, who: checked('who'), each };
  }
  function fill(f) {
    for (const i of boxes('who')) i.checked = f.who?.includes(i.value) ?? false;
    for (const id of every) {
      const e = f.each?.[id] ?? {};
      for (const i of boxes(`exps-${id}`)) i.checked = e.exps?.includes(i.value) ?? false;
      for (const i of boxes(`any-${id}`)) i.checked = e.any === i.value;
      for (const k of ['place', 'exp', 'wish']) if ($(`${k}-${id}`)) $(`${k}-${id}`).value = e[k] ?? '';
    }
  }

  // 意見1つ分の材料。話題ごとに分けて、混ぜない。何も書いていない「ほかのこと」は、数えない
  function points(f = read()) {
    const all = ids().map((id) => {
      const t = c.topics.find((x) => x.id === id), e = f.each[id] ?? {};
      const on = t?.stances.filter((s) => has(id, s.label)) ?? [];
      // 「この見込みでよい」を押した人の文が、注文だけに読まれないようにする
      const other = ANY[e.any] ?? (e.any && !e.wish ? 'この所を、変えてください。' : '');
      const asks = t ? on.map((s) => (agree(s.label) ? `${s.label}と思います。${s.ask}` : s.ask)) : [other].filter(Boolean);
      return { t, title: t?.area ?? e.place ?? '', place: t ? '' : e.place ?? '', asks, exps: e.exps ?? [], exp: e.exp ?? '', wish: !t || has(id, '') ? e.wish ?? '' : '', empty: !t && !f.each[id] };
    });
    return all.filter((p) => !p.empty);
  }

  // いまえらんでいるものに合わせて、見せる所を変える
  function draw() {
    const now = ids();
    for (const li of says) li.firstChild.setAttribute('aria-pressed', String(has(li.dataset.topic, li.dataset.say)));
    for (const id of every) {
      $(`more-${id}`).hidden = !now.includes(id);
      if (isOther(id)) continue;
      $(`wish-box-${id}`).hidden = !has(id, ''); // 押した「思うこと」には、お願いが入っている
      $(`t-${id}`).querySelector('.chosen').hidden = !now.includes(id);
    }
    $('add-other').hidden = !now.includes('other') || now.includes('other3');
    $('bar').hidden = !now.length;
    const k = points().length, n = k ? `意見は${k}つ` : '意見は、まだ入っていません';
    if ($('picked').textContent !== n) $('picked').textContent = n;
  }

  // 下書きが作られた回数を数える（回数のしくみを使うサイトだけ。c.counter がなければ、何も送らない）。
  // 送るのは、案件の id だけ。同じ端末の同じ案件は、1回だけ。数えられなくても、下書きは作れる
  function count() {
    if (counted || !c.counter || location.origin !== c.home) return;
    counted = true;
    try { fetch(`${c.counter}/hit?c=${encodeURIComponent(c.id)}`, { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true }).catch(() => {}); } catch { /* 何もしない */ }
  }

  function save() {
    const ok = store.set(KEY, { f: read(), text: text.value, last, heads, made: !$('result').hidden, counted });
    kept = ok;
    $('saved').textContent = ok ? 'ここまでを、この端末に残しました。休んでも、続きから書けます。' : 'この端末には残せませんでした。消える前に、文章をコピーしてください。';
  }

  // 1つずつ出すためのボタン。下書きの (1) (2) の番号で分ける
  let pieces = [];
  function drawPieces() {
    pieces = PC.piecesOf(text.value, heads);
    $('pieces').hidden = !pieces.length;
    const row = $('pieces').lastElementChild;
    if (row.childElementCount !== pieces.length) {
      row.replaceChildren(...pieces.map((_, i) => {
        const b = Object.assign(document.createElement('button'), { type: 'button', textContent: `(${i + 1})をコピー` });
        b.addEventListener('click', () => { const ok = PC.copyPart(pieces[i]); b.focus({ preventScroll: true }); PC.said(ok, $('copy-status'), `(${i + 1})をコピーしました。`); });
        return b;
      }));
    }
    $('copy-text').textContent = pieces.length ? 'ぜんぶコピーする' : 'コピーだけする';
    // 意見の欄が1つずつに分かれているフォームは、(1) だけを持って開く
    for (const a of document.querySelectorAll('[data-split]')) a.textContent = pieces.length ? '(1)をコピーして、役所のフォームを開く（新しいタブ）' : 'コピーして、役所のフォームを開く（新しいタブ）';
  }

  // follow: まだ自分で直していない骨組みを、答えに合わせて作り直すか
  function refresh(follow = true) {
    const f = read(), ps = points(f), fresh = ps.length ? PC.skeleton(c, f.who, ps) : '';
    if (follow && (!text.value.trim() || text.value === last)) { text.value = last = fresh; heads = PC.headsOf(ps); }
    // 意見がひとつもなくなったら、空の下書きを出せないように、出す所をかくす（本人が書き直した文章があれば、そのまま残す）
    if (follow && !text.value.trim()) $('result').hidden = true;
    $('swap').hidden = !fresh || text.value === fresh;
    $('kept').hidden = text.value === fresh || Boolean(reply && !$('from-ai').hidden);
    $('undo').hidden = !before;
    $('thin').hidden = ps.some((p) => p.exp || p.exps.length);
    $('count').textContent = `${[...text.value.replace(/\s/g, '')].length}字`;
    drawPieces();
    if (reply) $('prompt').value = PC.findPages(c, text.value.trim(), pieces.length);
  }
  function update() { fromAI(false); $('blank').hidden = true; draw(); if (!$('result').hidden) refresh(); save(); }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    // 何も入っていないときは、下書きを作らない。回数も数えない
    if (!points().length && !text.value.trim()) { $('blank').hidden = false; go($('blank')); return; }
    $('result').hidden = false;
    count();
    refresh(); save();
    go($('result-h'));
  });
  form.addEventListener('input', update);
  $('add-other').addEventListener('click', () => {
    const next = OTHERS.find((id) => !ids().includes(id));
    picked = [...picked, { topic: next, say: '' }];
    update();
    $(`place-${next}`).focus();
  });
  text.addEventListener('input', () => { before = ''; refresh(false); save(); });
  $('swap').addEventListener('click', () => { before = text.value; beforeHeads = heads; text.value = last = ''; fromAI(false); refresh(); save(); text.focus(); });
  $('undo').addEventListener('click', () => { text.value = before; heads = beforeHeads; before = ''; fromAI(false); refresh(false); save(); text.focus(); });
  $('copy-text').addEventListener('click', () => PC.copy(text.value, text, $('copy-status')));

  // 要約のない案件だけ: AIに、関係するページをさがしてもらう。返ってきた文を、下書きに足す。本人の文は変えない
  if (reply) {
    $('copy-prompt').addEventListener('click', () => { refresh(); PC.copy($('prompt').value, $('prompt'), $('prompt-status')); });
    reply.addEventListener('input', () => {
      const found = PC.pagesIn(reply.value), added = found && PC.withPages(text.value.trim(), found, heads);
      $('reply-why').textContent = !reply.value.trim() || added ? ''
        : PC.isPrompt(reply.value) ? 'これは、AIに渡す文章です。AIの返事のほうを、コピーしてください。'
        : found === null ? '「【ここから】」と「【ここまで】」の印が、見つかりません。使いたい文だけをコピーして、上の「下書き」に貼り付けてください。'
        : '下書きに足せる文は、ありませんでした。下書きは、このまま出せます。';
      if (!added) return;
      before = text.value; beforeHeads = heads; text.value = added;
      reply.value = '';
      fromAI(true);
      refresh(false); save();
      go($('from-ai'));
    });
  }

  // 出す: 下書きをコピーしてから、役所のフォームやメールを開く
  let failed = false;
  for (const a of document.querySelectorAll('[data-send]')) a.addEventListener('click', (e) => {
    const first = 'split' in a.dataset && pieces[0];
    const ok = first ? PC.copyPart(first) : PC.copyNow(text);
    a.focus({ preventScroll: true });
    if (a.dataset.send === 'mail') {
      // 名前や住所は、書きこむだけの形にしておく
      const blanks = a.dataset.fill ? a.dataset.fill.split('、').map((x) => `${x}: \n`).join('') + '\n' : '';
      const body = (blanks + text.value).replace(/\n/g, '\r\n');
      a.href = `${a.dataset.to}?subject=${encodeURIComponent(a.dataset.subject)}&body=${encodeURIComponent(body)}`;
    } else if (!ok && !failed) { e.preventDefault(); failed = true; } // はりつける物がないまま移らないように、1回だけ止める
    PC.said(ok, $('copy-status'), first ? '(1)をコピーしました。' : undefined);
  });

  $('erase').addEventListener('click', () => { $('erase-ask').hidden = false; $('erase-no').focus(); });
  $('erase-no').addEventListener('click', () => { $('erase-ask').hidden = true; $('erase').focus(); });
  // 画面に出ている文章も、ぜんぶ消す
  function wipe(done) {
    form.reset(); fill({}); text.value = last = before = ''; heads = beforeHeads = [];
    if (reply) reply.value = $('reply-why').textContent = $('prompt').value = '';
    fromAI(false);
    picked = START; kept = false;
    $('erase-ask').hidden = $('result').hidden = $('blank').hidden = true;
    draw();
    $('saved').textContent = '';
    $('erased').textContent = done;
    $('erased').hidden = false;
  }
  $('erase-yes').addEventListener('click', () => {
    wipe(store.del(KEY) ? '書いたことを、この端末から消しました。' : '画面からは消しましたが、この端末に残っているものを消せませんでした。ブラウザの設定から、このサイトのデータ（Cookie とサイトデータ）を消してください。');
    go($('erased'));
  });
  // 「このサイト」の「ぜんぶ消す」や、ほかのタブで消されたら、この画面に残っている文章も消す（もどるボタンで、もう一度見えないように）
  const gone = () => { if (kept && !store.has(KEY)) wipe('書いたことは、ほかの画面で消されました。この画面からも消しました。'); };
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) gone(); });
  window.addEventListener('pageshow', gone);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) gone(); });

  // 前の続きから始める。文章は、残してあるものを変えない。「思うこと」は、いまの要約にもあるときだけ使う
  // 2026-12-17 より前の形（1つの話題だけ）も読めるようにする
  const renew = (f) => {
    if (f.picked) return f;
    const who = boxes('who').map((i) => i.value), exps = f.exps ?? [];
    return { picked: [{ topic: f.topic, say: f.stance ?? '' }], who: exps.filter((x) => who.includes(x)), each: { [f.topic]: { ...f, exps: exps.filter((x) => !who.includes(x)) } } };
  };
  const old = store.get(KEY), f = old?.f && renew(old.f);
  counted = Boolean(old?.counted);
  kept = Boolean(old);
  if (f) {
    const still = f.picked.filter((p) => isOther(p.topic) || c.topics.some((t) => t.id === p.topic && (!p.say || t.stances.some((s) => s.label === p.say))));
    picked = still.length ? still : START;
    fill(f);
    text.value = old.text ?? ''; last = old.last ?? '';
    heads = old.heads ?? PC.headsOf(points()); // 2026-12-21 より前に残したものには、heads がない
    if (!points().length && text.value === last) text.value = last = ''; // 前は、何も入れなくても、書き出しだけの下書きができた
  } else fill({});
  draw();
  if (old?.made && text.value.trim()) { $('result').hidden = false; refresh(false); }
  if (f) $('saved').textContent = '前に書いた続きから始められます。';
  for (const b of document.querySelectorAll('.js')) b.hidden = false;
})();
