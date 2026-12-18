"use strict";
// 媽媽頁（靜態）：呼叫 Supabase Edge photo-api，密語放 x-admin-token（只存在本機 localStorage）。
const API = String(window.PHOTO_API_BASE || "").replace(/\/+$/, "");
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const TOKEN_KEY = "sanshang-admin-token";
const token = () => localStorage.getItem(TOKEN_KEY) || "";
const isTest = (o) => Boolean(o.test || /測試|test/i.test(String(o.nickname || "")) || /測試/.test(String(o.note || "")));

function needLogin() { $("login").hidden = false; $("orders").innerHTML = ""; }
async function call(path, opts = {}) {
  const res = await fetch(`${API}${path}`, { ...opts, headers: { ...(opts.headers || {}), "x-admin-token": token() } });
  if (res.status === 401) { needLogin(); throw new Error("密語不對或未登入"); }
  return res;
}

async function act(id, action, extra = {}) {
  try {
    const res = await call("/orders/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action, ...extra }) });
    const data = await res.json();
    if (!res.ok) alert(data.error || "操作失敗");
  } catch (e) { alert(e.message); }
  load();
}

function buttonsFor(o) {
  const b = [];
  if (o.state === "待確認入帳") {
    b.push(`<button class="primary" data-act="confirm-payment" data-id="${esc(o.id)}">收到錢了，開始洗（${o.payment.reportedLast5 ? `客人回報後五碼 ${esc(o.payment.reportedLast5)}` : o.payment.reportedVia === "line-chat" ? "客人已在 LINE 傳訂單編號，請對郵局入帳明細" : "後五碼未回報"}）</button>`);
  }
  if (o.state === "待洗") b.push(`<button class="primary" data-act="ready" data-id="${esc(o.id)}">洗好了，通知客人取件</button>`);
  if (o.state === "洗好待取") b.push(`<button class="primary" data-act="picked-up" data-id="${esc(o.id)}">客人已取件</button>`);
  if (isTest(o)) b.push(`<button class="secondary" data-act="delete-test" data-id="${esc(o.id)}">清除測試單（連同照片資料夾）</button>`);
  return b.join(" ");
}

async function load() {
  if (!token()) return needLogin();
  let orders;
  try { orders = (await (await call("/orders")).json()).orders || []; } catch (e) { return; }
  $("login").hidden = true;
  $("orders").innerHTML = orders.length ? orders.map((o) => `
    <div class="order">
      <div><span class="state">${esc(o.state)}</span> <strong>${esc(o.id)}</strong>${isTest(o) ? "（測試單）" : ""}</div>
      <div>${new Date(o.createdAt).toLocaleString("zh-TW")}・${esc(o.nickname)}・電話 ${esc(o.phone || "未留")}</div>
      <div>${o.items.map((l) => `${esc(l.label || l.size)}×${l.count}張${l.copies > 1 ? "×" + l.copies + "份" : ""}`).join("、")}，共 ${o.totalPrints} 張，${o.kind === "id-photo" ? "證件照價格待店家確認" : "NT$ " + (o.total ?? "轉真人報價")}</div>
      <div>已上傳 ${o.uploadedCount} 張</div>
      ${o.note ? `<div>備註：${esc(o.note)}</div>` : ""}
      <div class="muted">資料夾：${esc(o.folder || "")}</div>
      ${buttonsFor(o)}
    </div>`).join("") : "<p>目前沒有訂單</p>";
  document.querySelectorAll("[data-act]").forEach((btn) => {
    btn.onclick = () => {
      const o = orders.find((x) => x.id === btn.dataset.id);
      if (btn.dataset.act === "confirm-payment") {
        const amount = prompt(`請看銀行入帳明細確認金額（${o.deposit && o.deposit.required ? `訂金需至少 ${o.deposit.depositAmount}，` : ""}全付 ${o.total}），輸入實際入帳金額：`);
        if (amount === null) return;
        act(o.id, "confirm-payment", { amount: Number(amount) });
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
$("logout").onclick = () => { localStorage.removeItem(TOKEN_KEY); needLogin(); };
$("refresh").onclick = load;
$("exportOrders").onclick = () => download("/orders/export.csv", "photo-orders.csv");
$("exportLedger").onclick = () => download("/orders/ledger.csv", "photo-ledger.csv");
load();
