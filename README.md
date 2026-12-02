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

## 14 + 7 günlük akış ve doğruluk analizi
- Gün 1-14: veri toplama (kişiye özel modelin eğitimi). Gün 15-21: yapay zekâ tahmini + katılımcı geri bildirimi.
- Harfler: a = Sabah, b = Öğle, c = Akşam (varsayım; kodda `analysis.py` içindeki SLOT sözlüğünden değiştirilir).
- Araştırmacı panelinde "Doğruluk analizi": genel, yaş grubu (13 ve altı, 14-15, 16-17, 18+), sınıf, saat, yaş x saat, sınıf x saat, duygu ve kişi x saat tabloları; "Analizi Excel indir" ile çok sayfalı Excel.
- Tam doğru % = geri bildirimde ✓ oranı; Yakın doğru % = sapması -1, 0, +1 olanların oranı.
- Eski veritabanında gün sınırı (20) kısıtlaması Postgres'te veri silinmeden kaldırılır.

## Tamamlama ve teşekkür belgesi
- Aynı okul numarasının a, b ve c kodlarının üçü de 21 günü bitirince katılımcı "Tamamlama belgemi hazırla" ile ad soyad, okul numarası, sınıf ve şube girer; önizleme anında görünür, PDF veya PNG olarak indirilir.
- Belge bilgileri `certificates` tablosunda saklanır; araştırmacı panelinde "Okul numarası bazında tamamlanma ve belgeler" bölümünde görünür.
- Hazırlayanlar: Ece ŞENTUNA, Baki Eymen BALCI (`certificate.js` içindeki PREPARERS).
- Dikkat: ad soyad kişisel veridir; araştırma verisi dışa aktarmalarına (CSV/Excel/analiz) eklenmez.

## Belgedeki görseller
- `logo.jpg`: proje logosu (hazır). Belgede sol üstte, yuvarlak kesilmiş olarak görünür.
- `ataturk.jpg` (veya .png): Atatürk fotoğrafı. Belgede sağ üstte görünür.
- `imza.png` (veya .jpg): Atatürk imzası (mümkünse şeffaf arka planlı PNG). Fotoğrafın altında görünür.
- Bu iki dosya depoya eklenmedikçe ilgili alan belgede boş kalır. Dosyaları GitHub'da depo ana dizinine, bu adlarla yüklemek yeterlidir; Dockerfile kurulum sırasında otomatik alır.

## Sınıf
Sınıf seçenekleri: 9., 10., 11., 12. ve Diğer. Veritabanı ve dışa aktarmada Diğer = 0 olarak saklanır; analiz tablolarında "Diğer" yazar.
