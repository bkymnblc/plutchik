"""Geri bildirim aşamasından doğruluk analizi: kişi, saat (a=Sabah, b=Öğle, c=Akşam), yaş grubu, sınıf, duygu."""
import pandas as pd
from .models import EMOTIONS

SLOT = {"a": "Sabah", "b": "Öğle", "c": "Akşam"}
EMO_TR = {"joy": "Neşe", "trust": "Güven", "fear": "Korku", "surprise": "Şaşkınlık",
          "sadness": "Üzüntü", "disgust": "İğrenme", "anger": "Öfke", "anticipation": "Beklenti"}
AGE_ORDER = ["13 ve altı", "14-15", "16-17", "18+", "Bilinmiyor"]
GRADE_ORDER = ["9. sınıf", "10. sınıf", "11. sınıf", "12. sınıf", "Diğer", "Bilinmiyor"]
ORDER = {"Yaş grubu": AGE_ORDER, "Saat": list(SLOT.values()), "Sınıf": GRADE_ORDER}
MIN_PEOPLE = 5
MAE = "Model hatası (MAE, 0-10)"
NOTE = ("Tam doğru %: katılımcı tahmin için ✓ (doğru) dedi. Yakın doğru %: ✓ veya biraz düşük/biraz yüksek dedi (sapma −1, 0, +1). "
        "Genel doğruluk: katılımcının verdiği 1-9 puanın ortalaması. Ort. sapma: + ise tahmin fazla, − ise az. "
        "Model hatası: modelin ilk 14 gündeki gerçek puanlara göre ortalama hatası (düşük = iyi). "
        "Az katılımcılı gruplarda farklar şansa bağlı olabilir.")

def grade_label(g):
    if g is None or pd.isna(g): return "Bilinmiyor"
    return "Diğer" if int(g) == 0 else f"{int(g)}. sınıf"

def age_group(a):
    if a is None or pd.isna(a): return "Bilinmiyor"
    a = int(a)
    return "13 ve altı" if a <= 13 else "14-15" if a <= 15 else "16-17" if a <= 17 else "18+"

def _base(r):
    return {"entry": r["entry_id"], "Kişi": r["student_no"], "_p": r["student_no"], "Saat": SLOT.get(r["slot"], r["slot"]),
            "Sınıf": grade_label(r["grade"]), "Yaş": r["age"], "Yaş grubu": age_group(r["age"]), "Grup": "Tüm katılımcılar"}

def _feedback(rows):
    recs = []
    for r in rows:
        for k in EMOTIONS:
            if r.get("fb_" + k) is not None:
                recs.append({**_base(r), "Duygu": EMO_TR[k], "sapma": r["fb_" + k], "genel": r["fb_overall"]})
    return pd.DataFrame(recs)

def _errors(rows):   # 1-14. gün: gerçek puan ile (çapraz doğrulamalı) model tahmini arasındaki fark
    recs = []
    for r in rows:
        for k in EMOTIONS:
            if r.get(k) is not None and r.get("ai_" + k) is not None:
                recs.append({**_base(r), "Duygu": EMO_TR[k], "hata": abs(r[k] - r["ai_" + k])})
    return pd.DataFrame(recs)

def _sort(df, by):
    return df.sort_values(by, key=lambda c: c.map({v: i for i, v in enumerate(ORDER[c.name])}) if c.name in ORDER else c)

def _sum(fb, err, by):
    out = fb.groupby(by, dropna=False).agg(**{
        "Kişi sayısı": ("_p", "nunique"), "Kayıt": ("entry", "nunique"),
        "Tam doğru %": ("sapma", lambda s: 100 * (s == 0).mean()),
        "Yakın doğru %": ("sapma", lambda s: 100 * (s.abs() <= 1).mean()),
        "Genel doğruluk (1-9)": ("genel", "mean"), "Ort. sapma": ("sapma", "mean")}).reset_index()
    if len(err):
        out = out.merge(err.groupby(by, dropna=False)["hata"].mean().rename(MAE).reset_index(), on=by, how="left")
    else:
        out[MAE] = None
    out["Güvenilirlik"] = out["Kişi sayısı"].map(lambda n: "Az veri (<5 kişi)" if n < MIN_PEOPLE else "")
    out = _sort(out, by).round(1)
    out["Ort. sapma"] = out["Ort. sapma"] + 0.0   # -0.0 görünmesin
    return out

def _person_slot(fb, err):
    s = _sum(fb, err, ["Kişi", "Saat"]); tot = _sum(fb, err, ["Kişi"]).set_index("Kişi")
    attrs = fb.groupby("Kişi").agg(**{"Sınıf": ("Sınıf", "first"), "Yaş": ("Yaş", "first"), "Yaş grubu": ("Yaş grubu", "first")})
    rows = []
    for kisi, a in attrs.iterrows():
        r = {"Kişi": kisi, "Sınıf": a["Sınıf"], "Yaş": a["Yaş"], "Yaş grubu": a["Yaş grubu"]}
        for slot in SLOT.values():
            x = s[(s["Kişi"] == kisi) & (s["Saat"] == slot)]
            r[f"{slot} yakın %"] = x["Yakın doğru %"].iloc[0] if len(x) else None
            r[f"{slot} tam %"] = x["Tam doğru %"].iloc[0] if len(x) else None
            r[f"{slot} kayıt"] = x["Kayıt"].iloc[0] if len(x) else None
        t = tot.loc[kisi]
        r.update({"Toplam yakın %": t["Yakın doğru %"], "Toplam tam %": t["Tam doğru %"],
                  "Genel doğruluk (1-9)": t["Genel doğruluk (1-9)"], MAE: t[MAE]})
        rows.append(r)
    return pd.DataFrame(rows).round(1)

def build(fb_rows, collect_rows):
    fb = _feedback(fb_rows)
    if fb.empty: return []
    err = _errors(collect_rows)
    T = lambda sheet, title, by: {"sheet": sheet, "title": title, "df": _sum(fb, err, by)}
    return [T("Genel", "Genel özet", ["Grup"]),
            T("Yaş grubu", "Yaş grubuna göre doğruluk", ["Yaş grubu"]),
            T("Sınıf", "Sınıfa göre doğruluk", ["Sınıf"]),
            T("Saat", "Saate göre doğruluk (Sabah / Öğle / Akşam)", ["Saat"]),
            T("Yaş x Saat", "Yaş grubu ve saate göre doğruluk", ["Yaş grubu", "Saat"]),
            T("Sınıf x Saat", "Sınıf ve saate göre doğruluk", ["Sınıf", "Saat"]),
            T("Duygu", "Duyguya göre doğruluk", ["Duygu"]),
            {"sheet": "Kişi x Saat", "title": "Kişi başına doğruluk (saat bazında)", "df": _person_slot(fb, err)}]
