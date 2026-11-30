import os, io, json, hmac, uuid, datetime as dt
from pathlib import Path
import jwt, pandas as pd
from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, Form, Header, Query, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from . import vision, ml
from .models import *

SECRET = os.getenv("JWT_SECRET", "degistir")
R_USER, R_PASS = os.getenv("RESEARCHER_USER", "admin"), os.getenv("RESEARCHER_PASS", "degistir")
DAYS = 10

app = FastAPI(title="Plutchik Çalışması API")
app.add_middleware(CORSMiddleware, allow_origins=os.getenv("CORS", "*").split(","), allow_methods=["*"], allow_headers=["*"])
Base.metadata.create_all(engine)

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
    done = [e for e in p.entries if e.completed]
    today = any(e.created_at.date() == dt.datetime.utcnow().date() for e in done)
    return {"completed_days": len(done), "today_done": today, "next_day": min(len(done) + 1, DAYS),
            "finished": len(done) >= DAYS, "model_ready": ml.model_exists()}

def me(db, sub): return db.scalar(select(Participant).where(Participant.school_no == sub))

# ---------- Katılımcı ----------
class PLogin(BaseModel):
    school_no: str = Field(pattern=r"^\d{4}$")
    consent: bool

@app.post("/api/participant/login")
def p_login(b: PLogin, db=Depends(get_db)):
    if not b.consent: raise HTTPException(400, "Gizlilik onayı zorunludur")
    p = me(db, b.school_no)
    if not p:
        p = Participant(school_no=b.school_no, consent_at=now()); db.add(p); db.commit()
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
    for old in [e for e in p.entries if not e.completed]: db.delete(old)   # yarım kalan kayıt
    db.flush()
    e = DailyEntry(participant_id=p.id, day_no=st["next_day"], duration_sec=duration_sec)
    db.add(e); db.flush()
    e.image = png
    e.metric = DrawingMetric(**{k: m[k] for k in ("fill_ratio", "empty_ratio", "dominant_colors", "color_ratios")})
    db.commit()
    return {"entry_id": e.id, "day_no": e.day_no}   # metrikler katılımcıya gösterilmez (yanlılığı önlemek için)

class Scores(BaseModel):
    joy: int = Field(ge=1, le=9); trust: int = Field(ge=1, le=9); fear: int = Field(ge=1, le=9)
    surprise: int = Field(ge=1, le=9); sadness: int = Field(ge=1, le=9); disgust: int = Field(ge=1, le=9)
    anger: int = Field(ge=1, le=9); anticipation: int = Field(ge=1, le=9)

@app.post("/api/entries/{eid}/emotions")
def save_emotions(eid: int, s: Scores, bg: BackgroundTasks, sub=Depends(auth("participant")), db=Depends(get_db)):
    p = me(db, sub); e = db.get(DailyEntry, eid)
    if not e or e.participant_id != p.id or e.completed: raise HTTPException(404, "Kayıt bulunamadı")
    e.scores = EmotionScore(**s.model_dump()); e.completed = True; db.commit()
    db.refresh(p); st = status(db, p)
    if st["finished"]: bg.add_task(ml.train_and_store)   # 10. gün bitti -> modeli yeniden eğit
    return st

@app.post("/api/predict")
async def predict(drawing: UploadFile = File(...), duration_sec: int = Form(90), sub=Depends(auth("participant"))):
    if not ml.model_exists(): raise HTTPException(409, "Model henüz eğitilmedi")
    m = vision.analyze(await drawing.read())
    return {"scores": ml.predict(m, duration_sec)}

# ---------- Araştırmacı ----------
class RLogin(BaseModel):
    username: str; password: str

@app.post("/api/researcher/login")
def r_login(b: RLogin):
    ok = hmac.compare_digest(b.username.encode(), R_USER.encode()) & hmac.compare_digest(b.password.encode(), R_PASS.encode())
    if not ok: raise HTTPException(401, "Kullanıcı adı veya şifre hatalı")
    return {"token": token("researcher", "researcher")}

def rows(db, school_no=None, day=None, min_fill=None, max_fill=None):
    q = select(DailyEntry, Participant).join(Participant).where(DailyEntry.completed == True)
    if school_no: q = q.where(Participant.school_no == school_no)
    if day: q = q.where(DailyEntry.day_no == day)
    out = []
    for e, p in db.execute(q.order_by(Participant.school_no, DailyEntry.day_no)):
        m, s, pr = e.metric, e.scores, (e.predictions[-1] if e.predictions else None)
        fill = m.fill_ratio * 100
        if (min_fill is not None and fill < min_fill) or (max_fill is not None and fill > max_fill): continue
        r = {"entry_id": e.id, "school_no": p.school_no, "day": e.day_no, "duration_sec": e.duration_sec,
             "date": e.created_at.isoformat(timespec="seconds"), "fill_pct": round(fill, 1), "empty_pct": round(m.empty_ratio * 100, 1),
             "dominant_colors": ", ".join(f"{d['color']}" + (f"→{d['emotion']}" if d["emotion"] else "") for d in m.dominant_colors),
             "color_ratios": m.color_ratios}
        for k in EMOTIONS:
            r[k] = getattr(s, k); r["ai_" + k] = round(getattr(pr, k), 1) if pr else None
        out.append(r)
    return out

@app.get("/api/researcher/progress")
def progress(sub=Depends(auth("researcher")), db=Depends(get_db)):
    ps = db.scalars(select(Participant).order_by(Participant.school_no)).all()
    return [{"school_no": p.school_no, "completed_days": (n := sum(e.completed for e in p.entries)), "progress_pct": n * 100 // DAYS} for p in ps]

@app.get("/api/researcher/entries")
def entries(school_no: str = None, day: int = None, min_fill: float = None, max_fill: float = None,
            sub=Depends(auth("researcher")), db=Depends(get_db)):
    return rows(db, school_no, day, min_fill, max_fill)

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
