"use strict";
// 客人掃 QR code 進來的頁面：看照片、存到手機。照片由店家自己的程式轉出來，這裡不會碰到 Google 雲端。
(function () {
  const API = String(window.ID_PHOTO_API_BASE || "").replace(/\/+$/, ""), $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search), k = query.get("k") || "", ua = navigator.userAgent || "";
  const url = (path, extra = "") => `${API}${path}?k=${encodeURIComponent(k)}${extra}`;
  // iPad 的瀏覽器會自稱是 Mac，要多看有沒有觸控
  const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), phone = apple || /Android/.test(ua), inLine = /\bLine\//i.test(ua);
  // 保存半年，算法和卡片上印的一樣（site/card/draw.js 的 until）：沒有那一天就用當月最後一天
  function until(date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || ""); if (!m) return "";
    const y = +m[1], n = +m[2] + 5, last = new Date(Date.UTC(y, n + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, n, Math.min(+m[3], last))).toISOString().slice(0, 10).replace(/-/g, ".");
  }
  let info = null, file = null, getting = null;

  function tip(text, ok = false) { $("tip").textContent = text; $("tip").className = ok ? "ok" : ""; }
  function none(title, text, retry = false) { $("show").hidden = $("more").hidden = true; $("none").hidden = false; $("noneTitle").textContent = title; $("noneText").textContent = text; $("again").hidden = !retry; }
  const later = () => none("照片暫時打不開", "可能是網路不穩。等一下再試，還是不行就打電話給我們。", true);

  // 原檔先抓好放著：iPhone 要在按下去的當下就把檔案交出去，等按了才下載會被擋掉
  function original() {
    if (!getting) getting = fetch(url("/photo")).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); }).then((b) => { file = new File([b], info.file, { type: b.type }); return file; }).catch((e) => { getting = null; throw e; });
    return getting;
  }
  const canShare = () => { try { return apple && Boolean(file) && Boolean(navigator.canShare) && navigator.canShare({ files: [file] }); } catch { return false; } };

  async function save() {
    if (inLine) { location.href = `${location.pathname}?k=${encodeURIComponent(k)}&openExternalBrowser=1`; return tip("沒有跳出去的話，長按上面的照片也可以儲存。"); }
    if (apple) {
      if (!file) { tip("照片準備中，請等一下…"); try { await original(); } catch { return tip("網路不穩，請再按一次。"); } return tip("好了，請再按一次。", true); }
      if (canShare()) {
        try { await navigator.share({ files: [file] }); tip("選「儲存影像」的話，照片已經在相簿裡了。", true); } catch (e) { tip(e.name === "AbortError" ? "要存的話再按一次，選「儲存影像」。" : "長按上面的照片，就可以存起來。"); }
        return;
      }
      return tip("長按上面的照片，就可以存起來。");
    }
    const a = document.createElement("a"); a.href = url("/photo", "&dl=1"); a.rel = "noopener"; document.body.append(a); a.click(); a.remove();
    tip(phone ? "下載好了會在相簿或「下載」裡。" : "已經開始下載，請看電腦的「下載」資料夾。", true);
  }

  async function open() {
    $("show").hidden = $("more").hidden = false; $("none").hidden = true;
    if (!k) return none("請掃卡片上的 QR code", "這個頁面要從證件照卡片上的 QR code 打開。");
    let res;
    const photo = $("photo"), shown = new Promise((ok, no) => { photo.onload = ok; photo.onerror = no; });
    shown.catch(() => {}); photo.src = url("/photo"); // 資料和照片同時抓，比較快
    try { res = await fetch(url("/card")); } catch { return later(); }
    if (res.status === 404) return none("找不到這張照片", "請再掃一次卡片上的 QR code。還是找不到的話，打電話或用 LINE 問我們。");
    if (res.status === 403) return none("這張照片已經停止提供", "還需要電子檔的話，請打電話或用 LINE 問我們。");
    if (!res.ok) return later();
    try { info = await res.json(); } catch { return later(); }
    const rows = [["訂單編號", info.orderNo], ["日期", info.date.replace(/-/g, ".")], ["下載期限", until(info.date)], ["姓名", info.name], ["電話", info.phone]];
    $("info").replaceChildren(...rows.filter(([, v]) => v).map(([t, v]) => { const d = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = t; dd.textContent = v; d.append(dt, dd); return d; }));
    $("info").hidden = false;
    try { await shown; } catch { return later(); }
    photo.hidden = false; $("wait").hidden = true; $("frame").className = "";
    $("save").textContent = inLine ? "用瀏覽器打開再下載" : phone ? "存到手機相簿" : "下載照片"; $("save").disabled = false;
    tip(inLine ? "也可以長按照片，直接儲存。" : apple ? "按下去之後，選「儲存影像」。" : "");
    if (apple && !inLine) original().catch(() => {});
  }
  $("save").onclick = save; $("again").onclick = open;
  open();
})();
