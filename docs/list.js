// 一覧: まちと分野でしぼる。残りの日数と「受付が終わったか」は、見ている時の日付で決める。
(() => {
  const { store } = PC;
  const $ = (id) => document.getElementById(id);
  const items = [...document.querySelectorAll('.case')];
  const state = new Map();
  const mark = () => {
    for (const el of items) {
      const { start, end, time } = el.dataset;
      const s = !end || PC.daysTo(start) > 0 ? 'later' : PC.isOver(end, time) ? 'done' : 'open';
      state.set(el, s);
      el.classList.remove('later', 'done', 'open');
      el.classList.add(s);
      el.classList.toggle('soon', s === 'open' && PC.daysTo(end) <= 7);
      // 丸の中はせまいので、時刻は案件のページにだけ出す
      el.querySelector('.left').textContent = s === 'later' ? 'これから' : s === 'done' ? '受付終了' : PC.leftText(end);
    }
  };

  const pref = $('pref'), city = $('city'), field = $('field');
  // ほかのまちの募集（要約なし）の数は、見ている時の日付で数え直す
  let others = [];
  const markOthers = () => {
    others = (document.querySelector('[data-others]')?.dataset.others ?? '').split(',').filter(Boolean)
      .map((x) => x.split('|')).filter(([, end]) => PC.daysTo(end) >= 0);
    for (const el of document.querySelectorAll('.others-n')) el.textContent = others.length;
    for (const el of document.querySelectorAll('.others-link')) el.hidden = !others.length;
  };
  const drawCities = () => {
    const names = [...new Set(items.filter((el) => el.dataset.pref === pref.value && el.dataset.city).map((el) => el.dataset.city))];
    city.replaceChildren(new Option('ぜんぶ', ''), ...names.map((n) => new Option(n, n)), new Option('この中にない', '*'));
    city.disabled = !pref.value || pref.value === '国';
  };

  function draw() {
    // 「国」をえらんだときは、国の案件だけを、締め切りの近い順のまま見せる
    const kuni = pref.value === '国';
    const inArea = Boolean(pref.value) && !kuni;
    const hit = ({ dataset: d }) =>
      (!field.value || d.field === field.value) &&
      (kuni ? d.level === '国'
        : !inArea || d.level === '国' || (d.pref === pref.value && (d.level === '都道府県' || !city.value || d.city === city.value)));
    const n = { open: 0, later: 0, done: 0, 国: 0, 都道府県: 0, 市区町村: 0 };
    for (const el of items) {
      const s = state.get(el);
      el.hidden = !hit(el);
      if (!el.hidden) { n[s]++; if (s !== 'done') n[el.dataset.level]++; }
      $(s !== 'done' && inArea ? `level-${el.dataset.level}` : s).append(el);
    }
    $('by-state').hidden = inArea;
    $('by-level').hidden = !inArea;
    $('later-box').hidden = !n.later;
    $('done-box').hidden = !n.done;
    $('none').hidden = n.open > 0;
    for (const k of ['国', '都道府県', '市区町村']) $(`empty-${k}`).hidden = n[k] > 0;
    $('pref-name').textContent = pref.value;
    $('city-name').textContent = city.value && city.value !== '*' ? city.value : `${pref.value}の市区町村`;
    $('count').textContent = `いま出せるもの ${n.open}件。これから始まるもの ${n.later}件。`;
    const op = $('others-pref');
    if (op) {
      const m = inArea ? others.filter(([p]) => p === pref.value).length : 0;
      op.hidden = !m;
      $('others-pref-n').textContent = m;
      op.dataset.pref = pref.value;
    }
    store.set('pabukome:area', { pref: pref.value, city: city.value, field: field.value });
  }

  const old = store.get('pabukome:area');
  pref.value = old?.pref ?? '';
  field.value = old?.field ?? '';
  drawCities();
  city.value = old?.city ?? '';
  for (const s of [pref, field, city]) if (s.selectedIndex < 0) s.selectedIndex = 0;
  pref.addEventListener('change', () => { drawCities(); draw(); });
  city.addEventListener('change', draw);
  field.addEventListener('change', draw);
  // 「この県のほかのまちの募集」: 県の名前は、アドレスにつけず、この端末の中に書いてから開く
  $('others-pref')?.querySelector('a').addEventListener('click', () => store.set('pabukome:others', { pref: $('others-pref').dataset.pref ?? '' }));
  // 「ここにないまちの募集も」（県をえらぶ前の入口）は、全国の一覧を開く
  for (const a of document.querySelectorAll('.others-link a')) a.addEventListener('click', () => store.set('pabukome:others', { pref: '' }));
  $('filters').hidden = false;
  PC.onDay(() => { mark(); markOthers(); draw(); });
})();
