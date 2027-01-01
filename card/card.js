"use strict";
// 店裡用的輸入頁：放照片、填日期和電話，存進雲端後產生可以印的卡片。密語和洗照片訂單後台共用，只存在這台電腦。
(function () {
  const API = String(window.ID_PHOTO_API_BASE || "").replace(/\/+$/, ""), PAGE = window.ID_PHOTO_PAGE, KEY = "sanshang-admin-token", MAX = 15 * 1024 * 1024;
  const { drawCard, cardFile, dotted } = window.CARD, $ = (id) => document.getElementById(id);
  const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  // 印在卡片上的網址，印出去就不能改。openExternalBrowser=1 讓 LINE 改用手機的瀏覽器打開，才能存檔。
  const link = (card) => `${PAGE}?k=${card.token}&openExternalBrowser=1`;
  const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  const pretty = (v) => { const d = v.normalize("NFKC").replace(/[\s()-]/g, ""); return /^09\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 7)}-${d.slice(7)}` : /^0[2-8]\d{7,8}$/.test(d) ? `${d.slice(0, 2)}-${d.slice(2)}` : v; };
  // photo：這張照片；card：已經存進雲端的資料，還沒存就是 null
  const S = { photo: null, card: null, cards: [], more: null, unread: false, request: null, busy: false, ownDate: false, ask: null, bg: null, next: null, drawn: null, drawing: Promise.resolve() };

  const loadImage = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("圖片打不開")); i.src = src; });
  const form = () => ({ date: $("date").value, phone: pretty($("phone").value.trim()), name: $("name").value.trim().replace(/\s+/g, " ") });
  const changed = () => { const f = form(); return Boolean(S.card) && ["date", "phone", "name"].some((k) => f[k] !== S.card[k]); };
  function say(text, good = false) { $("msg").textContent = text; $("msg").className = good ? "msg good" : "msg"; }

  async function call(path, init = {}) {
    let res, data = null;
    try { res = await fetch(API + path, { ...init, headers: { ...(init.headers || {}), "x-admin-token": localStorage.getItem(KEY) || "" }, signal: AbortSignal.timeout(90000) }); } catch { throw new Error("網路不穩，沒有收到回應，請再按一次。"); }
    if (res.status === 401) { login("密語不對，請再輸入一次。"); throw Object.assign(new Error("請先登入"), { login: true }); }
    if (res.ok && init.raw) return res;
    try { data = await res.json(); } catch { /* 下面會說明 */ }
    if (!res.ok || !data) throw new Error((data && data.error) || "系統忙碌，請稍後再試");
    return data;
  }
  const act = (body) => call("/cards/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  // ---- 畫面 ----
  function login(text = "") { $("desk").hidden = $("nav").hidden = true; $("login").hidden = false; $("loginMsg").textContent = text; $("token").focus(); }
  function render() {
    const f = form(), card = S.card, dirty = changed();
    $("title").textContent = card ? `${card.name || `${card.phone} `}的卡片` : "做一張卡片";
    $("go").textContent = S.busy ? "存到雲端中…" : card ? "存好修改" : "做卡片";
    $("go").disabled = S.busy; $("go").hidden = Boolean(card) && !dirty && !S.busy;
    $("after").hidden = !card || dirty || card.off;
    if (card) $("view").href = link(card);
    $("thumb").hidden = !S.photo; if (S.photo) $("thumb").src = S.photo.img.src;
    $("dropTitle").textContent = S.photo ? (card ? "換下一位客人的照片" : "換一張") : "放證件照";
    const w = S.photo && S.photo.img.naturalWidth, h = S.photo && S.photo.img.naturalHeight;
    $("dropText").textContent = S.photo ? `${w}×${h} 像素${Math.max(w, h) < 500 ? "，有點小，客人拿去印可能會糊" : ""}` : "會印在卡片左邊，客人掃 QR code 也看到這張。\n按這裡選原檔，不要用截圖。";
    // 打字很快時只畫最後一次；存檔、列印會等這裡畫完
    const view = { bg: S.bg, photo: S.photo && S.photo.img, qr: card ? window.makeQr(link(card)) : null, ...f, orderNo: card ? card.orderNo : "" };
    S.next = view; S.drawing = S.drawing.then(async () => { if (S.next === view && S.bg) { await drawCard($("card"), view); S.drawn = view; } }).catch(() => {});
  }
  function blank() {
    S.photo = S.card = S.request = null; S.ownDate = false;
    $("date").value = today(); $("phone").value = $("name").value = $("file").value = ""; say(""); render();
  }

  async function pick(file) {
    $("file").value = "";
    if (!file || S.busy) return;
    if (!/^image\/(jpeg|png)$/.test(file.type)) return say("只收 JPG 或 PNG。其他格式請先在修圖軟體另存成 JPG。");
    if (file.size > MAX) return say("照片超過 15MB，請另存成 JPG 再放進來。");
    let img; try { img = await loadImage(URL.createObjectURL(file)); } catch { return say("這個檔案打不開，請換一張。"); }
    if (S.card) blank(); // 上一張已經做好，換照片就是下一位：清掉電話和姓名，免得印到別人的
    if (!S.ownDate) $("date").value = today(); // 頁面開著過夜也會是今天
    S.photo = { blob: file, img, id: newId() };
    say(""); render(); $("phone").focus();
  }

  async function go(e) {
    e.preventDefault();
    if (S.busy) return;
    if (!S.photo) return say("先放照片。");
    const f = form(), was = S.card;
    if (!f.phone) { $("phone").focus(); return say("還沒填客人電話。"); }
    S.busy = true; say(""); render();
    try {
      let r;
      if (was) r = await act({ id: was.id, action: "update", ...f });
      else {
        // 內容沒變又按一次就用同一個識別碼，雲端不會存兩張
        const key = JSON.stringify([f, S.photo.id]); if (!S.request || S.request.key !== key) S.request = { key, id: newId() };
        const body = new FormData(); for (const [k, v] of Object.entries({ ...f, requestId: S.request.id })) body.set(k, v);
        body.set("photo", S.photo.blob, "photo");
        r = await call("/cards", { method: "POST", body });
      }
      show(r.card); say(`${was ? "改好了，QR code 不變。" : "做好了，可以印了。"}${orderText(r)}`, true);
    } catch (err) { say(err.message); }
    S.busy = false; render();
  }
  const orderText = ({ card, orderChecked }) => (card.orderNo ? `訂單編號 ${card.orderNo}。` : orderChecked ? "這支電話查不到訂單，訂單編號先空著。" : "訂單資料庫沒有回應，訂單編號先空著。等一下從下面按「打開」會再查一次。");
  function show(card) { S.card = card; for (const k of ["date", "phone", "name"]) $(k).value = card[k]; keep(card); }

  // ---- 存圖、列印 ----
  const fileName = (c) => `${["雲端證件照", c.date.replace(/-/g, ""), c.name.replace(/[\\/:*?"<>|]/g, "") || c.phone, c.orderNo].filter(Boolean).join("_")}.jpg`;
  // 還沒畫好就存，會印出空的卡片：寧可說清楚，也不要給一張空的
  async function picture() {
    await S.drawing;
    if (!S.next || S.drawn !== S.next || !S.next.photo || !S.next.qr) { say("卡片沒有畫好，請重新整理頁面，再從「做過的卡片」打開。"); return null; }
    return cardFile($("card"));
  }
  async function saveCard() {
    const blob = await picture(); if (!blob) return;
    const file = new File([blob], fileName(S.card), { type: "image/jpeg" });
    if (/iPhone|iPad|Android/.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === "AbortError") return; } }
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: file.name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    say("圖片在電腦的「下載」資料夾，用 4×6 印。", true);
  }
  async function print() {
    const blob = await picture(); if (!blob) return;
    const src = URL.createObjectURL(blob);
    $("paper").src = src; await $("paper").decode().catch(() => {});
    window.print(); setTimeout(() => URL.revokeObjectURL(src), 60000);
  }

  // ---- 做過的卡片 ----
  // 停用和刪除要再按一次確定。不用瀏覽器跳出來的視窗：有些 App 裡的瀏覽器不會顯示，按了像沒反應
  const ASK = { off: ["客人掃 QR code 會看不到照片。照片還在雲端，之後可以恢復。", "確定停用"], "delete-test": ["雲端的照片會一起刪掉，不能復原。", "確定刪除"] };
  const button = (c, what, text, look = "text") => `<button type="button" class="${look}" data-act="${what}" data-id="${esc(c.id)}">${text}</button>`;
  const buttons = (c) => (S.ask && S.ask.id === c.id
    ? `<div class="ask"><p>${ASK[S.ask.what][0]}</p>${button(c, "yes", ASK[S.ask.what][1], "line")}${button(c, "no", "先不要")}</div>`
    : `<div>${button(c, "open", "打開", "line")}${c.off ? button(c, "on", "恢復") : button(c, "off", "停用")}${c.test ? button(c, "delete-test", "刪除測試卡") : ""}</div>`);
  function keep(card) { const i = S.cards.findIndex((c) => c.id === card.id); if (i < 0) S.cards.unshift(card); else S.cards[i] = card; list(); }
  function list() {
    const q = $("find").value.trim().toLowerCase(), digits = q.replace(/\D/g, "");
    const found = S.cards.filter((c) => !q || `${c.name} ${c.phone} ${c.orderNo} ${dotted(c.date)}`.toLowerCase().includes(q) || (digits.length > 2 && c.phone.replace(/\D/g, "").includes(digits)));
    $("list").innerHTML = found.length ? found.map((c) => `<div class="made${c.off ? " off" : ""}"><div><b>${esc(c.name || "沒留姓名")}</b><span>${esc(c.phone)}</span><small>${esc([dotted(c.date), c.orderNo, c.off && "已停用"].filter(Boolean).join("・"))}</small></div>${buttons(c)}</div>`).join("") : `<p class="soft">${S.unread ? "做過的卡片沒有載入，請重新整理頁面。" : !q ? "還沒有做過卡片。" : S.more ? "最近的找不到，按下面看更早的。" : "找不到，換個字找找看。"}</p>`;
    $("more").hidden = !S.more;
  }
  async function older() {
    $("more").disabled = true; $("listMsg").textContent = "";
    try { const r = await call(`/cards?page=${encodeURIComponent(S.more)}`); S.more = r.next; S.cards.push(...r.cards.filter((c) => !S.cards.some((x) => x.id === c.id))); } catch (err) { $("listMsg").textContent = err.message; }
    $("more").disabled = false; list();
  }
  async function pressed(e) {
    const b = e.target.closest("[data-act]"), card = b && S.cards.find((c) => c.id === b.dataset.id), ask = S.ask;
    if (!card || S.busy || (ask && Date.now() - ask.at < 400)) return; // 連點兩下，第二下不算
    let what = b.dataset.act; S.ask = null; $("listMsg").textContent = "";
    if (ASK[what]) { S.ask = { id: card.id, what, at: Date.now() }; return list(); }
    if (what === "yes" && ask) what = ask.what; else if (what === "yes" || what === "no") return list();
    b.disabled = true;
    try {
      if (what === "open") {
        // 還沒有訂單編號的，打開時再查一次：訂單可能是後來才建的
        const [res, r] = await Promise.all([call(`/photo?k=${card.token}`, { raw: true }), card.orderNo ? { card } : act({ id: card.id, action: "update", date: card.date, phone: card.phone, name: card.name })]);
        const blob = await res.blob(), img = await loadImage(URL.createObjectURL(blob));
        S.photo = { blob, img, id: newId() }; show(r.card);
        say(card.off ? "這張已經停用，客人掃了打不開。要用的話先按「恢復」。" : orderText(r), !card.off); $("title").scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (what === "delete-test") {
        await act({ id: card.id, action: what }); S.cards = S.cards.filter((c) => c.id !== card.id);
        if (S.card && S.card.id === card.id) blank();
      } else {
        const { card: now } = await act({ id: card.id, action: what }); keep(now);
        if (S.card && S.card.id === now.id) { S.card = now; say(now.off ? "這張已經停用，客人掃了打不開。" : "恢復了，原本的 QR code 可以用。", !now.off); }
      }
    } catch (err) { $("listMsg").textContent = err.message; }
    b.disabled = false; render(); list();
  }

  async function start() {
    if (!localStorage.getItem(KEY)) return login();
    try { const r = await call("/cards"); S.cards = r.cards; S.more = r.next; S.unread = false; } catch (err) {
      if (err.login) return;
      if (!$("login").hidden) { $("loginMsg").textContent = err.message; return; }
      S.cards = []; S.more = null; S.unread = true; // 清單沒載入也能做新卡片
    }
    $("login").hidden = true; $("desk").hidden = $("nav").hidden = false; list(); render(); paper();
  }

  // 印刷用的底圖 850 KB，登入後才下載
  let paperAsked = false;
  function paper() {
    if (paperAsked) return;
    paperAsked = true;
    loadImage("bg.png?v=4").then((i) => { S.bg = i; render(); }).catch(() => { paperAsked = false; say("卡片底圖沒有載入，請重新整理。"); });
  }

  $("login").onsubmit = (e) => { e.preventDefault(); localStorage.setItem(KEY, $("token").value.trim()); $("token").value = ""; $("loginMsg").textContent = "登入中…"; start(); };
  $("logout").onclick = () => { localStorage.removeItem(KEY); blank(); S.cards = []; S.more = S.ask = null; $("list").innerHTML = ""; login(); };
  $("form").onsubmit = go;
  $("file").onchange = (e) => pick(e.target.files[0]);
  for (const id of ["date", "phone", "name"]) $(id).oninput = () => { if (id === "date") S.ownDate = true; say(""); render(); };
  $("saveCard").onclick = saveCard; $("print").onclick = print; $("next").onclick = blank; $("find").oninput = list; $("list").onclick = pressed; $("more").onclick = older;
  // 整頁都能放照片，沒對準框框也不會變成在瀏覽器裡打開照片
  document.addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("over"); });
  document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("drop").classList.remove("over"); });
  document.addEventListener("drop", (e) => { e.preventDefault(); $("drop").classList.remove("over"); if (!$("desk").hidden) pick(e.dataTransfer.files[0]); });
  document.addEventListener("paste", (e) => { const f = [...(e.clipboardData ? e.clipboardData.files : [])][0]; if (f && !$("desk").hidden) pick(f); });

  blank();
  start();
})();
