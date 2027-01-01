"use strict";
// 媽媽頁（靜態）：呼叫 Supabase Edge photo-api，密語放 x-admin-token（只存在本機 localStorage）。
// 要確認、要填金額、要報錯都寫在頁面上：有些 App 裡的瀏覽器不顯示跳出來的視窗，按鈕會像沒反應。
const API = String(window.PHOTO_API_BASE || "").replace(/\/+$/, "");
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const TOKEN_KEY = "sanshang-admin-token";
const token = () => localStorage.getItem(TOKEN_KEY) || "";
const isTest = (o) => Boolean(o.test || /測試|test/i.test(String(o.nickname || "")) || /測試/.test(String(o.note || "")));

let orders = null, can = [];
let ask = null; // 正在確認的那一筆：{ id, action, value 打到一半的金額, sure 要再確認一次的金額, problem, mark }
let busy = ""; // 送出中的訂單編號
let readAt = 0; // 上次讀訂單的時間
let reads = 0, visit = 0; // 第幾次讀取、第幾次登入；晚到的舊回應靠它們認出來丟掉
let calm = 0; // 按鈕剛換過的半秒內不收，手指連點兩下才不會按到新換上來的「確定」
const failed = new Map(); // 訂單編號 → 這一筆上次沒成功的說明

// ---- 登入與連線 ----
function screen(loggedIn) { $("login").hidden = loggedIn; $("desk").hidden = $("nav").hidden = !loggedIn; }
function showError(msg) { $("errorMsg").textContent = msg; $("errorMsg").hidden = !msg; }
function notice(html) {
  $("notice").innerHTML = html && `<span>${html}</span><button type="button" class="text" data-close>知道了</button>`;
  $("notice").hidden = !html;
}
function needLogin(msg = "") {
  reads += 1; visit += 1; busy = "";
  orders = ask = null; failed.clear(); showError(""); notice(""); draw(); screen(false);
  $("loginMsg").textContent = msg;
}
async function call(path, opts = {}) {
  const sent = token(), signal = window.AbortSignal && AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined;
  const res = await fetch(`${API}${path}`, { ...opts, signal, headers: { ...(opts.headers || {}), "x-admin-token": sent } });
  // 用舊密語送的晚回來，不能把已經重新登入的人又趕出去
  if (res.status === 401) { if (sent === token()) needLogin("密語不對，請再打一次"); throw new Error("密語不對或未登入"); }
  return res;
}

// ---- 一筆訂單 ----
// 少了欄位的單也要畫得出來，不能因為一筆就整頁空白
const tidy = (o) => ({ ...o, items: o.items || [], payment: o.payment || {} });
// 還沒付的金額；價格待店家確認的不算
const dueOf = (o) => (o.total == null ? 0 : o.total - (o.payment.confirmedAmount || 0));
const whoOf = (o) => esc(o.nickname || o.id);
// 狀態或已收金額變了，之前問到一半的就不能再用
const markOf = (o) => `${o.state}|${o.payment.confirmedAmount || 0}`;
function telOf(phone) {
  const digits = String(phone || "").replace(/[^\d+]/g, "");
  return digits ? `<a href="tel:${digits}">${esc(phone)}</a>` : "電話未留";
}
function timeOf(iso) {
  const d = new Date(iso), year = d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  return d.toLocaleString("zh-TW", { ...year, month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

const CLOSED = ["已取件", "已取消", "逾期"];
const PILES = [
  { id: "pile-pay", title: "要對入帳", has: ["待確認入帳"] },
  { id: "pile-print", title: "要洗", has: ["待洗"] },
  { id: "pile-pickup", title: "等客人來拿", has: ["洗好待取"] },
  { id: "pile-wait", title: "客人還沒付款或還沒傳完", short: "客人還沒好", has: ["待付款", "待上傳"], newest: true },
  { id: "pile-other", title: "其他", newest: true }, // 不認得的狀態也要看得到
  { id: "pile-done", title: "已結束", has: CLOSED, newest: true },
];

const button = (o, act, text, look) => `<button type="button" class="${look}" data-act="${act}" data-id="${esc(o.id)}"${busy ? " disabled" : ""}>${text}</button>`;
function buttonsFor(o) {
  const b = [];
  if (o.state === "待確認入帳") b.push(button(o, "confirm-payment", "收到錢了，開始洗", "main"));
  if (o.state === "待洗") b.push(button(o, "ready", "照片洗好了", "main"));
  if (o.state === "洗好待取") b.push(button(o, "picked-up", "客人已取件", "main"));
  if (can.includes("record-balance") && ["待洗", "洗好待取", "已取件"].includes(o.state) && dueOf(o) > 0) b.push(button(o, "record-balance", `收到尾款（還差 ${dueOf(o)} 元）`, "line"));
  if (can.includes("reject-payment") && o.state === "待確認入帳") b.push(button(o, "reject-payment", "查不到入帳，退回待付款", "line"));
  if (can.includes("cancel") && !CLOSED.includes(o.state)) b.push(button(o, "cancel", "取消訂單", "text"));
  if (isTest(o)) b.push(button(o, "delete-test", "清除測試單（連同照片資料夾）", "text"));
  return b.join("");
}

// 對郵局明細要用的線索，寫在按鈕上面
function paidBy(o) {
  if (o.state !== "待確認入帳") return "";
  if (o.payment.reportedLast5) return `客人回報後五碼 <b>${esc(o.payment.reportedLast5)}</b>`;
  return o.payment.reportedVia === "line-chat" ? "客人已在 LINE 傳訂單編號，請對郵局入帳明細" : "後五碼未回報";
}
const VERIFY_TEXT = { PAID_VERIFIED: "系統已比對：金額與後五碼（或備註編號）相符。請看過郵局明細再按確認", MANUAL_REVIEW: "系統無法自動比對，請人工對郵局明細" };
// 新版收的單（有 sizeFolders）檔名會寫「洗N份」；之前收的單檔名沒寫，同尺寸份數又不同時一定要問客人，不能猜。
function copiesWarning(o) {
  if (!o.items.some((l) => l.copies > 1)) return "";
  if (o.sizeFolders) return "有照片要洗多份，份數寫在檔名（洗N份）";
  const mixed = o.items.some((l) => o.items.some((x) => x.size === l.size && x.copies !== l.copies));
  return mixed ? "同尺寸有不同份數，檔名看不出哪張洗幾份，請先問客人" : "同尺寸每張洗的份數都一樣，請照上面的份數洗";
}
const filesOf = (o) => o.items.reduce((s, l) => s + l.count, 0);
// 需要媽媽留意的地方，沒有就不顯示
function warningsFor(o) {
  const w = [];
  if (o.submittedAt && o.uploadedCount < filesOf(o)) w.push(`照片少 ${filesOf(o) - o.uploadedCount} 張，請先跟客人確認`);
  const copies = copiesWarning(o);
  if (copies) w.push(copies);
  if (o.state === "洗好待取") w.push("系統不會自動通知客人，請記得打電話或用 LINE 通知取件");
  const v = o.state === "待確認入帳" && o.payment.verification;
  if (v && VERIFY_TEXT[v.verdict]) w.push(VERIFY_TEXT[v.verdict]);
  if (["待洗", "洗好待取"].includes(o.state) && o.payment.reportedLast5 && !o.payment.confirmedAmount && dueOf(o) > 0) w.push(`客人說已經轉帳，後五碼 ${o.payment.reportedLast5}。請對郵局明細，有收到再按「收到尾款」`);
  return w.map((t) => `<p class="warn">${esc(t)}</p>`).join("");
}

// ---- 頁面上的確認區 ----
const MONEY = ["confirm-payment", "record-balance"];
// 取件付現最常見：還沒收齊的，按「客人已取件」時順便問錢，一次按完
const askPaid = (o) => dueOf(o) > 0 && can.includes("record-balance");
const paidText = (o) => (o.payment.confirmedAmount ? `\n這筆已收 ${o.payment.confirmedAmount} 元，退款請自行處理。` : "");
const SURE = {
  "reject-payment": { text: (o) => `郵局明細查不到 ${o.id} 的入帳？訂單會退回「待付款」，請再聯絡客人。`, yes: "確定退回" },
  cancel: { text: (o) => `確定取消訂單 ${o.id}？取消後不能復原，照片會留著。${paidText(o)}`, yes: "確定取消訂單" },
  "delete-test": { text: (o) => `確定清除測試單 ${o.id}？照片資料夾也會一起刪掉。`, yes: "確定清除" },
};
function askFor(o) {
  const no = button(o, "close", "先不要", "line");
  if (ask.action === "picked-up") return `<p>這筆還差 ${dueOf(o)} 元，客人這次付了嗎？</p>${ask.problem ? `<p class="msg" role="alert">${esc(ask.problem)}</p>` : ""}${button(o, "paid", `收到 ${dueOf(o)} 元，已取件`, "main")}${button(o, "unpaid", "還沒付，先記已取件", "line")}${button(o, "close", "先不要", "text")}`;
  if (!MONEY.includes(ask.action)) return `<p>${esc(SURE[ask.action].text(o))}</p>${button(o, "go", SURE[ask.action].yes, "main")}${no}`;
  if (ask.sure != null) {
    const why = o.total == null ? `這筆還沒有報價，系統不知道應收多少。真的收到 ${ask.sure} 元嗎？` : `您填 ${ask.sure} 元，比應收的 ${dueOf(o)} 元還多。郵局入帳真的是這個金額嗎？`;
    return `<p class="warn">${why}</p>${button(o, "go", `對，就是 ${ask.sure} 元`, "main")}${button(o, "edit", "改金額", "line")}`;
  }
  const first = ask.action === "confirm-payment";
  const hint = !first || o.total == null ? "" : `<small>${o.deposit && o.deposit.required ? `訂金至少 ${o.deposit.depositAmount} 元，` : ""}全付 ${o.total} 元</small>`;
  return `<label for="amount">${first ? "看郵局入帳明細，實際收到多少？" : `還差 ${dueOf(o)} 元，這次實際收到多少？`}${hint}</label>
    <input class="amount" id="amount" inputmode="numeric" autocomplete="off" value="${esc(ask.value)}"${busy ? " disabled" : ""}>
    ${ask.problem ? `<p class="msg" role="alert">${esc(ask.problem)}</p>` : ""}${button(o, "go", first ? "記下去，開始洗" : "記下去", "main")}${no}`;
}

// 直接打開 Google 雲端硬碟的那個資料夾（要用店裡的帳號登入才看得到）
function folderOf(o) {
  const link = /^[\w-]{10,}$/.test(String(o.folderId || "")) ? `<a href="https://drive.google.com/drive/folders/${o.folderId}" target="_blank" rel="noopener">打開照片資料夾</a>` : "";
  return link || o.folder ? `<p class="folder">${link}${o.folder ? `<span>${esc(o.folder)}</span>` : ""}</p>` : "";
}

function card(o) {
  const items = o.items.map((l) => `${esc(l.label || l.size)} × ${esc(l.count)} 張${l.copies > 1 ? ` × ${esc(l.copies)} 份` : ""}`).join("、");
  const price = o.kind === "id-photo" ? "證件照價格待店家確認" : o.total == null ? "轉真人報價" : `NT$ ${o.total}`;
  const clue = paidBy(o), open = ask && ask.id === o.id;
  return `<article class="order" data-order="${esc(o.id)}">
    <div class="head"><strong class="who">${whoOf(o)}</strong>${isTest(o) ? '<i class="test">測試單</i>' : ""}<span class="state">${esc(o.state)}</span></div>
    <p class="what">${items}<b>${esc(price)}</b></p>
    <p class="meta">${telOf(o.phone)}<span>${esc(o.id)}</span><span>${esc(timeOf(o.createdAt))}</span><span>要洗 ${esc(o.totalPrints)} 張，照片傳了 ${esc(o.uploadedCount)}／${esc(filesOf(o))}</span></p>
    ${clue ? `<p class="clue">${clue}</p>` : ""}${warningsFor(o)}
    ${o.note ? `<p class="note">備註：${esc(o.note)}</p>` : ""}
    ${folderOf(o)}
    <div class="${open ? "ask" : "acts"}">${open ? askFor(o) : buttonsFor(o)}</div>
    ${busy === o.id ? '<p class="soft">處理中…</p>' : failed.has(o.id) ? `<p class="msg" role="alert">${esc(failed.get(o.id).text)}</p>` : ""}
  </article>`;
}

function draw({ focus = false } = {}) {
  const typing = document.activeElement && document.activeElement.id === "amount" ? document.activeElement.selectionStart : null;
  const doneOpen = Boolean($("pile-done") && $("pile-done").open); // 打開看的不要因為重新整理又收起來
  const groups = PILES.map((p) => ({ ...p, list: [] }));
  for (const o of orders || []) (groups.find((p) => p.has && p.has.includes(o.state)) || groups.find((p) => !p.has)).list.push(o);
  for (const p of groups) p.list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) * (p.newest ? -1 : 1));
  const shown = groups.filter((p) => p.list.length);
  $("jump").innerHTML = shown.filter((p) => p.id !== "pile-done").map((p) => `<a href="#${p.id}">${p.short || p.title} <b>${p.list.length}</b></a>`).join("");
  $("orders").innerHTML = !orders ? "" : !orders.length ? '<p class="empty">目前沒有訂單</p>' : shown.map((p) => {
    const title = `${p.title} <b>${p.list.length}</b>`, cards = p.list.map(card).join("");
    if (p.id !== "pile-done") return `<section class="pile" id="${p.id}"><h2>${title}</h2>${cards}</section>`;
    const unpaid = p.list.filter((o) => o.state === "已取件" && dueOf(o) > 0).length;
    return `<details class="pile" id="${p.id}"${doneOpen ? " open" : ""}><summary>${title}${unpaid ? `<span>其中 ${unpaid} 筆還沒記到收款</span>` : ""}</summary>${cards}</details>`;
  }).join("");
  if ((focus || typing != null) && $("amount")) {
    $("amount").focus();
    const at = typing ?? ask.value.length;
    $("amount").setSelectionRange(at, at);
  }
}

// ---- 讀取與送出 ----
async function load() {
  if (!token()) return needLogin();
  const turn = ++reads;
  readAt = Date.now();
  $("refresh").disabled = true; $("refresh").textContent = "讀取中…";
  let data, problem = "";
  try {
    const res = await call("/orders");
    data = await res.json().catch(() => ({}));
    // 讀取失敗不能當成「沒有訂單」，會讓人以為今天沒單。
    if (!res.ok || !Array.isArray(data.orders)) throw new Error(data.error || `HTTP ${res.status}`);
  } catch (e) { problem = e.message || "連不上"; }
  if (turn !== reads) return; // 後面又讀了一次，或已經登出
  $("refresh").disabled = false; $("refresh").textContent = "重新整理";
  screen(true);
  if (problem) { showError(`讀不到最新訂單（${problem}）。下面若有訂單，可能是舊的，請稍後按「重新整理」`); draw(); return; }
  showError("");
  orders = data.orders.map(tidy); can = data.actions || [];
  const now = (id) => orders.find((o) => o.id === id);
  // 帳上變了，上次那筆就是有記到，識別碼要丟掉，不然下一筆同金額的會被當成重送；沒變就是還沒記到。
  for (const [k, p] of pending) {
    const o = now(p.id);
    if (!o || markOf(o) !== p.mark) pending.delete(k); else p.unsure = false;
  }
  // 沒收到回應、其實有記到：不能還叫人再按一次
  for (const [id, f] of failed) {
    const o = now(id);
    if (o && markOf(o) !== f.mark) failed.set(id, { mark: markOf(o), text: `這筆剛剛有變動：現在是「${o.state}」，已收 ${o.payment.confirmedAmount || 0} 元。請先看對不對，再決定要不要按。` });
  }
  if (ask) {
    const o = now(ask.id);
    if (!o) ask = null;
    else if (markOf(o) !== ask.mark) {
      if (!failed.has(o.id)) failed.set(o.id, { mark: markOf(o), text: `這筆剛剛有變動：現在是「${o.state}」，請再看一次。` });
      ask = null;
    }
  }
  draw();
}

function doneText(o, action, amount, now) {
  const due = dueOf(now), left = now.total == null ? "" : due > 0 ? `還差 ${due} 元。` : "都收齊了。";
  if (action === "ready") return `${whoOf(now)} 改成「洗好待取」了。系統不會自動通知客人，請打電話 ${now.phone ? telOf(now.phone) : "（未留）"} 或用 LINE 告訴客人來拿。`;
  if (action === "confirm-payment") return `${whoOf(now)} 記下收到 ${amount} 元，現在是「${esc(now.state)}」。${left}`;
  if (action === "record-balance") return `${whoOf(now)} 記下收到 ${amount} 元。${left}`;
  if (action === "picked-up") return `${whoOf(now)} 已取件。${due > 0 ? `還差 ${due} 元沒記到收款。` : ""}`;
  if (action === "reject-payment") return `${whoOf(now)} 退回「待付款」了，請再聯絡客人。`;
  if (action === "cancel") return `${whoOf(now)} 的訂單取消了。${now.payment.confirmedAmount ? `已收 ${now.payment.confirmedAmount} 元，退款請自行處理。` : ""}`;
  return `測試單 ${esc(o.id)} 清掉了。`;
}

// 收款動作帶識別碼：沒收到回應時保留，下次輸入同樣金額會用同一個，伺服器就不會記兩次。
// unsure：還不知道上次那筆有沒有記到，這時候不能換金額再送，不然兩筆都會記下去。
const pending = new Map(); // 訂單編號|動作 → { id, amount, requestId, mark, unsure }
async function act(o, action, extra = {}) {
  if (busy) return;
  const mine = visit, key = `${o.id}|${action}`, money = "amount" in extra;
  busy = o.id; failed.delete(o.id); notice(""); draw();
  if (money) {
    if (!pending.has(key) || pending.get(key).amount !== extra.amount) {
      const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
      pending.set(key, { id: o.id, amount: extra.amount, requestId, mark: markOf(o) });
    }
    pending.get(key).unsure = true;
    extra = { ...extra, requestId: pending.get(key).requestId };
  }
  let problem = "", data;
  try {
    const res = await call("/orders/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: o.id, action, ...extra }) });
    data = await res.json();
    if (res.status < 500) pending.delete(key);
    if (!res.ok) problem = data.error || "沒有成功，請再按一次";
  } catch { problem = `網路不穩，沒收到回應。請再按一次${money ? "，同一筆錢不會重複記" : ""}`; }
  if (mine !== visit) return; // 已經登出，或密語失效回到登入畫面
  if (problem) {
    failed.set(o.id, { text: problem, mark: markOf(o) });
    await load(); // 先看清楚帳上有沒有變，才放開按鈕
    if (mine !== visit) return;
    busy = "";
    draw();
    return;
  }
  ask = null; busy = ""; calm = Date.now() + 500;
  notice(doneText(o, action, extra.amount, data.order ? tidy(data.order) : o));
  // 先換成伺服器剛回的樣子，不等重新讀取，免得舊按鈕又被按一次
  orders = action === "delete-test" ? orders.filter((x) => x.id !== o.id) : orders.map((x) => (x.id === o.id && data.order ? tidy(data.order) : x));
  draw();
  load();
  return true;
}
// 先記錢再記取件；記錢那一步沒成功就停住，不會變成「已取件、沒收錢」
async function paidPickup(o) {
  const amount = dueOf(o);
  ask.problem = unsureOf(o, "record-balance", amount);
  if (ask.problem) return draw();
  if (!await act(o, "record-balance", { amount })) return;
  const now = orders.find((x) => x.id === o.id);
  if (now && now.state === "洗好待取" && await act(now, "picked-up")) notice(`${whoOf(now)} 記下收到 ${amount} 元，已取件。`);
}

// 全形數字、逗號、空白、「元」都接受；其他一律擋下，不猜
function amountOf(text) {
  const t = String(text).normalize("NFKC").replace(/NT\$|[$,\s元]/gi, "");
  return /^\d{1,7}$/.test(t) && Number(t) > 0 ? Number(t) : null;
}
// 上一次按的那筆錢還不知道有沒有記到，就不能換一個金額再記，不然兩筆都會記下去
function unsureOf(o, action, amount) {
  const last = pending.get(`${o.id}|${action}`);
  return last && last.unsure && last.amount !== amount ? `上次的 ${last.amount} 元還不知道有沒有記到。請先按上面的「重新整理」，看清楚已經收多少再填` : "";
}
function go(o) {
  if (!MONEY.includes(ask.action)) return act(o, ask.action);
  const amount = ask.sure ?? amountOf(ask.value), due = dueOf(o);
  ask.problem = unsureOf(o, ask.action, amount) || (amount == null ? "請填收到的金額，例如 120" : ask.action === "record-balance" && amount > due ? `還沒付的是 ${due} 元，請填 1 到 ${due}` : "");
  if (ask.problem) return draw({ focus: true });
  // 多打一個 0 記下去就改不回來，所以超過應收金額要再問一次
  if (ask.sure == null && amount > due) { ask.sure = amount; calm = Date.now() + 500; return draw(); }
  return act(o, ask.action, { amount });
}
function press(id, what) {
  const o = (orders || []).find((x) => x.id === id);
  if (!o || busy || Date.now() < calm) return undefined;
  if (what === "close") { ask = null; return draw(); }
  if (what === "edit") { ask.sure = null; return draw({ focus: true }); }
  if (what === "paid" || what === "unpaid") {
    if (!ask || ask.id !== id || ask.action !== "picked-up") return undefined;
    return what === "paid" ? paidPickup(o) : act(o, "picked-up");
  }
  if (what === "go") return ask && ask.id === id ? go(o) : undefined;
  if (!MONEY.includes(what) && !SURE[what] && !(what === "picked-up" && askPaid(o))) { ask = null; return act(o, what); }
  failed.delete(id); calm = Date.now() + 500;
  ask = { id, action: what, value: what === "record-balance" ? String(dueOf(o)) : "", sure: null, problem: "", mark: markOf(o) };
  return draw({ focus: true });
}

$("orders").onclick = (e) => { const b = e.target.closest("[data-act]"); if (b) return press(b.dataset.id, b.dataset.act); };
$("orders").oninput = (e) => { if (e.target.id === "amount" && ask) ask.value = e.target.value; };
$("orders").onkeydown = (e) => { if (e.target.id === "amount" && e.key === "Enter" && !e.isComposing && ask) { e.preventDefault(); return press(ask.id, "go"); } };
$("notice").onclick = (e) => { if (e.target.closest("[data-close]")) notice(""); };

async function download(path, name) {
  try {
    const res = await call(path);
    if (!res.ok) return showError("匯出失敗，請稍後再按一次");
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch { showError("匯出失敗，請看一下網路，再按一次"); }
}

$("login").onsubmit = (e) => {
  e.preventDefault();
  const typed = $("token").value.trim();
  if (!typed) return undefined; // 登入中又按一次，欄位已經清空，不能拿空的蓋掉剛打對的
  localStorage.setItem(TOKEN_KEY, typed); $("token").value = ""; $("loginMsg").textContent = "登入中…";
  return load();
};
$("logout").onclick = () => { localStorage.removeItem(TOKEN_KEY); needLogin(); };
$("refresh").onclick = () => { failed.clear(); return load(); };
// 手機切回這一頁時自動更新，免得看著早上的舊單；正在填金額或送出時不動它
document.addEventListener("visibilitychange", () => { if (!document.hidden && orders && !busy && !ask && Date.now() - readAt > 30000) return load(); });
$("exportOrders").onclick = () => download("/orders/export.csv", "photo-orders.csv");
$("exportLedger").onclick = () => download("/orders/ledger.csv", "photo-ledger.csv");
if (token()) { screen(true); $("orders").innerHTML = '<p class="empty">讀取訂單中…</p>'; }
load();
