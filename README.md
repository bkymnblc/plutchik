# Plutchik Duygu Çarkı – Çizim Tabanlı Veri Toplama

## Çalıştırma
Backend:  `cd backend && pip install -r requirements.txt && JWT_SECRET=... RESEARCHER_PASS=... uvicorn app.main:app --reload`
Frontend: `cd frontend && npm i && npm run dev`  (API adresi: `VITE_API=http://host:8000/api`)
Üretimde `DATABASE_URL=postgresql+psycopg://...` kullanın.

## Akış
1. Giriş: 4 haneli no + zorunlu onay -> JWT.
2. Çizim (30-180 sn, sunucu da doğrular) -> `POST /api/entries` -> OpenCV metrikleri hesaplanıp kaydedilir.
3. 8 duygu x 1-9 puan -> `POST /api/entries/{id}/emotions`. 10. gün tamamlanınca model arka planda eğitilir.
4. Sonrasında `POST /api/predict` ile yalnızca çizimden tahmin.
5. Araştırmacı: `/api/researcher/*` (ilerleme, filtreli kayıt, çizim, CSV/XLSX, manuel eğitim).

## Plutchik renk eşlemesi (vision.py, HSV eşikleri pilot veriyle kalibre edin)
sarı=Neşe, açık yeşil=Güven, koyu yeşil=Korku, açık mavi=Şaşkınlık, mavi=Üzüntü, mor=İğrenme, kırmızı=Öfke, turuncu=Beklenti; siyah/gri nötr.

## Bilimsel / etik notlar
- Model, katılımcılar arası (GroupKFold) çapraz doğrulamayla raporlanır; panelde gösterilen tahminler out-of-fold'dur.
- Az katılımcıyla model zayıf kalır; MAE'yi (`/researcher/train` çıktısı) mutlaka raporlayın.
- Okul öğrencileri reşit değilse veli onayı ve etik kurul izni gerekir; 4 haneli no bir takma kimliktir, eşleştirme tablosunu sistem dışında tutun. Yüklenen çizimleri şifreli diskte saklayın.

## Katılımcıların kendi telefonundan kullanımı
Uygulama tek adresten yayınlanır (arayüz + API). Dockerfile'ı Render/Railway gibi bir barındırmaya verin; çıkan https adresini katılımcılara gönderin.

## 20 günlük akış
- Giriş: 4 haneli no + sınıf (9-12) + onay.
- Gün 1-10 (veri): çizim + 8 duygu puanı. 10. gün bitince model eğitilir.
- Gün 11-20 (geri bildirim): çizim -> yapay zekâ 8 duyguyu tahmin eder -> katılımcı her duygu için tahmini değerlendirir (-2..+2) ve genel doğruluğu 1-9 puanlar.
- 20. gün sonunda katılımcının verisi tamamlanmış sayılır.
- Eski (10 günlük) şemayla çalışan veritabanı ilk açılışta bir kereliğine sıfırlanır.

## Katılımcı kodu
Kod = 4 rakam + `a`, `b` veya `c` (örn. `1453a`). Harf, günün üç ölçümünden birini belirtir; her kodun kendi 20 günlük süreci vardır, günde bir kayıt yapılır.
Dışa aktarmada `school_no` tam kodu, `student_no` 4 haneli numarayı, `slot` harfi verir. Girişte sınıf (9-12) ve yaş (10-30, yalnızca rakam) istenir.
Eski şemayla çalışan veritabanı ilk açılışta bir kereliğine sıfırlanır.

## Güncelleme
Yaş için sınır yok (yalnızca rakam). 8 duygu 0-10 arası puanlanır (0 = hiç, 10 = çok yoğun); yapay zekâ tahmini de 0-10'dur. Geri bildirimdeki genel doğruluk puanı 1-9 kalır.
