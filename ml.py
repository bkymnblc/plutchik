"""Kişiye özel model. 4 haneli numara = kişi; a/b/c = günün üç ölçümü (sabah, öğle, akşam).
Her kişinin modeli yalnızca kendi 1-10. gün kayıtlarıyla (a, b, c birlikte) eğitilir."""
import joblib, threading, datetime as dt, numpy as np
from pathlib import Path
from sklearn.ensemble import RandomForestRegressor
from sklearn.model_selection import cross_val_predict, GroupKFold
from sklearn.metrics import mean_absolute_error
from sqlalchemy import select, delete
from .models import SessionLocal, Participant, DailyEntry, AIPrediction, EMOTIONS, COLLECT_DAYS
from .vision import CATEGORIES

MIN_RECORDS = 10            # bir kişinin modeli için gereken en az kayıt
LOCK = threading.RLock()    # aynı anda iki eğitim çakışmasın

def model_path(person): return Path(f"model_{person}.joblib")

def features(m, duration):  # 10 renk oranı + doluluk + süre
    return [m["color_ratios"].get(c, 0) / 100 for c in CATEGORIES] + [m["fill_ratio"], duration / 180]

def person_entries(db, person):   # yalnızca bu kişinin tamamlanmış 1-10. gün kayıtları
    q = (select(DailyEntry).join(Participant)
         .where(Participant.student_no == person, DailyEntry.completed == True, DailyEntry.day_no <= COLLECT_DAYS)
         .order_by(DailyEntry.id))
    return db.scalars(q).all()

def matrices(es):
    X = np.array([features({"color_ratios": e.metric.color_ratios, "fill_ratio": e.metric.fill_ratio}, e.duration_sec) for e in es])
    Y = np.array([[getattr(e.scores, k) for k in EMOTIONS] for e in es])
    return X, Y

def new_model(): return RandomForestRegressor(n_estimators=300, min_samples_leaf=2, random_state=42)

def fit_and_save(person, es, X, Y):
    ver = f"{person}-{dt.datetime.utcnow():%Y%m%d%H%M%S}"   # örn. 1453-20261130170000
    bundle = {"model": new_model().fit(X, Y), "version": ver, "ids": [e.id for e in es]}
    joblib.dump(bundle, model_path(person))
    return bundle

def train_person(person):
    """Modeli eğitir, hata oranını (MAE) ölçer ve panel tahminlerini yazar."""
    with LOCK, SessionLocal() as db:
        es = person_entries(db, person)
        # eski tahminleri (eski ortak modelinkiler dahil) temizle; yalnızca 1-10. gün
        db.execute(delete(AIPrediction).where(AIPrediction.entry_id.in_([e.id for e in es])))
        if len(es) < MIN_RECORDS:
            db.commit()
            return {"person": person, "trained": False, "n": len(es)}
        X, Y = matrices(es)
        groups = [e.created_at.date().toordinal() for e in es]   # aynı günün a/b/c kayıtları birlikte test edilir
        k = min(5, len(set(groups)))
        cv = GroupKFold(k) if k >= 2 else 3
        oof = cross_val_predict(new_model(), X, Y, cv=cv, groups=groups)
        mae = float(mean_absolute_error(Y, oof))
        b = fit_and_save(person, es, X, Y)
        for e, p in zip(es, oof):   # araştırmacı paneli için dürüst (out-of-fold) tahminler
            db.add(AIPrediction(entry_id=e.id, model_version=b["version"],
                                **{k_: float(np.clip(v, 0, 10)) for k_, v in zip(EMOTIONS, p)}))
        db.commit()
        return {"person": person, "trained": True, "version": b["version"], "n": len(es), "cv_mae": round(mae, 3)}

def train_and_store(person=None):
    """person verilirse yalnızca o kişi, verilmezse herkes (araştırmacı düğmesi)."""
    if person: return train_person(person)
    with SessionLocal() as db:
        people = db.scalars(select(Participant.student_no).distinct().order_by(Participant.student_no)).all()
    results = [train_person(x) for x in people]
    done = [r for r in results if r["trained"]]
    lines = [f"{len(done)} kişinin modeli eğitildi."]
    if done: lines.append(f"Ortalama hata (MAE): {np.mean([r['cv_mae'] for r in done]):.2f}")
    lines += [f"{r['person']}: {r['n']} kayıt, MAE {r['cv_mae']:.2f}" if r["trained"]
              else f"{r['person']}: yetersiz veri ({r['n']}/{MIN_RECORDS} kayıt)" for r in results]
    return {"message": "\n".join(lines), "results": results}

def ensure_model(person):
    """Kişinin güncel modelini döndürür. Dosya silinmişse veya yeni kayıt geldiyse yeniden eğitir."""
    with LOCK, SessionLocal() as db:
        es = person_entries(db, person)
        if len(es) < MIN_RECORDS: return None
        try:
            b = joblib.load(model_path(person))
            if b["ids"] == [e.id for e in es]: return b
        except Exception: pass   # dosya yok veya bozuk
        return fit_and_save(person, es, *matrices(es))

def predict(bundle, m, duration):
    p = bundle["model"].predict([features(m, duration)])[0]
    return {k: round(float(np.clip(v, 0, 10)), 1) for k, v in zip(EMOTIONS, p)}, bundle["version"]
