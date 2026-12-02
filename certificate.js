// Tamamlama ve teşekkür belgesi: SVG önizleme + PDF/PNG indirme (tarayıcıda üretilir)
const COLORS = ["#f5d33b", "#7cc96b", "#2f7d4f", "#6fd0e8", "#3b6fd6", "#8c4fc2", "#e0443d", "#f28c28"];
const INK = "#1b2340", MUTE = "#5d6786", BRAND = "#3d4fd6";
export const PREPARERS = ["Ece ŞENTUNA", "Baki Eymen BALCI"];
const FONT = "Georgia, 'Times New Roman', serif";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const fmtDate = (iso) => new Date(iso || Date.now()).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
const ymd = (iso) => { const t = iso ? new Date(iso) : new Date(); return `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, "0")}${String(t.getDate()).padStart(2, "0")}`; };
export const makeData = ({ name, number, grade, section }, iso) => ({ name, number, grade, section, date: fmtDate(iso), no: `PL-${number}-${ymd(iso)}` });
export const fromRecord = (c) => makeData({ name: c.full_name, number: c.number, grade: c.grade, section: c.section }, c.issued_at);

function wheel(cx, cy, r1, r2) {   // Plutchik çarkı: 8 renkli halka
  const p = (r, a) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
  return COLORS.map((col, i) => {
    const a0 = ((i * 45 - 90) * Math.PI) / 180, a1 = (((i + 1) * 45 - 90) * Math.PI) / 180;
    return `<path d="M${p(r2, a0)} A${r2} ${r2} 0 0 1 ${p(r2, a1)} L${p(r1, a1)} A${r1} ${r1} 0 0 0 ${p(r1, a0)} Z" fill="${col}"/>`;
  }).join("");
}

// Görseller (public/ klasöründen): logo.jpg, ataturk.jpg|png, imza.png|jpg. Yoksa o alan boş kalır.
const ASSET_URLS = [["/logo.jpg"], ["/ataturk.jpg", "/ataturk.png"], ["/imza.png", "/imza.jpg"]];
async function dataUri(urls) {
  for (const u of urls) {
    try {
      const r = await fetch(u); const ct = r.headers.get("content-type") || "";
      if (!r.ok || !ct.startsWith("image/")) continue;
      const b = await r.blob();
      return await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });
    } catch { /* dosya yok */ }
  }
  return null;
}
let assetsPromise;
export function loadAssets() {
  return (assetsPromise ??= Promise.all(ASSET_URLS.map(dataUri)).then(([logo, ataturk, imza]) => ({ logo, ataturk, imza })));
}

// Görsel alanı: dosya varsa görsel; yoksa (yalnızca önizleme istenirse) kesikli yer tutucu
function slot(id, x, y, w, h, href, fit, border, label, placeholder) {
  if (href) {
    return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/></clipPath>
<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid ${fit}" clip-path="url(#${id})" href="${href}" xlink:href="${href}"/>` +
      (border ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="none" stroke="${INK}" stroke-width="1.5"/>` : "");
  }
  if (!placeholder) return "";
  const lines = label.split("|").map((s, k) => `<text x="${x + w / 2}" y="${y + h / 2 + k * 16 - ((label.split("|").length - 1) * 8) + 4}" font-size="12" font-family="${FONT}" text-anchor="middle" fill="${MUTE}">${s}</text>`).join("");
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="none" stroke="${MUTE}" stroke-dasharray="5 4"/>${lines}`;
}

export function certificateSVG(d, assets = {}) {
  const raw = String(d.name || "Ad Soyad");
  const fs = Math.max(24, Math.min(54, 1450 / Math.max(raw.length, 1)));
  const section = esc(String(d.section || "-").toLocaleUpperCase("tr-TR"));
  const t = (x, y, size, txt, extra = "") => `<text x="${x}" y="${y}" font-size="${size}" font-family="${FONT}" text-anchor="middle" ${extra.includes("fill=") ? "" : `fill="${INK}"`} ${extra}>${txt}</text>`;
  const cls = d.grade === 0 ? section : `${esc(d.grade ?? "-")}-${section}`;   // grade 0 = Diğer
  const logo = assets.logo
    ? `<clipPath id="lc"><circle cx="120" cy="108" r="52"/></clipPath><image x="68" y="56" width="104" height="104" preserveAspectRatio="xMidYMid slice" clip-path="url(#lc)" href="${assets.logo}" xlink:href="${assets.logo}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1000" height="707" viewBox="0 0 1000 707">
<rect width="1000" height="707" fill="#ffffff"/>
<rect x="20" y="20" width="960" height="667" fill="none" stroke="${INK}" stroke-width="3"/>
<rect x="34" y="34" width="932" height="639" fill="none" stroke="${INK}" stroke-width="1"/>
${logo}
${wheel(500, 108, 22, 46)}
${slot("pc", 842, 52, 96, 120, assets.ataturk, "slice", true, "Atatürk|fotoğrafı", d.placeholder)}
${slot("sc", 820, 176, 140, 44, assets.imza, "meet", false, "İmza", d.placeholder)}
${t(500, 240, 34, "TAMAMLAMA VE TEŞEKKÜR BELGESİ", 'font-weight="bold" letter-spacing="3"')}
${t(500, 268, 20, "Duygu Çarkı Çizim Çalışması", `font-style="italic" fill="${MUTE}"`)}
<line x1="380" y1="284" x2="620" y2="284" stroke="${INK}" stroke-width="1"/>
${t(500, 346, fs, esc(raw), `font-weight="bold" fill="${BRAND}"`)}
<line x1="200" y1="362" x2="800" y2="362" stroke="${INK}" stroke-width="1"/>
${t(500, 398, 22, `${esc(d.number || "-")} numaralı, ${cls} sınıfı öğrencisi`)}
${t(500, 438, 18, "“Duygu Çarkı Çizim Çalışması” kapsamında 21 gün boyunca, her gün sabah, öğle ve akşam")}
${t(500, 464, 18, "olmak üzere günde üç kez çizim yaparak veri toplama sürecini eksiksiz olarak tamamlamıştır.")}
${t(500, 506, 22, "Değerli katkılarından dolayı teşekkür ederiz.", 'font-style="italic"')}
${t(500, 550, 15, "HAZIRLAYANLAR", `letter-spacing="3" fill="${MUTE}"`)}
<line x1="190" y1="594" x2="410" y2="594" stroke="${INK}" stroke-width="1"/>
<line x1="590" y1="594" x2="810" y2="594" stroke="${INK}" stroke-width="1"/>
${t(300, 616, 19, esc(PREPARERS[0]), 'font-weight="bold"')}
${t(700, 616, 19, esc(PREPARERS[1]), 'font-weight="bold"')}
<text x="70" y="657" font-size="14" font-family="${FONT}" fill="${MUTE}">Tarih: ${esc(d.date)}</text>
<text x="930" y="657" font-size="14" font-family="${FONT}" text-anchor="end" fill="${MUTE}">Belge No: ${esc(d.no)}</text>
</svg>`;
}

// JPEG'i A4 yatay tek sayfalık PDF'e gömer (kütüphane gerektirmez)
export function jpegToPdf(jpeg, w, h) {
  const enc = new TextEncoder(), W = 842, H = 595, parts = [], off = [];
  let len = 0;
  const push = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { off[n] = len; push(`${n} 0 obj\n${body}\nendobj\n`); };
  push("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`);
  const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  obj(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  off[5] = len;
  push(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg); push("\nendstream\nendobj\n");
  const xref = len;
  push("xref\n0 6\n0000000000 65535 f \n");
  for (let i = 1; i <= 5; i++) push(String(off[i]).padStart(10, "0") + " 00000 n \n");
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: "application/pdf" });
}

async function toCanvas(d) {
  const url = URL.createObjectURL(new Blob([certificateSVG(d, await loadAssets())], { type: "image/svg+xml;charset=utf-8" }));
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("Belge oluşturulamadı")); img.src = url; });
  const c = document.createElement("canvas"); c.width = 2000; c.height = 1414;
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return c;
}
const blobOf = (c, type, q) => new Promise((res) => c.toBlob(res, type, q));
const save = (blob, name) => {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 15000);
};
export async function downloadPdf(d) {
  const c = await toCanvas(d);
  const jpeg = new Uint8Array(await (await blobOf(c, "image/jpeg", 0.92)).arrayBuffer());
  save(jpegToPdf(jpeg, c.width, c.height), `Tamamlama-Belgesi-${d.number}.pdf`);
}
export async function downloadPng(d) { save(await blobOf(await toCanvas(d), "image/png"), `Tamamlama-Belgesi-${d.number}.png`); }
