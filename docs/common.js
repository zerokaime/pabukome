// どのページでも使う部品: コピー、この端末への保存、残りの日数。通信はしない。
window.PC = (() => {
  // その場でコピーする。ほかの画面に移る直前でも間に合う
  function copyNow(box) {
    box.closest('details')?.setAttribute('open', '');
    box.focus({ preventScroll: true }); box.setSelectionRange(0, box.value.length);
    try { return document.execCommand('copy'); } catch { return false; }
  }
  // 画面に出ている文章の、一部だけをコピーする
  function copyPart(s) {
    const box = Object.assign(document.createElement('textarea'), { value: s, readOnly: true });
    box.style.cssText = 'position:fixed;top:0;left:-99rem';
    document.body.append(box);
    const ok = copyNow(box);
    box.remove();
    return ok;
  }
  function said(ok, status, done = 'コピーしました。') {
    status.textContent = '';
    setTimeout(() => { status.textContent = ok ? done : 'コピーできませんでした。文章を長押しして、ぜんぶ選んでコピーしてください。'; }, 50);
  }
  async function copy(text, box, status) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { ok = copyNow(box); }
    said(ok, status);
  }

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
    has(k) { try { return localStorage.getItem(k) !== null; } catch { return false; } },
    // 消せたら true（ブラウザの設定などで消せないことがあるので、消えたかを見る）
    del(k) { try { localStorage.removeItem(k); } catch { /* 下で、残っているかを見る */ } return !store.has(k); },
    keys() { try { return Object.keys(localStorage).filter((k) => k.startsWith('pabukome:')); } catch { return []; } },
  };

  // 日本時間の、いまの日付と時刻（"2027-01-04T17:15"）から数える
  const now = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16);
  const daysTo = (iso) => Math.round((Date.parse(iso) - Date.parse(now().slice(0, 10))) / 864e5);
  // time は、締め切りの時刻（"17:15"）。公式の資料に書いてある案件にだけある
  const isOver = (end, time) => { const d = daysTo(end); return d < 0 || (d === 0 && Boolean(time) && now().slice(11) >= time); };
  function leftText(end, time) {
    const d = daysTo(end), [h, m] = (time || '').split(':').map(Number);
    return isOver(end, time) ? '受付終了' : d ? `あと${d}日` : time ? `今日の${h}時${m ? `${m}分` : ''}まで` : '今日まで';
  }

  // 日付で変わる所をかく。ページを開いたまま日をまたいだり、締め切りの時刻を過ぎたりしたら、画面にもどったときに、かき直す
  // （書いている途中で、急に消えないように、画面を見ているあいだは変えない）
  const redraws = [];
  const state = () => [now().slice(0, 10), ...[...document.querySelectorAll('[data-time]')].map((el) => isOver(el.dataset.left || el.dataset.end, el.dataset.time))].join();
  let seen = state();
  function onDay(fn) { fn(); redraws.push(fn); }
  function look() {
    if (document.hidden || state() === seen) return;
    seen = state();
    for (const fn of redraws) fn();
  }
  document.addEventListener('visibilitychange', look);
  window.addEventListener('pageshow', look);

  onDay(() => {
    for (const el of document.querySelectorAll('[data-left]')) {
      el.textContent = leftText(el.dataset.left, el.dataset.time);
      if (isOver(el.dataset.left, el.dataset.time)) {
        document.body.classList.add('closed');
        // 受付中のページには、この文を置かない（色や形を使わずに読むAIやリーダー表示で、締め切りの横に出てしまうため）。過ぎたときに、ここで入れる
        for (const p of document.querySelectorAll('[data-closed]')) p.textContent = '受付は終わりました。';
      }
    }
    // 受付の始まる前だけ出す文（始まる日になったら、見る人の端末の日付で、かくす）
    for (const el of document.querySelectorAll('[data-from]')) if (daysTo(el.dataset.from) <= 0) el.hidden = true;
  });
  return { copy, copyNow, copyPart, said, store, daysTo, isOver, leftText, onDay };
})();
