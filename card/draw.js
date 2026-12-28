"use strict";
// 把照片、QR code、日期、電話填到卡片底圖上，做成 4×6 直式（1200×1800、300 dpi）的 JPG。
// 底圖 bg.png 由 id-card/source/build.js 產生，位置共用下面這份 LAYOUT。
(function (root) {
  // photo 是照片的位置，比例和 2 吋證件照一樣（35:45）；qr 每格 10 點，四周的白底畫在底圖上
  const LAYOUT = {
    w: 1200, h: 1800,
    photo: { x: 92, y: 104, w: 560, h: 720 }, qr: { x: 688, y: 1048, size: 410 },
    // 五行資料印在深藍底上，所以用淺色字；下載期限後面還有「保存半年」，寬度留短一點
    text: { size: 44, color: "#fffdf8" },
    fields: [["date", "日期"], ["phone", "聯絡電話"], ["name", "姓名"], ["orderNo", "訂單編號"], ["until", "下載期限"]].map(([key, label], i) => ({ key, label, x: 92, y: 1228 + i * 62, w: key === "until" ? 398 : 540, at: 154 })),
  };
  const INK = "#2e1f16", font = (size, weight = 700) => `${weight} ${size}px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif`;
  const dotted = (date) => String(date || "").replace(/-/g, ".");

  // 下載期限：保存半年。沒有那一天就用當月最後一天（8/31 → 2/28）
  const KEEP_MONTHS = 6;
  function until(date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || ""); if (!m) return "";
    const y = +m[1], n = +m[2] - 1 + KEEP_MONTHS, last = new Date(Date.UTC(y, n + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, n, Math.min(+m[3], last))).toISOString().slice(0, 10);
  }

  // 比例和框差不多（2 吋、1 吋）就填滿，最多裁掉 2.5%；差比較多就整張放進去置中，不裁頭髮和肩膀
  function fitPhoto(w, h, box = LAYOUT.photo) {
    const near = Math.abs(w / h / (box.w / box.h) - 1) <= 0.025, s = (near ? Math.max : Math.min)(box.w / w, box.h / h);
    const fw = Math.min(box.w, Math.round(w * s)), fh = Math.min(box.h, Math.round(h * s)), sw = Math.min(w, fw / s), sh = Math.min(h, fh / s);
    return { sx: (w - sw) / 2, sy: (h - sh) / 2, sw, sh, x: box.x + Math.round((box.w - fw) / 2), y: box.y + Math.round((box.h - fh) / 2), w: fw, h: fh };
  }

  // photo：圖片，還沒放就是 null；qr：二維陣列，還沒存到雲端就是 null
  async function drawCard(canvas, { bg, photo, qr, date, phone, name, orderNo }) {
    const { w, h, fields } = LAYOUT, c = canvas.getContext("2d"), values = { date: dotted(date), until: dotted(until(date)), phone, name, orderNo };
    try { await document.fonts.load(font(46), Object.values(values).join("") + "0"); } catch { /* 字型下載不到就用電腦裡的 */ }
    canvas.width = w; canvas.height = h;
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high";
    c.drawImage(bg, 0, 0, w, h);
    if (photo) {
      const p = LAYOUT.photo, a = fitPhoto(photo.naturalWidth || photo.width, photo.naturalHeight || photo.height);
      c.fillStyle = "#fffdf8"; c.fillRect(p.x, p.y, p.w, p.h); // 蓋掉底圖上的人形
      c.drawImage(photo, a.sx, a.sy, a.sw, a.sh, a.x, a.y, a.w, a.h);
      c.strokeStyle = "#d8cfc0"; c.lineWidth = 2; c.strokeRect(a.x + 1, a.y + 1, a.w - 2, a.h - 2); // 白底的照片也看得出邊
    }
    const { x, y, size } = LAYOUT.qr;
    c.textBaseline = "alphabetic";
    if (qr) {
      // 每一格對齊整數像素，印出來邊緣才利
      const n = qr.length, u = Math.floor(size / n), off = Math.round((size - u * n) / 2);
      c.fillStyle = INK;
      qr.forEach((row, j) => row.forEach((on, i) => { if (on) c.fillRect(x + off + i * u, y + off + j * u, u, u); }));
    } else {
      c.fillStyle = "#9b8f82"; c.textAlign = "center"; c.font = font(32, 500);
      c.fillText("按「做卡片」之後", x + size / 2, y + size / 2 - 10); c.fillText("這裡會有 QR code", x + size / 2, y + size / 2 + 38);
    }
    c.textAlign = "left"; c.fillStyle = LAYOUT.text.color;
    for (const f of fields) {
      const text = String(values[f.key] || ""), room = f.w - f.at;
      let s = LAYOUT.text.size; do { c.font = font(s); s -= 1; } while (s > 22 && c.measureText(text).width > room); // 名字長就縮小
      c.fillText(text, f.x + f.at, f.y + 2, room);
    }
    return canvas;
  }

  // 瀏覽器存的 JPG 沒有寫解析度，有些列印軟體會當成 72 dpi。在檔頭補上 300 dpi，尺寸就是 4×6 吋。
  function setDpi(bytes, dpi = 300) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[3] === 0xe0 && String.fromCharCode(...bytes.slice(6, 10)) === "JFIF") { bytes[13] = 1; bytes[14] = dpi >> 8; bytes[15] = dpi & 255; bytes[16] = dpi >> 8; bytes[17] = dpi & 255; }
    return bytes;
  }
  async function cardFile(canvas) {
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 1));
    return new Blob([setDpi(new Uint8Array(await blob.arrayBuffer()))], { type: "image/jpeg" });
  }

  const api = { LAYOUT, until, fitPhoto, drawCard, setDpi, cardFile, dotted };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CARD = api;
})(typeof window !== "undefined" ? window : globalThis);
