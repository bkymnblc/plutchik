import os, io, json, hmac, uuid, datetime as dt
from pathlib import Path
import jwt, pandas as pd
from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, Form, Header, Query, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import select
from . import vision, ml
from .models import *

SECRET = os.getenv("JWT_SECRET", "degistir")
R_USER, R_PASS = os.getenv("RESEARCHER_USER", "admin"), os.getenv("RESEARCHER_PASS", "degistir")
DAYS = TOTAL_DAYS

app = FastAPI(title="Plutchik Çalışması API")
app.add_middleware(CORSMiddleware, allow_origins=os.getenv("CORS", "*").split(","), allow_methods=["*"], allow_headers=["*"])
init_db()

def get_db():
    with SessionLocal() as db: yield db

def token(sub, role): return jwt.encode({"sub": sub, "role": role, "exp": dt.datetime.utcnow() + dt.timedelta(hours=12)}, SECRET, "HS256")

def auth(role):
    def dep(authorization: str = Header(None), t: str = Query(None)):  # t: <img src> için
        try: d = jwt.decode((authorization or "").removeprefix("Bearer ") or t, SECRET, algorithms=["HS256"])
        except Exception: raise HTTPException(401, "Oturum geçersiz, tekrar giriş yapın")
        if d["role"] != role: raise HTTPException(403, "Yetkisiz")
        return d["sub"]
    return dep

def status(db, p):
    done = [e for e in p.entries if e.completed]; n = len(done)
    today = any(e.created_at.date() == dt.datetime.utcnow().date() for e in done)
    return {"completed_days": n, "total_days": TOTAL_DAYS, "today_done": today, "next_day": min(n + 1, TOTAL_DAYS),
            "phase": "collect" if n < COLLECT_DAYS else "feedback", "finished": n >= TOTAL_DAYS}

def me(db, sub): return db.scalar(select(Participant).where(Participant.school_no == sub))

# ---------- Katılımcı ----------
class PLogin(BaseModel):
    school_no: str = Field(pattern=r"^\d{4}[abcABC]$")   # 4 rakam + a/b/c
    grade: int = Field(ge=9, le=12)
    age: int = Field(ge=0, le=999)   # sınır yok (yalnızca rakam)
    consent: bool

@app.post("/api/participant/login")
def p_login(b: PLogin, db=Depends(get_db)):
    if not b.consent: raise HTTPException(400, "Gizlilik onayı zorunludur")
    code = b.school_no.lower()
    p = me(db, code)
    if not p:
        p = Participant(school_no=code, student_no=code[:4], slot=code[4], grade=b.grade, age=b.age, consent_at=now())
        db.add(p); db.commit()
    elif p.grade is None or p.age is None:
        p.grade = p.grade or b.grade; p.age = p.age or b.age; db.commit()
    return {"token": token(p.school_no, "participant"), **status(db, p)}

@app.get("/api/participant/status")
def p_status(sub=Depends(auth("participant")), db=Depends(get_db)): return status(db, me(db, sub))

@app.post("/api/entries")
async def create_entry(drawing: UploadFile = File(...), duration_sec: int = Form(...),
                       sub=Depends(auth("participant")), db=Depends(get_db)):
    p = me(db, sub); st = status(db, p)
    if st["finished"] or st["today_done"]: raise HTTPException(409, "Bugünkü görev tamamlandı")
    if not 30 <= duration_sec <= 180: raise HTTPException(422, "Çizim süresi 30-180 sn olmalı")
    png = await drawing.read()
    try: m = vision.analyze(png)
    except Exception: raise HTTPException(422, "Çizim okunamadı")
    pred = None
    if st["phase"] == "feedback":   # 11-20. gün: yapay zekâ tahmini
        model = await run_in_threadpool(ml.ensure_model, p.student_no)   # bu kişinin kendi modeli
        if not model: raise HTTPException(409, "Model henüz hazır değil, biraz sonra tekrar dene")
        pred, ver = ml.predict(model, m, duration_sec)
    for old in [e for e in p.entries if not e.completed]: db.delete(old)   # yarım kalan kayıt
    db.flush()
    e = DailyEntry(participant_id=p.id, day_no=st["next_day"], duration_sec=duration_sec)
    db.add(e); db.flush()
    e.image = png
    e.metric = DrawingMetric(**{k: m[k] for k in ("fill_ratio", "empty_ratio", "dominant_colors", "color_ratios")})
    if pred: e.predictions.append(AIPrediction(model_version=ver, **pred))
    db.commit()
    return {"entry_id": e.id, "day_no": e.day_no, "phase": st["phase"], "predicted": pred}   # 1-10. günde metrik/tahmin gösterilmez

class Scores(BaseModel):   # 0-10
    joy: int = Field(ge=0, le=10); trust: int = Field(ge=0, le=10); fear: int = Field(ge=0, le=10)
    surprise: int = Field(ge=0, le=10); sadness: int = Field(ge=0, le=10); disgust: int = Field(ge=0, le=10)
    anger: int = Field(ge=0, le=10); anticipation: int = Field(ge=0, le=10)

@app.post("/api/entries/{eid}/emotions")
def save_emotions(eid: int, s: Scores, bg: BackgroundTasks, sub=Depends(auth("participant")), db=Depends(get_db)):
    p = me(db, sub); e = db.get(DailyEntry, eid)
    if not e or e.participant_id != p.id or e.completed or e.day_no > COLLECT_DAYS: raise HTTPException(404, "Kayıt bulunamadı")
    e.scores = EmotionScore(**s.model_dump()); e.completed = True; db.commit()
    db.refresh(p); st = status(db, p)
    if e.day_no == COLLECT_DAYS: bg.add_task(ml.train_and_store, p.student_no)   # 10. gün bitti -> kişinin modelini eğit
    return st

class Feedback(BaseModel):
    overall: int = Field(ge=1, le=9)
    offsets: dict[str, int]   # her duygu için -2..+2

@app.post("/api/entries/{eid}/feedback")
def save_feedback(eid: int, f: Feedback, sub=Depends(auth("participant")), db=Depends(get_db)):
    p = me(db, sub); e = db.get(DailyEntry, eid)
    if not e or e.participant_id != p.id or e.completed or e.day_no <= COLLECT_DAYS: raise HTTPException(404, "Kayıt bulunamadı")
    if set(f.offsets) != set(EMOTIONS) or any(not -2 <= v <= 2 for v in f.offsets.values()): raise HTTPException(422, "Geri bildirim eksik")
    e.feedback = EmotionFeedback(overall=f.overall, offsets=f.offsets); e.completed = True; db.commit()
    db.refresh(p); return status(db, p)

# ---------- Araştırmacı ----------
class RLogin(BaseModel):
    username: str; password: str

@app.post("/api/researcher/login")
def r_login(b: RLogin):
    ok = hmac.compare_digest(b.username.encode(), R_USER.encode()) & hmac.compare_digest(b.password.encode(), R_PASS.encode())
    if not ok: raise HTTPException(401, "Kullanıcı adı veya şifre hatalı")
    return {"token": token("researcher", "researcher")}

def rows(db, school_no=None, day=None, min_fill=None, max_fill=None, grade=None, phase=None, slot=None):
    q = select(DailyEntry, Participant).join(Participant).where(DailyEntry.completed == True)
    if school_no: q = q.where(Participant.school_no.startswith(school_no.lower(), autoescape=True))   # 1453 yazınca a/b/c hepsi
    if slot: q = q.where(Participant.slot == slot.lower())
    if day: q = q.where(DailyEntry.day_no == day)
    if grade: q = q.where(Participant.grade == grade)
    if phase == "collect": q = q.where(DailyEntry.day_no <= COLLECT_DAYS)
    elif phase == "feedback": q = q.where(DailyEntry.day_no > COLLECT_DAYS)
    out = []
    for e, p in db.execute(q.order_by(Participant.school_no, DailyEntry.day_no)):
        m, s, fb = e.metric, e.scores, e.feedback
        pr = e.predictions[-1] if e.predictions else None
        fill = m.fill_ratio * 100
        if (min_fill is not None and fill < min_fill) or (max_fill is not None and fill > max_fill): continue
        r = {"entry_id": e.id, "school_no": p.school_no, "student_no": p.student_no, "slot": p.slot, "grade": p.grade, "age": p.age, "day": e.day_no,
             "phase": "collect" if e.day_no <= COLLECT_DAYS else "feedback", "duration_sec": e.duration_sec,
             "date": e.created_at.isoformat(timespec="seconds"), "fill_pct": round(fill, 1), "empty_pct": round(m.empty_ratio * 100, 1),
             "dominant_colors": ", ".join(f"{d['color']}" + (f"→{d['emotion']}" if d["emotion"] else "") for d in m.dominant_colors),
             "color_ratios": m.color_ratios, "fb_overall": fb.overall if fb else None}
        for k in EMOTIONS:
            r[k] = getattr(s, k) if s else None
            r["ai_" + k] = round(getattr(pr, k), 1) if pr else None
            r["fb_" + k] = fb.offsets.get(k) if fb else None
        out.append(r)
    return out

@app.get("/api/researcher/progress")
def progress(sub=Depends(auth("researcher")), db=Depends(get_db)):
    ps = db.scalars(select(Participant).order_by(Participant.school_no)).all()
    return [{"school_no": p.school_no, "grade": p.grade, "age": p.age, "completed_days": (n := sum(e.completed for e in p.entries)),
             "progress_pct": n * 100 // TOTAL_DAYS} for p in ps]

@app.get("/api/researcher/entries")
def entries(school_no: str = None, day: int = None, min_fill: float = None, max_fill: float = None,
            grade: int = None, phase: str = None, slot: str = None, sub=Depends(auth("researcher")), db=Depends(get_db)):
    return rows(db, school_no, day, min_fill, max_fill, grade, phase, slot)

@app.get("/api/researcher/drawing/{eid}")
def drawing(eid: int, sub=Depends(auth("researcher")), db=Depends(get_db)):
    e = db.get(DailyEntry, eid)
    if not e: raise HTTPException(404)
    return Response(e.image, media_type="image/png")

@app.get("/api/researcher/export")
def export(fmt: str = "csv", sub=Depends(auth("researcher")), db=Depends(get_db)):
    df = pd.DataFrame(rows(db))
    if "color_ratios" in df: df["color_ratios"] = df["color_ratios"].map(json.dumps)
    buf = io.BytesIO()
    if fmt == "xlsx":
        df.to_excel(buf, index=False); mt = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        buf.write(df.to_csv(index=False).encode("utf-8-sig")); mt = "text/csv"   # Excel'de Türkçe karakter sorunsuz
    buf.seek(0)
    return StreamingResponse(buf, media_type=mt, headers={"Content-Disposition": f'attachment; filename="plutchik.{fmt}"'})

@app.post("/api/researcher/train")
def train(sub=Depends(auth("researcher"))): return ml.train_and_store()

# ---------- Web arayüzü: tek adresten sunulur (katılımcılar kendi telefonundan açar) ----------
from fastapi.staticfiles import StaticFiles
DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.exists(): app.mount("/", StaticFiles(directory=DIST, html=True), name="web")
