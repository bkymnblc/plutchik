import { useState, useRef, useEffect, useCallback } from "react";
import { api, setToken, imgUrl } from "./api.js";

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
      <p className="mute">20 gün boyunca her gün kısa bir çizim yap. İlk 10 gün duygularını sen puanlarsın, sonraki 10 günde yapay zekâ tahmin eder ve sen geri bildirim verirsin.</p>
      <button className="btn" onClick={() => go("plogin")}>Katılımcı Girişi</button>
      <button className="btn alt" onClick={() => go("rlogin")}>Araştırmacı Paneli</button>
    </div>);

  if (screen === "plogin") return <ParticipantLogin onOk={(s) => { setSt(s); go("dash"); }} back={() => go("home")} />;

  if (screen === "dash") return (
    <div className="wrap">
      <h1>Gün {st.finished ? st.total_days : st.next_day} / {st.total_days}</h1>
      <div className="bar"><i style={{ width: `${(st.completed_days * 100) / st.total_days}%` }} /></div>
      {st.finished ? <p>20 günlük süreci tamamladın. Verilerin kaydedildi, katıldığın için teşekkürler!</p>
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
  const [no, setNo] = useState(""); const [grade, setGrade] = useState(0); const [age, setAge] = useState("");
  const [ok, setOk] = useState(false); const [err, setErr] = useState("");
  const valid = /^\d{4}[abc]$/.test(no) && ok && grade > 0 && age !== "";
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
      <div className="scale four">{[9, 10, 11, 12].map((g) =>
        <button key={g} className={grade === g ? "on" : ""} onClick={() => setGrade(g)}>{g}. sınıf</button>)}</div>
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
  const [rows, setRows] = useState([]); const [prog, setProg] = useState([]); const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== "")).toString();
    setRows(await api("/researcher/entries?" + q)); setProg(await api("/researcher/progress"));
  }, [f]);
  useEffect(() => { load().catch((e) => setMsg(e.message)); }, [load]);
  const download = async (fmt) => {
    const b = await api(`/researcher/export?fmt=${fmt}`, { blob: true });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(b), download: `plutchik.${fmt}` }); a.click();
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="wrap wide"><h1>Araştırmacı Paneli</h1>
      <button className="btn sm" onClick={() => download("csv")}>CSV indir</button>
      <button className="btn sm" onClick={() => download("xlsx")}>Excel indir</button>
      <button className="btn sm alt" onClick={async () => { setMsg("Eğitiliyor…"); try { setMsg((await api("/researcher/train", { method: "POST" })).message); await load(); } catch (e) { setMsg(e.message); } }}>Modelleri eğit</button>
      {msg && <p className="mute" style={{ whiteSpace: "pre-line" }}>{msg}</p>}
      <h3>İlerleme</h3>
      <div className="scroll"><table><thead><tr><th>Kod</th><th>Sınıf</th><th>Yaş</th><th>Gün</th><th>İlerleme</th></tr></thead><tbody>
        {prog.map((p) => <tr key={p.school_no}><td>{p.school_no}</td><td>{p.grade}</td><td>{p.age}</td><td>{p.completed_days}/20</td>
          <td style={{ minWidth: 120 }}><div className="bar"><i style={{ width: p.progress_pct + "%" }} /></div></td></tr>)}</tbody></table></div>
      <h3>Kayıtlar</h3>
      <div className="filters">
        <input type="text" placeholder="Kod (1453 veya 1453a)" maxLength={5} value={f.school_no} onChange={set("school_no")} />
        <select value={f.day} onChange={set("day")}><option value="">Tüm günler</option>{[...Array(20)].map((_, i) => <option key={i} value={i + 1}>Gün {i + 1}</option>)}</select>
        <input type="number" placeholder="Min doluluk %" value={f.min_fill} onChange={set("min_fill")} />
        <input type="number" placeholder="Max doluluk %" value={f.max_fill} onChange={set("max_fill")} />
        <select value={f.grade} onChange={set("grade")}><option value="">Tüm sınıflar</option>{[9, 10, 11, 12].map((g) => <option key={g} value={g}>{g}. sınıf</option>)}</select>
        <select value={f.phase} onChange={set("phase")}><option value="">Tüm aşamalar</option><option value="collect">Veri (1-10)</option><option value="feedback">Geri bildirim (11-20)</option></select>
        <select value={f.slot} onChange={set("slot")}><option value="">Tüm harfler</option><option value="a">a</option><option value="b">b</option><option value="c">c</option></select></div>
      <p className="mute">Duygu hücreleri: gerçek puan / yapay zekâ tahmini (parantez: katılımcı geri bildirimi, −2 çok düşük … +2 çok yüksek)</p>
      <div className="scroll"><table><thead><tr><th>Çizim</th><th>Kod</th><th>Sınıf</th><th>Yaş</th><th>Aşama</th><th>Gün</th><th>Süre</th><th>Doluluk %</th><th>Boşluk %</th><th>Renkler</th><th>Doğruluk (1-9)</th>
        {EMO.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead><tbody>
        {rows.map((r) => <tr key={r.entry_id}><td><img src={imgUrl(r.entry_id)} alt="çizim" /></td><td>{r.school_no}</td><td>{r.grade}</td><td>{r.age}</td><td>{r.phase === "collect" ? "Veri" : "Geri bildirim"}</td><td>{r.day}</td><td>{r.duration_sec}s</td>
          <td>{r.fill_pct}</td><td>{r.empty_pct}</td><td title={JSON.stringify(r.color_ratios)}>{r.dominant_colors}</td><td>{r.fb_overall ?? "–"}</td>
          {EMO.map(([k]) => <td key={k}>{r[k] ?? "–"} / {r["ai_" + k] ?? "–"}{r["fb_" + k] != null && ` (${r["fb_" + k] > 0 ? "+" : ""}${r["fb_" + k]})`}</td>)}</tr>)}</tbody></table></div></div>);
}
