import { useState, useRef, useEffect, useCallback } from "react";
import { api, setToken, imgUrl } from "./api.js";
import { certificateSVG, downloadPdf, downloadPng, makeData, fromRecord, loadAssets } from "./certificate.js";

const gl = (g) => (g === 0 ? "Diğer" : g);   // sınıf 0 = Diğer
const GRADES = [9, 10, 11, 12, 0];
const EMO = [["joy", "Neşe"], ["trust", "Güven"], ["fear", "Korku"], ["surprise", "Şaşkınlık"],
             ["sadness", "Üzüntü"], ["disgust", "İğrenme"], ["anger", "Öfke"], ["anticipation", "Beklenti"]];
const PALETTE = [...EMO.map(([k]) => `var(--${k})`), "#111"];
const HEX = { joy: "#f5d33b", trust: "#7cc96b", fear: "#2f7d4f", surprise: "#6fd0e8", sadness: "#3b6fd6", disgust: "#8c4fc2", anger: "#e0443d", anticipation: "#f28c28" };
const MIN = 30, MAX = 180;

export default function App() {
  const [screen, setScreen] = useState("home");
  const [st, setSt] = useState(null);
  const [entry, setEntry] = useState(null);
  const [pred, setPred] = useState(null);
  const go = (s) => setScreen(s);

  if (screen === "home") return (
    <div className="wrap">
      <div className="wheel" aria-hidden />
      <h1>Duygularını çiz, puanla</h1>
      <p className="mute">21 gün boyunca her gün kısa bir çizim yap. İlk 14 gün duygularını sen puanlarsın, sonraki 7 günde yapay zekâ tahmin eder ve sen geri bildirim verirsin.</p>
      <button className="btn" onClick={() => go("plogin")}>Katılımcı Girişi</button>
      <button className="btn alt" onClick={() => go("rlogin")}>Araştırmacı Paneli</button>
    </div>);

  if (screen === "plogin") return <ParticipantLogin onOk={(s) => { setSt(s); go("dash"); }} back={() => go("home")} />;

  if (screen === "dash") return (
    <div className="wrap">
      <h1>Gün {st.finished ? st.total_days : st.next_day} / {st.total_days}</h1>
      <div className="bar"><i style={{ width: `${(st.completed_days * 100) / st.total_days}%` }} /></div>
      {st.finished ? <><p>21 günlük süreci tamamladın. Verilerin kaydedildi, katıldığın için teşekkürler!</p>
          <button className="btn" onClick={() => go("cert")}>Tamamlama belgemi hazırla</button></>
        : st.today_done ? <p>Bugünkü kaydını tamamladın. Yarın tekrar bekliyoruz.</p>
        : <>
            <p className="mute">{st.phase === "collect" ? "Ne hissediyorsan çiz ve duygularını puanla." : "Çiz; yapay zekâ duygularını tahmin etsin, sen de ne kadar doğru olduğunu söyle."}</p>
            <button className="btn" onClick={() => go("draw")}>Çizime başla</button></>}
    </div>);

  if (screen === "draw") return (
    <DrawScreen title="Şu an ne hissediyorsan çiz" onDone={async (blob, sec) => {
      const fd = new FormData(); fd.append("drawing", blob, "drawing.png"); fd.append("duration_sec", sec);
      const r = await api("/entries", { body: fd }); setEntry(r.entry_id); setPred(r.predicted); go(r.phase === "feedback" ? "feedback" : "emotions");
    }} />);

  if (screen === "emotions") return <Emotions onDone={(s) => { setSt(s); go("dash"); }} id={entry} />;

  if (screen === "feedback") return <Feedback id={entry} pred={pred} onDone={(s) => { setSt(s); setPred(null); go("dash"); }} />;

  if (screen === "cert") return <CertScreen back={() => go("dash")} />;

  if (screen === "rlogin") return <ResearcherLogin onOk={() => go("panel")} back={() => go("home")} />;
  return <Panel />;
}

const cleanCode = (v) => {   // 4 rakam + a/b/c
  let out = "";
  for (const ch of v.toLowerCase()) {
    if (out.length < 4 && /\d/.test(ch)) out += ch;
    else if (out.length === 4 && /[abc]/.test(ch)) { out += ch; break; }
  }
  return out;
};

function ParticipantLogin({ onOk, back }) {
  const [no, setNo] = useState(""); const [grade, setGrade] = useState(null); const [age, setAge] = useState("");
  const [ok, setOk] = useState(false); const [err, setErr] = useState("");
  const valid = /^\d{4}[abc]$/.test(no) && ok && grade !== null && age !== "";
  const submit = async () => {
    try { const r = await api("/participant/login", { json: { school_no: no, grade, age: +age, consent: ok } }); setToken(r.token); onOk(r); }
    catch (e) { setErr(e.message); }
  };
  return (
    <div className="wrap"><h1>Katılımcı Girişi</h1>
      <label htmlFor="no">Katılımcı kodun (4 rakam + a, b veya c)</label>
      <input id="no" className="code" type="text" inputMode="text" autoCapitalize="none" autoCorrect="off" maxLength={5}
        value={no} placeholder="1453a" onChange={(e) => setNo(cleanCode(e.target.value))} />
      <label className="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        Kişisel verilerin ve çizimlerin bilimsel araştırma kapsamında gizlilikle işleneceğini kabul ediyorum</label>
      <label>Sınıfın</label>
      <div className="scale five">{GRADES.map((g) =>
        <button key={g} className={grade === g ? "on" : ""} onClick={() => setGrade(g)}>{g === 0 ? "Diğer" : `${g}.`}</button>)}</div>
      <label htmlFor="age" style={{ display: "block", marginTop: 14 }}>Yaşın</label>
      <input id="age" type="text" inputMode="numeric" maxLength={3} value={age} placeholder="16"
        onChange={(e) => setAge(e.target.value.replace(/\D/g, ""))} />
      {err && <p className="err">{err}</p>}
      <button className="btn" disabled={!valid} onClick={submit}>Giriş yap</button>
      <button className="btn alt" onClick={back}>Geri</button></div>);
}

function DrawScreen({ title, onDone }) {
  const cv = useRef(), last = useRef(), down = useRef(false), done = useRef(false);
  const [color, setColor] = useState(PALETTE[0]); const [size, setSize] = useState(8); const [erase, setErase] = useState(false);
  const [sec, setSec] = useState(0); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");

  const finish = useCallback((elapsed) => {
    if (done.current) return; done.current = true; setBusy(true);
    cv.current.toBlob(async (blob) => {   // şeffaf arka planlı PNG: alpha = boyalı alan
      try { await onDone(blob, Math.min(MAX, Math.max(MIN, elapsed))); } catch (e) { setErr(e.message); setBusy(false); done.current = false; }
    }, "image/png");
  }, [onDone]);

  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000); setSec(s);
      if (s >= MAX) { clearInterval(id); finish(MAX); }   // 3 dk dolunca otomatik kaydet
    }, 250);
    return () => clearInterval(id);
  }, [finish]);

  const pos = (e) => { const r = cv.current.getBoundingClientRect(); const k = cv.current.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; };
  const start = (e) => { if (busy) return; down.current = true; last.current = pos(e); cv.current.setPointerCapture(e.pointerId); move(e); };
  const move = (e) => {
    if (!down.current) return; const c = cv.current.getContext("2d"), p = pos(e);
    c.globalCompositeOperation = erase ? "destination-out" : "source-over";
    c.strokeStyle = getComputedStyle(cv.current).getPropertyValue("--c") || color;
    c.strokeStyle = color.startsWith("var(") ? getComputedStyle(document.documentElement).getPropertyValue(color.slice(4, -1)).trim() : color;
    c.lineWidth = size; c.lineCap = c.lineJoin = "round";
    c.beginPath(); c.moveTo(...last.current); c.lineTo(...p); c.stroke(); last.current = p;
  };

  return (
    <div className="wrap"><div className="timer"><span>{title}</span><b>{Math.max(0, MAX - sec)}s</b></div>
      <div className="bar"><i style={{ width: `${Math.min(100, (sec / MAX) * 100)}%` }} /></div>
      <canvas ref={cv} width={600} height={800} onPointerDown={start} onPointerMove={move}
        onPointerUp={() => (down.current = false)} onPointerCancel={() => (down.current = false)} />
      <div className="tools">
        {PALETTE.map((c) => <button key={c} aria-label="renk" className={"sw" + (c === color && !erase ? " on" : "")} style={{ background: c }} onClick={() => { setColor(c); setErase(false); }} />)}
        <button className={"btn sm alt"} onClick={() => setErase(!erase)}>{erase ? "Silgi açık" : "Silgi"}</button>
        <input type="range" min="2" max="30" value={size} onChange={(e) => setSize(+e.target.value)} aria-label="fırça kalınlığı" style={{ flex: 1 }} />
      </div>
      {err && <p className="err">{err}</p>}
      <button className="btn" disabled={sec < MIN || busy} onClick={() => finish(sec)}>
        {sec < MIN ? `Tamamla (${MIN - sec} sn sonra aktif)` : busy ? "Kaydediliyor…" : "Tamamla"}</button></div>);
}

function Emotions({ id, onDone }) {
  const [v, setV] = useState({}); const [err, setErr] = useState("");
  const ready = EMO.every(([k]) => v[k] !== undefined);
  return (
    <div className="wrap"><h1>Şu an ne kadar hissediyorsun?</h1>
      <p className="mute">0 = hiç, 10 = çok yoğun</p>
      {EMO.map(([k, l]) => (
        <div className="emo" key={k}><div><span className="dot" style={{ background: HEX[k] }} />{l}</div>
          <div className="scale eleven">{[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) =>
            <button key={n} className={v[k] === n ? "on" : ""} onClick={() => setV({ ...v, [k]: n })}>{n}</button>)}</div></div>))}
      {err && <p className="err">{err}</p>}
      <button className="btn" disabled={!ready} onClick={async () => {
        try { onDone(await api(`/entries/${id}/emotions`, { json: v })); } catch (e) { setErr(e.message); } }}>Kaydet</button></div>);
}

function Feedback({ id, pred, onDone }) {
  const [off, setOff] = useState({}); const [overall, setOverall] = useState(0); const [err, setErr] = useState("");
  const ready = overall > 0 && EMO.every(([k]) => off[k] !== undefined);
  const OPT = [[-2, "−−"], [-1, "−"], [0, "✓"], [1, "+"], [2, "++"]];
  return (
    <div className="wrap"><h1>Yapay zekâ tahmini</h1>
      <p className="mute">Çizimine bakarak şu an böyle hissettiğini tahmin etti. Her duygu için tahmin sence nasıl?</p>
      <p className="mute">−− çok düşük, − biraz düşük, ✓ doğru, + biraz yüksek, ++ çok yüksek</p>
      {EMO.map(([k, l]) => (
        <div className="emo" key={k}><div><span className="dot" style={{ background: HEX[k] }} />{l}: tahmin <b>{pred ? Math.round(pred[k]) : "?"} / 10</b></div>
          <div className="scale five">{OPT.map(([v, t]) =>
            <button key={v} className={off[k] === v ? "on" : ""} onClick={() => setOff({ ...off, [k]: v })}>{t}</button>)}</div></div>))}
      <div className="emo"><div>Genel olarak tahmin ne kadar doğru? (1 = hiç, 9 = tamamen)</div>
        <div className="scale">{[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) =>
          <button key={n} className={overall === n ? "on" : ""} onClick={() => setOverall(n)}>{n}</button>)}</div></div>
      {err && <p className="err">{err}</p>}
      <button className="btn" disabled={!ready} onClick={async () => {
        try { onDone(await api(`/entries/${id}/feedback`, { json: { overall, offsets: off } })); } catch (e) { setErr(e.message); } }}>Kaydet</button></div>);
}

function CertScreen({ back }) {
  const [info, setInfo] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: "", number: "", grade: null, section: "" }); const [assets, setAssets] = useState({});
  useEffect(() => { loadAssets().then(setAssets); }, []);
  useEffect(() => {
    api("/participant/certificate").then((r) => {
      setInfo(r); const c = r.certificate;
      setF(c ? { name: c.full_name, number: c.number, grade: c.grade, section: c.section } : { name: "", number: r.defaults.number, grade: r.defaults.grade ?? null, section: "" });
    }).catch((e) => setErr(e.message));
  }, []);
  if (!info) return <div className="wrap"><p className={err ? "err" : "mute"}>{err || "Yükleniyor…"}</p><button className="btn alt" onClick={back}>Geri</button></div>;
  if (!info.eligible) return (
    <div className="wrap"><h1>Tamamlama belgesi</h1>
      <p>Belgeyi alabilmek için aynı okul numarasının <b>a, b ve c</b> kodlarının üçünün de {info.total_days} günü tamamlamış olması gerekir.</p>
      {[["a", "Sabah"], ["b", "Öğle"], ["c", "Akşam"]].map(([s, l]) =>
        <p key={s}>{l} ({s}): <b>{info.codes[s]} / {info.total_days}</b> {info.codes[s] >= info.total_days ? "✓" : ""}</p>)}
      <button className="btn alt" onClick={back}>Geri</button></div>);
  const valid = f.name.trim().length >= 3 && /^\d{1,10}$/.test(f.number) && f.grade !== null && f.section.trim() !== "";
  const d = makeData({ name: f.name.trim() || "Ad Soyad", number: f.number || "0000", grade: f.grade ?? "-", section: f.section.trim() || "-" }, info.certificate?.issued_at);
  const save = async (kind) => {
    setBusy(true); setErr("");
    try {
      const r = await api("/participant/certificate", { json: { full_name: f.name.trim(), number: f.number, grade: f.grade, section: f.section.trim() } });
      setInfo(r); const dd = fromRecord(r.certificate);
      await (kind === "pdf" ? downloadPdf(dd) : downloadPng(dd));
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="wrap"><h1>Tamamlama belgesi</h1>
      <p className="mute">Bilgilerini yaz, belgenin önizlemesi aşağıda hemen değişir.</p>
      <label htmlFor="cn">Ad Soyad</label>
      <input id="cn" type="text" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label htmlFor="cu" style={{ display: "block", marginTop: 10 }}>Okul numarası</label>
      <input id="cu" type="text" inputMode="numeric" maxLength={10} value={f.number} onChange={(e) => setF({ ...f, number: e.target.value.replace(/\D/g, "") })} />
      <label style={{ display: "block", marginTop: 10 }}>Sınıf</label>
      <div className="scale five">{GRADES.map((g) => <button key={g} className={f.grade === g ? "on" : ""} onClick={() => setF({ ...f, grade: g })}>{g === 0 ? "Diğer" : `${g}.`}</button>)}</div>
      <label htmlFor="cs" style={{ display: "block", marginTop: 10 }}>Şube (örn. A)</label>
      <input id="cs" type="text" maxLength={10} value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })} />
      <h3>Önizleme</h3>
      <div className="cert" dangerouslySetInnerHTML={{ __html: certificateSVG(d, assets) }} />
      {err && <p className="err">{err}</p>}
      <button className="btn" disabled={!valid || busy} onClick={() => save("pdf")}>{busy ? "Hazırlanıyor…" : "Kaydet ve PDF indir"}</button>
      <button className="btn alt" disabled={!valid || busy} onClick={() => save("png")}>Kaydet ve resim (PNG) indir</button>
      <button className="btn alt" onClick={back}>Geri</button></div>);
}

function ResearcherLogin({ onOk, back }) {
  const [u, setU] = useState(""); const [p, setP] = useState(""); const [err, setErr] = useState("");
  return (
    <div className="wrap"><h1>Araştırmacı Paneli</h1>
      <input type="text" placeholder="Kullanıcı adı" value={u} onChange={(e) => setU(e.target.value)} style={{ marginBottom: 8 }} />
      <input type="password" placeholder="Şifre" value={p} onChange={(e) => setP(e.target.value)} />
      {err && <p className="err">{err}</p>}
      <button className="btn" onClick={async () => { try { setToken((await api("/researcher/login", { json: { username: u, password: p } })).token); onOk(); } catch (e) { setErr(e.message); } }}>Giriş yap</button>
      <button className="btn alt" onClick={back}>Geri</button></div>);
}

function Panel() {
  const [f, setF] = useState({ school_no: "", day: "", min_fill: "", max_fill: "", grade: "", phase: "", slot: "" });
  const [rows, setRows] = useState([]); const [prog, setProg] = useState([]); const [msg, setMsg] = useState(""); const [an, setAn] = useState(null); const [stu, setStu] = useState([]); const [cv, setCv] = useState(null); const [assets, setAssets] = useState({});
  useEffect(() => { loadAssets().then(setAssets); }, []);
  const load = useCallback(async () => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== "")).toString();
    setRows(await api("/researcher/entries?" + q)); setProg(await api("/researcher/progress")); setStu(await api("/researcher/students"));
  }, [f]);
  useEffect(() => { load().catch((e) => setMsg(e.message)); }, [load]);
  const download = async (fmt) => {
    const b = await api(`/researcher/export?fmt=${fmt}`, { blob: true });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(b), download: `plutchik.${fmt}` }); a.click();
  };
  const downloadAnalysis = async () => {
    try {
      const b = await api("/researcher/analysis/export", { blob: true });
      Object.assign(document.createElement("a"), { href: URL.createObjectURL(b), download: "plutchik_analiz.xlsx" }).click();
    } catch (e) { setMsg(e.message); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="wrap wide"><h1>Araştırmacı Paneli</h1>
      <button className="btn sm" onClick={() => download("csv")}>CSV indir</button>
      <button className="btn sm" onClick={() => download("xlsx")}>Excel indir</button>
      <button className="btn sm alt" onClick={async () => { setMsg("Eğitiliyor…"); try { setMsg((await api("/researcher/train", { method: "POST" })).message); await load(); } catch (e) { setMsg(e.message); } }}>Modelleri eğit</button>
      <button className="btn sm" onClick={async () => { setMsg("Analiz hazırlanıyor…"); try { setAn(await api("/researcher/analysis")); setMsg(""); } catch (e) { setMsg(e.message); } }}>Doğruluk analizi</button>
      <button className="btn sm" onClick={downloadAnalysis}>Analizi Excel indir</button>
      {msg && <p className="mute" style={{ whiteSpace: "pre-line" }}>{msg}</p>}
      {an && (an.tables.length === 0 ? <p className="mute">{an.message}</p> : <>
        <p className="mute">{an.note}</p>
        {an.tables.map((t) => (
          <div key={t.title}><h3>{t.title}</h3>
            <div className="scroll"><table><thead><tr>{t.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>
              {t.rows.map((r, i) => <tr key={i}>{t.columns.map((c) => <td key={c}>{r[c] ?? "–"}</td>)}</tr>)}</tbody></table></div></div>))}</>)}
      <h3>İlerleme</h3>
      <div className="scroll"><table><thead><tr><th>Kod</th><th>Sınıf</th><th>Yaş</th><th>Gün</th><th>İlerleme</th></tr></thead><tbody>
        {prog.map((p) => <tr key={p.school_no}><td>{p.school_no}</td><td>{gl(p.grade)}</td><td>{p.age}</td><td>{p.completed_days}/21</td>
          <td style={{ minWidth: 120 }}><div className="bar"><i style={{ width: p.progress_pct + "%" }} /></div></td></tr>)}</tbody></table></div>
      <h3>Okul numarası bazında tamamlanma ve belgeler</h3>
      <p className="mute">a, b ve c kodlarının üçü de 21 günü bitirince öğrenci tamamlama belgesi alabilir.</p>
      <div className="scroll"><table><thead><tr><th>Okul no</th><th>Sınıf</th><th>Yaş</th><th>a (Sabah)</th><th>b (Öğle)</th><th>c (Akşam)</th><th>Belge</th></tr></thead><tbody>
        {stu.map((s) => <tr key={s.student_no}><td>{s.student_no}</td><td>{gl(s.grade)}</td><td>{s.age}</td>
          {["a", "b", "c"].map((x) => <td key={x}>{s[x]}/21</td>)}
          <td>{s.certificate ? <button className="btn sm" onClick={() => setCv(s.certificate)}>{s.certificate.full_name} - belgeyi gör</button> : s.eligible ? "Hak kazandı, henüz almadı" : "–"}</td></tr>)}</tbody></table></div>
      {cv && <div><div className="cert" dangerouslySetInnerHTML={{ __html: certificateSVG(fromRecord(cv), assets) }} />
        <button className="btn sm" onClick={() => downloadPdf(fromRecord(cv))}>PDF indir</button>
        <button className="btn sm alt" onClick={() => downloadPng(fromRecord(cv))}>PNG indir</button>
        <button className="btn sm alt" onClick={() => setCv(null)}>Kapat</button></div>}
      <h3>Kayıtlar</h3>
      <div className="filters">
        <input type="text" placeholder="Kod (1453 veya 1453a)" maxLength={5} value={f.school_no} onChange={set("school_no")} />
        <select value={f.day} onChange={set("day")}><option value="">Tüm günler</option>{[...Array(21)].map((_, i) => <option key={i} value={i + 1}>Gün {i + 1}</option>)}</select>
        <input type="number" placeholder="Min doluluk %" value={f.min_fill} onChange={set("min_fill")} />
        <input type="number" placeholder="Max doluluk %" value={f.max_fill} onChange={set("max_fill")} />
        <select value={f.grade} onChange={set("grade")}><option value="">Tüm sınıflar</option>{[9, 10, 11, 12].map((g) => <option key={g} value={g}>{g}. sınıf</option>)}<option value="0">Diğer</option></select>
        <select value={f.phase} onChange={set("phase")}><option value="">Tüm aşamalar</option><option value="collect">Veri (1-14)</option><option value="feedback">Geri bildirim (15-21)</option></select>
        <select value={f.slot} onChange={set("slot")}><option value="">Tüm harfler</option><option value="a">a</option><option value="b">b</option><option value="c">c</option></select></div>
      <p className="mute">Duygu hücreleri: gerçek puan / yapay zekâ tahmini (parantez: katılımcı geri bildirimi, −2 çok düşük … +2 çok yüksek)</p>
      <div className="scroll"><table><thead><tr><th>Çizim</th><th>Kod</th><th>Sınıf</th><th>Yaş</th><th>Aşama</th><th>Gün</th><th>Süre</th><th>Doluluk %</th><th>Boşluk %</th><th>Renkler</th><th>Doğruluk (1-9)</th>
        {EMO.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead><tbody>
        {rows.map((r) => <tr key={r.entry_id}><td><img src={imgUrl(r.entry_id)} alt="çizim" /></td><td>{r.school_no}</td><td>{gl(r.grade)}</td><td>{r.age}</td><td>{r.phase === "collect" ? "Veri" : "Geri bildirim"}</td><td>{r.day}</td><td>{r.duration_sec}s</td>
          <td>{r.fill_pct}</td><td>{r.empty_pct}</td><td title={JSON.stringify(r.color_ratios)}>{r.dominant_colors}</td><td>{r.fb_overall ?? "–"}</td>
          {EMO.map(([k]) => <td key={k}>{r[k] ?? "–"} / {r["ai_" + k] ?? "–"}{r["fb_" + k] != null && ` (${r["fb_" + k] > 0 ? "+" : ""}${r["fb_" + k]})`}</td>)}</tr>)}</tbody></table></div></div>);
}
