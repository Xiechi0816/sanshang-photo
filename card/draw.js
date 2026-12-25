"use strict";
// 把照片、QR code、日期、電話填到卡片底圖上，做成 4×6 直式（1200×1800、300 dpi）的 JPG。
// 底圖 bg.png 由 id-card/source/build.js 產生，位置共用下面這份 LAYOUT。
(function (root) {
  // photo 是照片的位置：2 吋證件照 35×45 公釐，四邊各多 0.5 公釐
  const LAYOUT = {
    w: 1200, h: 1800,
    photo: { x: 116, y: 490, w: 425, h: 543 }, qr: { x: 679, y: 470, size: 396 },
    fields: [
      { key: "date", label: "日期", x: 116, y: 1290, w: 440, at: 96 }, { key: "phone", label: "客人電話", x: 622, y: 1290, w: 487, at: 164 },
      { key: "name", label: "姓名", x: 116, y: 1382, w: 440, at: 96 }, { key: "orderNo", label: "訂單編號", x: 622, y: 1382, w: 487, at: 164 },
    ],
  };
  const INK = "#2e1f16", font = (size, weight = 700) => `${weight} ${size}px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif`;
  const dotted = (date) => String(date || "").replace(/-/g, ".");

  // 比例和框差不多（2 吋、1 吋）就填滿，最多裁掉 2.5%；差比較多就整張放進去置中，不裁頭髮和肩膀
  function fitPhoto(w, h, box = LAYOUT.photo) {
    const near = Math.abs(w / h / (box.w / box.h) - 1) <= 0.025, s = (near ? Math.max : Math.min)(box.w / w, box.h / h);
    const fw = Math.min(box.w, Math.round(w * s)), fh = Math.min(box.h, Math.round(h * s)), sw = Math.min(w, fw / s), sh = Math.min(h, fh / s);
    return { sx: (w - sw) / 2, sy: (h - sh) / 2, sw, sh, x: box.x + Math.round((box.w - fw) / 2), y: box.y + Math.round((box.h - fh) / 2), w: fw, h: fh };
  }

  // photo：圖片，還沒放就是 null；qr：二維陣列，還沒存到雲端就是 null
  async function drawCard(canvas, { bg, photo, qr, date, phone, name, orderNo }) {
    const { w, h, fields } = LAYOUT, c = canvas.getContext("2d"), values = { date: dotted(date), phone, name, orderNo };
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
    c.textAlign = "left"; c.fillStyle = INK;
    for (const f of fields) {
      const text = String(values[f.key] || ""), room = f.w - f.at;
      let s = 46; do { c.font = font(s); s -= 1; } while (s > 22 && c.measureText(text).width > room); // 名字長就縮小
      c.fillText(text, f.x + f.at, f.y + 3, room);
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

  const api = { LAYOUT, fitPhoto, drawCard, setDpi, cardFile, dotted };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CARD = api;
})(typeof window !== "undefined" ? window : globalThis);
