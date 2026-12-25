"use strict";
// QR code 產生器（ISO/IEC 18004：位元組模式、容錯 M、版本 1–10）。在瀏覽器裡算，客人的連結不會送到別的網站。
// makeQr("網址") → 二維陣列，true 是黑點。四周的留白由畫的人自己留（至少 4 格）。
(function (root) {
  const ECC_LEN = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]; // 容錯 M：每一塊的糾錯碼長度
  const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  // 扣掉定位圖樣後，這個版本放得下幾個位元組
  function rawBytes(v) {
    let bits = (16 * v + 128) * v + 64;
    if (v > 1) { const n = Math.floor(v / 7) + 2; bits -= (25 * n - 10) * n - 55; if (v > 6) bits -= 36; }
    return bits >> 3;
  }
  const dataBytes = (v) => rawBytes(v) - ECC_LEN[v] * BLOCKS[v];

  // GF(256) 乘法，Reed–Solomon 用
  function mul(a, b) { let r = 0; for (let i = 7; i >= 0; i--) r = (r << 1) ^ ((r >> 7) * 0x11d) ^ (((b >> i) & 1) * a); return r; }
  function divisor(degree) {
    const g = new Array(degree).fill(0); g[degree - 1] = 1;
    for (let i = 0, x = 1; i < degree; i++, x = mul(x, 2)) for (let j = 0; j < degree; j++) { g[j] = mul(g[j], x); if (j + 1 < degree) g[j] ^= g[j + 1]; }
    return g;
  }
  function remainder(data, g) {
    const r = g.map(() => 0);
    for (const b of data) { const f = b ^ r.shift(); r.push(0); g.forEach((c, i) => { r[i] ^= mul(c, f); }); }
    return r;
  }

  function codewords(bytes, v) {
    const bits = [], put = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
    const cap = dataBytes(v) * 8;
    put(4, 4); put(bytes.length, v < 10 ? 8 : 16); for (const b of bytes) put(b, 8);
    put(0, Math.min(4, cap - bits.length)); put(0, (8 - (bits.length % 8)) % 8);
    for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
    const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
    // 分塊、各自算糾錯碼、交錯排列
    const n = BLOCKS[v], ecc = ECC_LEN[v], raw = rawBytes(v), short = n - (raw % n), len = Math.floor(raw / n), g = divisor(ecc), blocks = [];
    for (let i = 0, k = 0; i < n; i++) { const d = data.slice(k, k + len - ecc + (i < short ? 0 : 1)); k += d.length; blocks.push({ d, e: remainder(d, g) }); }
    const out = [];
    for (let i = 0; i <= len - ecc; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
    for (let i = 0; i < ecc; i++) for (const b of blocks) out.push(b.e[i]);
    return out;
  }

  const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

  function build(words, v, mask) {
    const size = v * 4 + 17, m = Array.from({ length: size }, () => new Array(size).fill(false)), fixed = m.map((r) => r.slice());
    const set = (x, y, on) => { m[y][x] = Boolean(on); fixed[y][x] = true; };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy; if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4); }
    const a = ALIGN[v], last = a.length - 1;
    a.forEach((cx, i) => a.forEach((cy, j) => { if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }));
    // 格式（容錯 M 的代號是 0）和版本資訊
    let r = mask; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537);
    const f = ((mask << 10) | r) ^ 0x5412, bit = (n, i) => (n >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(f, i));
    set(8, 7, bit(f, 6)); set(8, 8, bit(f, 7)); set(7, 8, bit(f, 8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(f, i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(f, i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(f, i));
    set(8, size - 8, true);
    if (v > 6) { let q = v; for (let i = 0; i < 12; i++) q = (q << 1) ^ ((q >> 11) * 0x1f25); const w = (v << 12) | q; for (let i = 0; i < 18; i++) { const x = size - 11 + (i % 3), y = Math.floor(i / 3); set(x, y, bit(w, i)); set(y, x, bit(w, i)); } }
    let k = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let n = 0; n < size; n++) for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - n : n;
        if (fixed[y][x]) continue;
        const on = k < words.length * 8 && (words[k >> 3] >>> (7 - (k & 7))) & 1; k++;
        m[y][x] = Boolean(on) !== (MASKS[mask](x, y) === 0);
      }
    }
    return m;
  }

  // 八種遮罩選最好掃的那一種：連續同色、2×2 同色塊、像定位點的圖樣、黑白不均都扣分
  function penalty(m) {
    const size = m.length, line = (get) => {
      let p = 0;
      for (let y = 0; y < size; y++) {
        let run = 0, prev = null, bits = "";
        for (let x = 0; x < size; x++) { const c = get(x, y); bits += c ? 1 : 0; if (c === prev) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else { run = 1; prev = c; } }
        for (const s of ["10111010000", "00001011101"]) for (let i = bits.indexOf(s); i >= 0; i = bits.indexOf(s, i + 1)) p += 40;
      }
      return p;
    };
    let p = line((x, y) => m[y][x]) + line((x, y) => m[x][y]), dark = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { if (m[y][x]) dark++; if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3; }
    return p + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
  }

  function makeQr(text) {
    const bytes = [...new TextEncoder().encode(String(text))];
    let v = 1; while (v <= 10 && bytes.length + (v < 10 ? 2 : 3) > dataBytes(v)) v++;
    if (v > 10) throw new Error("網址太長，做不出 QR code");
    const words = codewords(bytes, v);
    return MASKS.map((_, i) => build(words, v, i)).map((m) => [penalty(m), m]).sort((a, b) => a[0] - b[0])[0][1];
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { makeQr };
  else root.makeQr = makeQr;
})(typeof window !== "undefined" ? window : globalThis);
