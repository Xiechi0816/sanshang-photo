"use strict";
// 靜態上傳頁（GitHub Pages）：API 在 Supabase Edge（config.js 的 PHOTO_API_BASE）。
// 照片向 API 拿 Drive resumable session 後由瀏覽器直傳 Drive，不經伺服器；訂單權杖只能操作自己這筆。
const API = String(window.PHOTO_API_BASE || "").replace(/\/+$/, "");
const params = new URLSearchParams(location.search);
const MAX_PER_PICK = Math.min(50, Math.max(1, Number(params.get("maxPick")) || 40)); // 每次選取上限，第零期真機實測後定（約 30–50）
const CONCURRENCY = 3; // 同時只傳 3 張，避免低階手機閃退
const MAX_PER_ORDER = 199;
const MAX_FILE_BYTES = 60 * 1024 * 1024; // 和伺服器同一個上限

const LINE_CHAT = "https://line.me/R/oaMessage/@068tmxne/?"; // 後面接要幫客人帶好的話，只帶訂單編號
const SHOTS_SHOWN = 12; // 縮圖先排這麼多，其他收起來，不然傳 100 張要捲很久才到送出

const state = { files: [], seen: new Set(), orderId: null, orderToken: null, uploaded: 0, payCfg: null, quote: null, sending: false, allShots: false };
const $ = (id) => document.getElementById(id);

// 客人頁只有一般洗照片（4x6 / 3x5）。
$("pickHint").textContent = `每次最多選 ${MAX_PER_PICK} 張，可分批加入；一筆訂單最多 ${MAX_PER_ORDER} 張，200 張以上請直接跟店家聯絡。`;

// 選照片時就擋下伺服器一定不收的檔案，免得整筆訂單建好了才卡在那一張。
function unusable(f) {
  if (!f.size || f.size > MAX_FILE_BYTES) return true;
  return Boolean(f.type) && !/^image\//.test(f.type) && !/\.(heic|heif|jpe?g|png)$/i.test(f.name);
}
function dedupeKey(f) { return `${f.name}|${f.size}|${f.lastModified}`; }

// 說明一律寫在頁面上：LINE 等 App 裡的瀏覽器不一定會顯示跳出來的視窗，客人會以為照片都加進去了。
function pickMessage(lines) {
  $("pickMsg").textContent = lines.join("\n");
  $("pickMsg").hidden = !lines.length;
}

$("pickBtn").onclick = () => $("fileInput").click();
$("fileInput").onchange = async (e) => {
  const picked = [...e.target.files];
  e.target.value = "";
  const say = [];
  pickMessage(say);
  if (picked.length > MAX_PER_PICK) {
    pickMessage([`一次最多選 ${MAX_PER_PICK} 張，您選了 ${picked.length} 張，這次都還沒加入。請分批再選一次，已經加入的照片不會不見。`]);
    return;
  }
  let skipped = 0;
  const rejected = [];
  for (const f of picked) {
    if (unusable(f)) { rejected.push(f.name); continue; }
    // 去重比檔名＋大小＋修改時間，不讀全檔算雜湊（吃記憶體）；同一張要洗兩種尺寸是正常需求，所以尺寸也算在內。
    const key = `${dedupeKey(f)}|${$("size").value}`;
    if (state.seen.has(key)) { skipped += 1; continue; }
    const copiesNow = Number($("copies").value) || 1;
    const printsNow = state.files.reduce((s, x) => s + x.copies, 0);
    if (printsNow + copiesNow > MAX_PER_ORDER) { say.push(`一筆訂單最多 ${MAX_PER_ORDER} 張（含每張份數），超過的沒有加入，請另開一筆或跟店家聯絡。`); break; }
    state.seen.add(key);
    const item = { file: f, key, size: $("size").value, copies: Number($("copies").value), done: false };
    state.files.push(item);
    addShot(item);
  }
  showAdded(skipped ? `（跳過重複 ${skipped} 張）` : "");
  if (rejected.length) say.push(`有 ${rejected.length} 個檔案不能洗（不是照片、是空檔，或超過 60MB），已略過：`, ...rejected.slice(0, 5));
  pickMessage(say);
  updateQuote();
};

function showAdded(extra = "") {
  const n = state.files.length;
  updateProgress(n ? `已加入 ${n} 張${extra}，可再分批加入` : "尚未加入照片");
  $("sendInfo").hidden = !n;
  foldShots();
}
// 只管要不要收合，不碰進度文字：傳完再按「看全部」不能又變回「可再分批加入」
function foldShots() {
  const n = state.files.length;
  $("thumbs").className = n > SHOTS_SHOWN && !state.allShots ? "short" : "";
  $("allShots").hidden = n <= SHOTS_SHOWN;
  $("allShots").textContent = state.allShots ? "收起來" : `看全部 ${n} 張`;
}
$("allShots").onclick = () => { state.allShots = !state.allShots; foldShots(); };

// 每張一格：縮圖、尺寸份數、移除。讀不出縮圖的（有些手機的 HEIC）也要有一格，客人才看得到、拿得掉。
// 只做小縮圖，不預覽原圖（原圖預覽是閃退主因）。縮圖併發上限 2，避免一次選 40 張同時解碼 OOM。
let thumbActive = 0; const thumbQueue = [];
function addShot(item) {
  const name = item.file.name, dot = name.lastIndexOf(".");
  item.tile = el("figure", "shot");
  item.pic = el("span", "pic", dot > 0 ? name.slice(dot + 1, dot + 6).toUpperCase() : "照片");
  const x = el("button", "take-out", "×");
  x.type = "button";
  x.setAttribute("aria-label", `移除 ${name}`);
  x.onclick = () => removeShot(item);
  item.tile.append(item.pic, el("figcaption", "", `${item.size}${item.copies > 1 ? `・${item.copies} 份` : ""}`), x);
  $("thumbs").appendChild(item.tile);
  thumbQueue.push(item);
  pumpThumbs();
}
// 訂單建好後照片就定了，不能再拿掉，不然張數會和伺服器對不上
function removeShot(item) {
  const at = state.files.indexOf(item);
  if (at < 0 || state.sending || state.orderId) return;
  state.files.splice(at, 1);
  state.seen.delete(item.key);
  item.tile.remove();
  pickMessage([]);
  showAdded();
  updateQuote();
}
async function pumpThumbs() {
  if (thumbActive >= 2 || !thumbQueue.length) return;
  thumbActive += 1;
  try { await makeThumb(thumbQueue.shift()); } finally { thumbActive -= 1; pumpThumbs(); }
}
async function makeThumb(item) {
  if (!state.files.includes(item)) return;
  let bmp = null;
  const canvas = document.createElement("canvas");
  try {
    // 只給寬度，高度照比例；兩個都給會把照片壓扁
    bmp = await createImageBitmap(item.file, { resizeWidth: 200, resizeQuality: "low" });
    // 有的舊手機不理 resizeWidth，照樣給原圖大小，所以這裡再縮一次
    const small = Math.min(1, 200 / bmp.width);
    canvas.width = Math.round(bmp.width * small); canvas.height = Math.max(1, Math.round(bmp.height * small));
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const img = document.createElement("img");
    img.src = canvas.toDataURL("image/jpeg", 0.6);
    img.alt = item.file.name;
    item.pic.textContent = "";
    item.pic.appendChild(img);
  } catch { /* 讀不出來就留著檔案種類那幾個字，照樣上傳原檔 */ }
  finally { bmp?.close(); canvas.width = canvas.height = 0; }
}

function items() {
  const byKey = new Map();
  for (const f of state.files) {
    const k = `${f.size}|${f.copies}`;
    byKey.set(k, (byKey.get(k) || 0) + 1);
  }
  return [...byKey.entries()].map(([k, count]) => {
    const [size, copies] = k.split("|");
    return { size, count, copies: Number(copies) };
  });
}

// 這次送出的識別碼：同一批照片＋同樣資料重按（或頁面重開後重選同一批）都用同一個，伺服器會接續同一筆訂單。
// 只存雜湊與隨機碼，不把姓名電話存在手機裡；一天後失效。
const REQUEST_KEY = "sanshang-photo-request";
const REQUEST_TTL_MS = 24 * 60 * 60 * 1000;
function hash36(text) {
  let h = 0x811c9dc5;
  for (const ch of text) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function requestId() {
  const batch = state.files.map((f) => `${dedupeKey(f.file)}|${f.size}|${f.copies}`).sort().join("\n");
  const print = hash36([$("nickname").value.trim(), $("phone").value.trim(), $("note").value, batch].join("\n"));
  if (state.request && state.request.print === print) return state.request.id;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(REQUEST_KEY) || "null"); } catch {}
  const usable = saved && saved.print === print && Date.now() - saved.at < REQUEST_TTL_MS;
  state.request = usable ? saved : { print, id: newId(), at: Date.now() };
  try { localStorage.setItem(REQUEST_KEY, JSON.stringify(state.request)); } catch {}
  return state.request.id;
}
function clearRequest() {
  state.request = null;
  try { localStorage.removeItem(REQUEST_KEY); } catch {}
}

let quoteSeq = 0;
async function updateQuote() {
  const seq = ++quoteSeq;
  state.quote = null;
  if (!state.files.length) { $("quoteBox").textContent = ""; showPay(); return; }
  let res, data;
  try {
    res = await fetch(`${API}/quote`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: items() }) });
    data = await res.json();
  } catch {
    // 斷線時不能留著上一次的金額，會跟現在的張數對不上
    if (seq === quoteSeq) { $("quoteBox").textContent = "網路不穩，暫時算不出金額，送出訂單後會顯示"; showPay(); }
    return;
  }
  if (seq !== quoteSeq) return;
  const quote = data.quote;
  state.quote = (res.ok && quote) || null;
  showPay();
  if (!res.ok || !quote) { $("quoteBox").textContent = data.error || "試算失敗，請稍後再試"; return; }
  $("quoteBox").textContent = quote.needsHuman
    ? `共 ${quote.totalPrints} 張，量大由店家確認價格`
    : `共 ${quote.totalPrints} 張 × ${quote.unitPrice} 元，NT$ ${quote.total}${quote.topUp ? "；" + quote.topUp.message : ""}`;
}

// 帳號等客人說要先轉帳、或張數多到一定要先付訂金才拿出來；取件付現的人不用看到一大塊
function showPay() {
  const d = state.quote && state.quote.deposit, must = Boolean(d && d.required);
  $("payFirstLabel").hidden = must;
  $("payNeed").hidden = !must;
  $("payNeed").textContent = must ? `滿 100 張要先付訂金 ${d.depositAmount} 元，或直接全付 ${d.fullAmount} 元，入帳後才開始洗。` : "";
  $("paymentBox").hidden = Boolean(state.orderId) || !(must || $("payFirst").checked); // 訂單成立後，下面的結果區有同一份
}
$("payFirst").onchange = showPay;

function updateProgress(text) {
  $("progress").textContent = text;
  const total = state.files.length || 1;
  $("barFill").style.width = Math.round((state.uploaded / total) * 100) + "%";
  // 送出鈕在進度條下面好幾個畫面，按完看不到上面，所以鈕上和結果區也跟著寫
  if (state.sending) { $("submitBtn").textContent = `上傳中 ${state.uploaded} / ${state.files.length} 張`; if (state.orderId) $("resStatus").textContent = `照片上傳中 ${state.uploaded} / ${state.files.length} 張，請勿離開…`; }
}

function fileKey(f) {
  // 短識別碼（FNV-1a 加檔案大小）：同一張重選會得到同一個 key，已傳完的自動跳過
  return `${hash36(`${dedupeKey(f.file)}|${f.size}|${f.copies}`)}-${f.file.size.toString(36)}`;
}
async function api(path, body) {
  const res = await fetch(`${API}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; e.code = data.code; throw e; }
  return data;
}
async function uploadOne(orderId, item) {
  const key = fileKey(item);
  const f = item.file;
  const auth = { orderId, orderToken: state.orderToken, key };
  const s = await api("/upload-session", { ...auth, size: item.size, copies: item.copies, name: f.name, mime: f.type || "image/jpeg", bytes: f.size });
  if (s.alreadyUploaded) return;
  const put = await fetch(s.sessionUrl, { method: "PUT", headers: { "Content-Type": f.type || "image/jpeg" }, body: f });
  if (!put.ok) { const e = new Error(`Drive HTTP ${put.status}`); e.status = put.status >= 500 || put.status === 429 ? put.status : 0; throw e; }
  const meta = await put.json();
  await api("/upload-complete", { ...auth, fileId: meta.id });
}

async function uploadAll(orderId) {
  const queue = state.files.filter((f) => !f.done);
  let index = 0;
  async function worker() {
    while (index < queue.length) {
      const item = queue[index++];
      let ok = false;
      let lastErr = null;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        try { await uploadOne(orderId, item); ok = true; }
        catch (e) { lastErr = e; if (e.status && e.status >= 400 && e.status < 500 && e.status !== 429) break; } // 4xx 重試無用
        if (!ok && attempt < 2) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
      if (!ok) throw new Error(lastErr && lastErr.status >= 400 && lastErr.status < 500 ? lastErr.message : "上傳失敗，請檢查網路後重新送出，已傳完的會自動跳過");
      item.done = true;
      state.uploaded += 1;
      updateProgress(`上傳中 ${state.uploaded} / ${state.files.length} 張，請勿離開`);
    }
  }
  // 有一張失敗也要等其他張傳完才回報；否則客人馬上重按，還在傳的那幾張會再傳一份。
  const done = await Promise.allSettled(Array.from({ length: CONCURRENCY }, worker));
  const failed = done.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}

// ---- 複製：先試 navigator.clipboard，LIFF 內可能被擋，退回 execCommand，再退回頁面上一格選好的字讓客人長按複製 ----
function legacyCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed"; ta.style.top = "0"; ta.style.left = "0"; ta.style.opacity = "0"; ta.style.fontSize = "16px";
  document.body.appendChild(ta);
  ta.focus(); ta.select();
  try { ta.setSelectionRange(0, text.length); } catch {}
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  document.body.removeChild(ta);
  return ok;
}
function showToCopy(text, btn) {
  const old = btn.nextElementSibling;
  const box = old && old.className === "copy-fallback" ? old : el("input", "copy-fallback");
  box.value = text; box.readOnly = true;
  box.setAttribute("aria-label", "長按這裡複製");
  if (box !== old) btn.after(box);
  box.focus(); box.select();
}
async function copyText(text, btn) {
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext !== false) { await navigator.clipboard.writeText(text); ok = true; }
  } catch { ok = false; }
  if (!ok) ok = legacyCopy(text);
  if (!ok && btn) showToCopy(text, btn);
  if (btn) {
    const original = btn.dataset.label || btn.textContent;
    btn.dataset.label = original;
    btn.textContent = ok ? "已複製 ✓" : "已顯示，請長按複製";
    btn.classList.add("copied");
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = original; btn.classList.remove("copied"); }, 2000);
  }
  return ok;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function payRow(key, value, opts = {}) {
  const li = el("li");
  li.appendChild(el("span", "k", key));
  li.appendChild(el("span", opts.big ? "v big-num" : "v", value));
  if (opts.copy) {
    const b = el("button", "secondary copy-btn", opts.copyLabel || "複製");
    b.type = "button";
    b.onclick = () => copyText(opts.copy, b);
    li.appendChild(b);
  }
  return li;
}

// 送出前的付款區：先講順序（先送出拿編號→再匯款→備註寫編號），再條列代號／帳號；只列代號、帳號、金額、備註。
function renderPaymentBox() {
  const box = $("paymentBox");
  box.textContent = "";
  const cfg = state.payCfg;
  box.appendChild(el("div", "pay-title", "要先轉帳的話，請照這個順序："));
  const ol = el("ol");
  ol.appendChild(el("li", null, "先按下方「送出訂單」，拿到訂單編號"));
  ol.appendChild(el("li", null, "再用郵局轉帳匯款"));
  ol.appendChild(el("li", null, "匯款備註欄輸入訂單編號"));
  box.appendChild(ol);
  if (!cfg) { box.appendChild(el("p", null, "收款資訊載入中…")); return; }
  if (!cfg.ready) { box.appendChild(el("p", null, "郵局轉帳收款資訊待店家提供，店家確認後會傳給您，請先不要轉帳到其他帳號。")); return; }
  const ul = el("ul", "pay-list");
  ul.appendChild(payRow("銀行代號", cfg.bankCodeText || cfg.bankCode));
  ul.appendChild(payRow("帳號", cfg.accountNumber, { big: true }));
  ul.appendChild(payRow("金額", "送出訂單後顯示"));
  ul.appendChild(payRow("備註", "請寫訂單編號"));
  box.appendChild(ul);
}

// 用 LINE 帶好訂單編號：待付款的傳了會記成「客人說已轉帳」，所以字要寫清楚；其他狀態系統會回目前進度
function lineLink(id, unpaid) {
  // told：按過「轉好帳了」。不知道後來有沒有真的傳，所以之後只寫傳編號，不說付了沒
  const a = el("a", "secondary to-line", unpaid === "told" ? "用 LINE 傳訂單編號" : unpaid ? "轉好帳了，用 LINE 傳訂單編號" : "用 LINE 問洗好了沒");
  if (unpaid === true) a.onclick = () => { try { const last = JSON.parse(localStorage.getItem(LAST_KEY)); if (last.id === id) localStorage.setItem(LAST_KEY, JSON.stringify({ ...last, unpaid: "told" })); } catch {} };
  a.href = LINE_CHAT + encodeURIComponent(id);
  return a;
}

// 記住這支手機最後一筆的編號，關掉頁面也找得回來。只記編號、時間、有沒有先付款，不記姓名電話和取件碼。
const LAST_KEY = "sanshang-photo-last";
const LAST_TTL_MS = 30 * 24 * 60 * 60 * 1000;
function rememberOrder(order) {
  try { localStorage.setItem(LAST_KEY, JSON.stringify({ id: order.id, at: Date.now(), unpaid: order.state === "待付款" })); } catch {}
}
function showLastOrder() {
  let last = null;
  try { last = JSON.parse(localStorage.getItem(LAST_KEY) || "null"); } catch {}
  if (!last || typeof last.id !== "string" || !(Date.now() - last.at < LAST_TTL_MS)) return;
  const day = new Date(last.at);
  $("lastWhen").textContent = `您 ${day.getMonth() + 1}/${day.getDate()} 送出的訂單`;
  $("lastId").textContent = last.id;
  $("lastCopy").onclick = () => copyText(last.id, $("lastCopy"));
  $("lastLine").appendChild(lineLink(last.id, last.unpaid));
  $("lastGone").onclick = () => { try { localStorage.removeItem(LAST_KEY); } catch {} $("lastOrder").hidden = true; };
  $("lastOrder").hidden = false;
}

// 送出後結果區：訂單編號大字＋複製、取件說明、轉帳條列、目前狀態、最後提醒。
function renderResult(order, payment) {
  $("result").hidden = false;
  $("lastOrder").hidden = true;
  showPay();
  $("resOrderId").textContent = order.id;
  $("copyOrderBtn").onclick = () => copyText(order.id, $("copyOrderBtn"));
  $("resPickup").textContent = `取件時請報訂單編號（或取件碼 ${order.pickupCode}）。洗好後店家會用電話或 LINE 通知您來店取件。`;
  const box = $("resPayment");
  box.textContent = "";
  if (!payment || payment.mode !== "transfer") {
    box.appendChild(el("div", "paybox", (payment && payment.message) || "收款資訊待店家提供，請先不要轉帳。"));
    return;
  }
  const wrap = el("div", "paybox");
  wrap.appendChild(el("div", "pay-title", "已拿到訂單編號，現在可以匯款："));
  const ul = el("ul", "pay-list");
  ul.appendChild(payRow("銀行代號", payment.bankCodeText));
  ul.appendChild(payRow("帳號", payment.accountNumber, { big: true, copy: payment.accountNumber, copyLabel: "複製帳號" }));
  ul.appendChild(payRow("金額", payment.amountText));
  ul.appendChild(payRow("備註", `請寫訂單編號 ${payment.memo}`));
  wrap.appendChild(ul);
  wrap.appendChild(el("p", null, "轉完請回報帳號後五碼，我們確認入帳後開洗。"));
  box.appendChild(wrap);
}

// 轉帳後回報後五碼：店家對郵局明細時用。只有待付款的訂單才顯示。
function renderLast5Form(order) {
  const old = $("last5Box");
  if (old) old.remove();
  if (order.state !== "待付款") return;
  const box = el("div", "paybox");
  box.id = "last5Box";
  box.appendChild(el("div", "pay-title", "轉帳後，請填轉出帳號的後五碼："));
  const input = el("input");
  input.id = "last5"; input.inputMode = "numeric"; input.maxLength = 5; input.placeholder = "例如：12345";
  input.setAttribute("aria-label", "轉帳帳號後五碼");
  const btn = el("button", "secondary", "送出後五碼");
  btn.type = "button";
  const msg = el("p", "muted", "還沒轉帳可以先不填，之後在 LINE 傳「訂單編號 後五碼」也可以。");
  btn.onclick = async () => {
    if (!/^\d{5}$/.test(input.value.trim())) { msg.textContent = "請填 5 位數字"; input.focus(); return; }
    btn.disabled = true;
    try {
      const data = await api("/orders/action", { id: order.id, orderToken: state.orderToken, action: "report-payment", last5: input.value.trim() });
      input.disabled = true;
      msg.textContent = "已收到後五碼，店家核對郵局入帳明細後就會開洗。";
      $("resStatus").textContent = data.order.state;
      showNext(data.order);
    } catch (e) { btn.disabled = false; msg.textContent = e.message; }
  };
  box.append(input, btn, msg);
  $("resPayment").appendChild(box);
}

// 送出之後客人下一步要做什麼
function showNext(order) {
  const unpaid = order.state === "待付款";
  $("resNext").textContent = unpaid ? "轉帳後，請填上面的後五碼，或用 LINE 傳訂單編號給我們，方便我們查有沒有收到。" : "想知道洗好了沒，用 LINE 傳訂單編號就查得到。";
  $("resLine").textContent = "";
  $("resLine").appendChild(lineLink(order.id, unpaid));
  rememberOrder(order);
}

function showError(msg) {
  $("errorMsg").textContent = msg;
  $("errorMsg").hidden = !msg;
}

// 電話前端先驗（後端同規則再驗一次）
function validPhone(raw) {
  let s = String(raw || "").normalize("NFKC").replace(/[\s\-()（）.]/g, "");
  if (/^\+?886/.test(s)) s = "0" + s.replace(/^\+?886/, "").replace(/^0/, "");
  return /^(09\d{8}|0[2-8]\d{7,8})$/.test(s);
}

// 訂單建好後，稱呼、電話、備註就定了；欄位鎖住，免得客人以為改了有效。
function lockForm(locked) {
  for (const id of ["pickBtn", "nickname", "phone", "note"]) $(id).disabled = locked;
  $("shots").className = locked ? "locked" : "";
}

const OFFLINE = /failed to fetch|load failed|networkerror|network connection|offline/i; // Chrome、Safari、Firefox 斷線時的說法
const SUBMIT_TEXT = "送出訂單開始洗";
$("submitBtn").onclick = async () => {
  if (!state.files.length) { showError("請先加入照片"); return; }
  if (!$("nickname").value.trim()) { showError("請填您的稱呼（取件核對用）"); $("nickname").focus(); return; }
  if (!validPhone($("phone").value)) { showError("請填正確的聯絡電話（手機 09 開頭 10 碼，或市話含區碼）"); $("phone").focus(); return; }
  $("submitBtn").disabled = true;
  state.sending = true;
  // 傳到一半要關掉頁面時，瀏覽器會先問一次
  window.onbeforeunload = (e) => { e.preventDefault(); e.returnValue = "照片還沒傳完"; return e.returnValue; };
  $("submitBtn").textContent = "送出中…";
  lockForm(true);
  showError("");
  try {
    if (!state.orderId) {
      const res = await fetch(`${API}/orders`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nickname: $("nickname").value, phone: $("phone").value, items: items(), note: $("note").value, requestId: requestId() }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "建單失敗");
      state.orderId = data.order.id;
      state.orderToken = data.orderToken;
      renderResult(data.order, data.payment);
      $("resStatus").textContent = "照片上傳中，請勿離開…";
      // 上次其實已經送出成功、只是沒收到回應，重開頁面又選了同一批：不用再傳，直接顯示結果。
      if (data.order.state !== "待上傳") { state.files.forEach((f) => { f.done = true; }); state.uploaded = state.files.length; }
    }
    let wakeLock = null;
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
    try { await uploadAll(state.orderId); } finally { try { await wakeLock?.release(); } catch {} }
    let data;
    try {
      data = await api("/orders/action", { id: state.orderId, orderToken: state.orderToken, action: "submit", payFirst: $("payFirst").checked });
    } catch (e) {
      // 伺服器說還沒收齊：下次按送出時每張重新核對，已收到的會自動跳過。
      if (e.code === "UPLOAD_INCOMPLETE") { state.files.forEach((f) => { f.done = false; }); state.uploaded = 0; }
      throw e;
    }
    clearRequest();
    state.sending = false;
    updateProgress(`完成！共 ${state.files.length} 張已送出`);
    // 通知店家的結果要明講：測試單靜默不通知會讓下單的人以為系統沒收到（2026-12-18 22:13 實測）。
    const notifyText = {
      sent: "已通知店家",
      queued: "通知店家排隊中，系統會自動重送",
      "skipped-test": "這是測試訂單（稱呼或備註含「測試」），系統不會通知店家；要驗證通知請用不含「測試」的稱呼下單",
      duplicate: "這筆訂單先前已送出過",
      failed: "通知店家失敗，系統會自動重試",
    }[data.momNotify && data.momNotify.status] || "";
    $("resStatus").textContent = notifyText ? `${data.order.state}・${notifyText}` : data.order.state;
    renderLast5Form(data.order);
    showNext(data.order);
    $("submitBtn").hidden = true;
    $("result").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    // 連不上時瀏覽器給的是英文（Failed to fetch、Load failed），客人看不懂
    showError(OFFLINE.test(err.message) ? "網路斷了一下。請再按一次送出，傳過的照片不會重傳，也不會變成兩筆訂單。" : err.message);
    if (state.orderId) $("resStatus").textContent = "照片還沒傳完，請回到上面再按一次送出";
  } finally {
    state.sending = false;
    window.onbeforeunload = null;
    $("submitBtn").textContent = SUBMIT_TEXT;
    $("submitBtn").disabled = false;
    lockForm(Boolean(state.orderId));
  }
};

fetch(`${API}/payment-config`).then((r) => r.json()).then((cfg) => {
  state.payCfg = cfg;
  renderPaymentBox();
}).catch(() => { state.payCfg = { ready: false }; renderPaymentBox(); });
showLastOrder();
// 重新整理或按上一頁回來時，有的瀏覽器會自己把「先轉帳」勾回去，匯款資訊要跟著出來
window.onpageshow = showPay;
