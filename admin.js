"use strict";
// 媽媽頁（靜態）：呼叫 Supabase Edge photo-api，密語放 x-admin-token（只存在本機 localStorage）。
const API = String(window.PHOTO_API_BASE || "").replace(/\/+$/, "");
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const TOKEN_KEY = "sanshang-admin-token";
const token = () => localStorage.getItem(TOKEN_KEY) || "";
const isTest = (o) => Boolean(o.test || /測試|test/i.test(String(o.nickname || "")) || /測試/.test(String(o.note || "")));

function showError(msg) {
  const box = $("errorMsg");
  if (box) { box.textContent = msg; box.hidden = !msg; } else if (msg) alert(msg);
}
function needLogin() { $("login").hidden = false; $("orders").innerHTML = ""; }
async function call(path, opts = {}) {
  const res = await fetch(`${API}${path}`, { ...opts, headers: { ...(opts.headers || {}), "x-admin-token": token() } });
  if (res.status === 401) { needLogin(); throw new Error("密語不對或未登入"); }
  return res;
}

// 收款動作帶識別碼：沒收到回應時保留，下次輸入同樣金額會用同一個，伺服器就不會記兩次。
const requestIds = new Map();
let busy = false;
async function act(id, action, extra = {}) {
  if (busy) return;
  busy = true;
  const key = `${id}|${action}|${extra.amount}`;
  if ("amount" in extra) {
    if (!requestIds.has(key)) requestIds.set(key, Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join(""));
    extra = { ...extra, requestId: requestIds.get(key) };
  }
  try {
    const res = await call("/orders/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action, ...extra }) });
    const data = await res.json();
    if (res.status < 500) requestIds.delete(key);
    if (!res.ok) alert(data.error || "操作失敗");
    else if (action === "ready") alert(`已改成「洗好待取」。\n系統不會自動通知客人，請打電話 ${data.order.phone || "（未留）"} 或用 LINE 告訴客人來取件。`);
  } catch (e) { alert(e.message); }
  busy = false;
  load();
}

// 還沒付的金額；價格待店家確認的不算
const dueOf = (o) => (o.total == null ? 0 : o.total - (o.payment.confirmedAmount || 0));
const CLOSED = ["已取件", "已取消", "逾期"];

function buttonsFor(o, can) {
  const b = [];
  if (o.state === "待確認入帳") {
    b.push(`<button class="primary" data-act="confirm-payment" data-id="${esc(o.id)}">收到錢了，開始洗（${o.payment.reportedLast5 ? `客人回報後五碼 ${esc(o.payment.reportedLast5)}` : o.payment.reportedVia === "line-chat" ? "客人已在 LINE 傳訂單編號，請對郵局入帳明細" : "後五碼未回報"}）</button>`);
  }
  if (o.state === "待洗") b.push(`<button class="primary" data-act="ready" data-id="${esc(o.id)}">照片洗好了</button>`);
  if (o.state === "洗好待取") b.push(`<button class="primary" data-act="picked-up" data-id="${esc(o.id)}">客人已取件</button>`);
  if (can.includes("record-balance") && ["待洗", "洗好待取", "已取件"].includes(o.state) && dueOf(o) > 0) b.push(`<button class="secondary" data-act="record-balance" data-id="${esc(o.id)}">收到尾款（還差 ${dueOf(o)} 元）</button>`);
  if (can.includes("reject-payment") && o.state === "待確認入帳") b.push(`<button class="secondary" data-act="reject-payment" data-id="${esc(o.id)}">查不到入帳，退回待付款</button>`);
  if (can.includes("cancel") && !CLOSED.includes(o.state)) b.push(`<button class="secondary" data-act="cancel" data-id="${esc(o.id)}">取消訂單</button>`);
  if (isTest(o)) b.push(`<button class="secondary" data-act="delete-test" data-id="${esc(o.id)}">清除測試單（連同照片資料夾）</button>`);
  return b.join(" ");
}

const VERIFY_TEXT = { PAID_VERIFIED: "系統已比對：金額與後五碼（或備註編號）相符。請看過郵局明細再按確認", MANUAL_REVIEW: "系統無法自動比對，請人工對郵局明細" };
// 新版收的單（有 sizeFolders）檔名會寫「洗N份」；之前收的單檔名沒寫，同尺寸份數又不同時一定要問客人，不能猜。
function copiesWarning(o) {
  if (!o.items.some((l) => l.copies > 1)) return "";
  if (o.sizeFolders) return "有照片要洗多份，份數寫在檔名（洗N份）";
  const mixed = o.items.some((l) => o.items.some((x) => x.size === l.size && x.copies !== l.copies));
  return mixed ? "同尺寸有不同份數，檔名看不出哪張洗幾份，請先問客人" : "同尺寸每張洗的份數都一樣，請照上面的份數洗";
}
// 需要媽媽留意的地方，沒有就不顯示
function warningsFor(o) {
  const w = [];
  const expected = o.items.reduce((s, l) => s + l.count, 0);
  if (o.submittedAt && o.uploadedCount < expected) w.push(`照片少 ${expected - o.uploadedCount} 張，請先跟客人確認`);
  const copies = copiesWarning(o);
  if (copies) w.push(copies);
  if (o.state === "洗好待取") w.push("系統不會自動通知客人，請記得打電話或用 LINE 通知取件");
  const v = o.state === "待確認入帳" && o.payment.verification;
  if (v && VERIFY_TEXT[v.verdict]) w.push(VERIFY_TEXT[v.verdict]);
  if (["待洗", "洗好待取"].includes(o.state) && o.payment.reportedLast5 && !o.payment.confirmedAmount && dueOf(o) > 0) w.push(`客人說已經轉帳，後五碼 ${o.payment.reportedLast5}。請對郵局明細，有收到再按「收到尾款」`);
  return w.map((t) => `<div><strong>${esc(t)}</strong></div>`).join("");
}

async function load() {
  if (!token()) return needLogin();
  let orders, can;
  try {
    const res = await call("/orders");
    const data = await res.json().catch(() => ({}));
    // 讀取失敗不能當成「沒有訂單」，會讓人以為今天沒單。
    if (!res.ok || !Array.isArray(data.orders)) throw new Error(data.error || `HTTP ${res.status}`);
    orders = data.orders; can = data.actions || [];
  } catch (e) {
    showError($("login").hidden ? `讀不到最新訂單（${e.message}）。下面若有訂單，可能是舊的，請稍後按「重新整理」` : e.message);
    return;
  }
  showError("");
  $("login").hidden = true;
  $("orders").innerHTML = orders.length ? orders.map((o) => `
    <div class="order">
      <div><span class="state">${esc(o.state)}</span> <strong>${esc(o.id)}</strong>${isTest(o) ? "（測試單）" : ""}</div>
      <div>${new Date(o.createdAt).toLocaleString("zh-TW")}・${esc(o.nickname)}・電話 ${esc(o.phone || "未留")}</div>
      <div>${o.items.map((l) => `${esc(l.label || l.size)}×${l.count}張${l.copies > 1 ? "×" + l.copies + "份" : ""}`).join("、")}，共 ${o.totalPrints} 張，${o.kind === "id-photo" ? "證件照價格待店家確認" : "NT$ " + (o.total ?? "轉真人報價")}</div>
      <div>已上傳 ${o.uploadedCount} 張</div>
      ${warningsFor(o)}
      ${o.note ? `<div>備註：${esc(o.note)}</div>` : ""}
      <div class="muted">資料夾：${esc(o.folder || "")}</div>
      ${buttonsFor(o, can)}
    </div>`).join("") : "<p>目前沒有訂單</p>";
  document.querySelectorAll("[data-act]").forEach((btn) => {
    btn.onclick = () => {
      const o = orders.find((x) => x.id === btn.dataset.id);
      if (btn.dataset.act === "confirm-payment") {
        const amount = prompt(`請看銀行入帳明細確認金額（${o.deposit && o.deposit.required ? `訂金需至少 ${o.deposit.depositAmount}，` : ""}全付 ${o.total}），輸入實際入帳金額：`);
        if (amount === null) return;
        // 多打一個 0 記下去就改不回來，所以超過應收金額要再問一次
        if (Number(amount) > dueOf(o) && !confirm(`您輸入 ${Number(amount)} 元，比應收的 ${dueOf(o)} 元還多。確定郵局入帳真的是這個金額？`)) return;
        act(o.id, "confirm-payment", { amount: Number(amount) });
      } else if (btn.dataset.act === "record-balance") {
        const amount = prompt(`還差 ${dueOf(o)} 元，輸入這次實際收到的金額：`, dueOf(o));
        if (amount !== null) act(o.id, "record-balance", { amount: Number(amount) });
      } else if (btn.dataset.act === "reject-payment") {
        if (confirm(`郵局明細查不到 ${o.id} 的入帳？訂單會退回「待付款」，請再聯絡客人。`)) act(o.id, "reject-payment");
      } else if (btn.dataset.act === "cancel") {
        const paid = o.payment.confirmedAmount || 0;
        if (confirm(`確定取消訂單 ${o.id}？取消後不能復原，照片會留著。${paid ? `\n這筆已收 ${paid} 元，退款請自行處理。` : ""}`)) act(o.id, "cancel");
      } else if (btn.dataset.act === "delete-test") {
        if (confirm(`確定清除測試單 ${o.id}？照片資料夾也會一起刪掉。`)) act(o.id, "delete-test");
      } else {
        act(o.id, btn.dataset.act);
      }
    };
  });
}

async function download(path, name) {
  try {
    const res = await call(path);
    if (!res.ok) return alert("匯出失敗");
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { alert(e.message); }
}

$("saveToken").onclick = () => { localStorage.setItem(TOKEN_KEY, $("token").value.trim()); $("token").value = ""; load(); };
$("logout").onclick = () => { localStorage.removeItem(TOKEN_KEY); showError(""); needLogin(); };
$("refresh").onclick = load;
$("exportOrders").onclick = () => download("/orders/export.csv", "photo-orders.csv");
$("exportLedger").onclick = () => download("/orders/ledger.csv", "photo-ledger.csv");
load();
