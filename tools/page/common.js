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
    del(k) { try { localStorage.removeItem(k); } catch { /* 何もしない */ } },
    keys() { try { return Object.keys(localStorage).filter((k) => k.startsWith('pabukome:')); } catch { return []; } },
  };

  // 日本時間の「今日」から数える
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const daysTo = (iso) => Math.round((Date.parse(iso) - Date.parse(today)) / 864e5);
  const leftText = (end) => { const d = daysTo(end); return d < 0 ? '受付終了' : d === 0 ? '今日まで' : `あと${d}日`; };

  for (const el of document.querySelectorAll('[data-left]')) {
    el.textContent = leftText(el.dataset.left);
    if (daysTo(el.dataset.left) < 0) document.body.classList.add('closed');
  }
  // 受付の始まる前だけ出す文（始まる日になったら、見る人の端末の日付で、かくす）
  for (const el of document.querySelectorAll('[data-from]')) if (daysTo(el.dataset.from) <= 0) el.hidden = true;
  return { copy, copyNow, copyPart, said, store, daysTo, leftText };
})();
