"""10 günlük veri tamamlanınca eğitim; sonrasında sadece çizimden 1-9 duygu tahmini."""
import joblib, datetime as dt, numpy as np
from pathlib import Path
from sklearn.ensemble import RandomForestRegressor
from sklearn.model_selection import cross_val_predict, GroupKFold
from sklearn.metrics import mean_absolute_error
from sqlalchemy import select, delete
from .models import SessionLocal, DailyEntry, AIPrediction, EMOTIONS, COLLECT_DAYS
from .vision import CATEGORIES

MODEL = Path("model.joblib")

def features(m, duration):  # 10 renk oranı + doluluk + süre
    return [m["color_ratios"].get(c, 0) / 100 for c in CATEGORIES] + [m["fill_ratio"], duration / 180]

def model_exists(): return MODEL.exists()

def train_and_store():
    with SessionLocal() as db:
        es = db.scalars(select(DailyEntry).where(DailyEntry.completed == True, DailyEntry.day_no <= COLLECT_DAYS)).all()
        if len(es) < 10: return {"trained": False, "reason": f"En az 10 kayıt gerekli (mevcut: {len(es)})"}
        X = np.array([features({"color_ratios": e.metric.color_ratios, "fill_ratio": e.metric.fill_ratio}, e.duration_sec) for e in es])
        Y = np.array([[getattr(e.scores, k) for k in EMOTIONS] for e in es])
        groups = [e.participant_id for e in es]
        k = min(5, len(set(groups)))
        cv = GroupKFold(k) if k >= 2 else 3   # aynı katılımcı hem eğitim hem testte olmasın
        rf = RandomForestRegressor(300, min_samples_leaf=2, random_state=42)
        oof = cross_val_predict(rf, X, Y, cv=cv, groups=groups)
        mae = float(mean_absolute_error(Y, oof))
        rf.fit(X, Y)
        ver = dt.datetime.utcnow().strftime("%Y%m%d%H%M%S")
        joblib.dump({"model": rf, "version": ver}, MODEL)
        db.execute(delete(AIPrediction).where(AIPrediction.entry_id.in_([e.id for e in es])))
        for e, p in zip(es, oof):   # araştırmacı paneli için dürüst (out-of-fold) tahminler
            db.add(AIPrediction(entry_id=e.id, model_version=ver, **{k_: float(np.clip(v, 0, 10)) for k_, v in zip(EMOTIONS, p)}))
        db.commit()
        return {"trained": True, "version": ver, "n": len(es), "cv_mae": round(mae, 3)}

def predict(m, duration=90):
    b = joblib.load(MODEL); p = b["model"].predict([features(m, duration)])[0]
    return {k: round(float(np.clip(v, 0, 10)), 1) for k, v in zip(EMOTIONS, p)}, b["version"]

def ensure_model():   # ücretsiz sunucuda dosya silinebilir; yoksa veritabanından yeniden eğit
    return model_exists() or bool(train_and_store().get("trained"))
