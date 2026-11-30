"""Çizimden 3 metrik: renk türü (Plutchik karşılığı), renk oranları, doluluk oranı."""
import cv2, numpy as np

CATEGORIES = ["black", "gray", "anger", "anticipation", "joy", "trust", "fear", "surprise", "sadness", "disgust"]
COLOR_NAMES = {"black": "siyah", "gray": "gri", "anger": "kırmızı", "anticipation": "turuncu", "joy": "sarı",
               "trust": "açık yeşil", "fear": "koyu yeşil", "surprise": "açık mavi", "sadness": "mavi", "disgust": "mor"}

def analyze(png: bytes) -> dict:
    img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_UNCHANGED)
    if img is None: raise ValueError("geçersiz görüntü")
    if img.ndim == 3 and img.shape[2] == 4:      # tuval şeffaf arka planlı PNG: alpha = boyalı alan
        painted = img[:, :, 3] > 127
        bgr = img[:, :, :3]
    else:                                         # beyaz arka planlı görüntü
        bgr = img if img.ndim == 3 else cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
        painted = bgr.min(axis=2) < 240
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    h, s, v = hsv[..., 0] * 2.0, hsv[..., 1] / 255.0, hsv[..., 2] / 255.0
    conds = [v < .2, s < .15, (h >= 345) | (h < 15), h < 40, h < 70, (h < 170) & (v >= .6), h < 170, h < 210, h < 260]
    idx = np.select(conds, list(range(9)), default=9)   # varsayılan: mor (iğrenme)
    n = int(painted.sum())
    counts = np.bincount(idx[painted], minlength=10)
    ratios = {c: round(100 * float(counts[i]) / n, 2) if n else 0.0 for i, c in enumerate(CATEGORIES)}
    dominant = [{"color": COLOR_NAMES[c], "emotion": c if c not in ("black", "gray") else None, "pct": p}
                for c, p in sorted(ratios.items(), key=lambda x: -x[1]) if p >= 5]
    fill = n / painted.size
    return {"fill_ratio": round(fill, 4), "empty_ratio": round(1 - fill, 4),
            "dominant_colors": dominant, "color_ratios": ratios}
