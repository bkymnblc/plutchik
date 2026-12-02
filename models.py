"""İlişkisel şema: Participant 1-N DailyEntry; DailyEntry 1-1 DrawingMetric, 1-1 EmotionScore, 1-N AIPrediction."""
import os, re, datetime as dt
from sqlalchemy import create_engine, inspect, text, ForeignKey, SmallInteger, Float, String, JSON, LargeBinary, UniqueConstraint, CheckConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker, deferred

COLLECT_DAYS, TOTAL_DAYS = 14, 21   # 1-14: veri toplama (eğitim), 15-21: yapay zekâ tahmini + geri bildirim
EMOTIONS = ["joy", "trust", "fear", "surprise", "sadness", "disgust", "anger", "anticipation"]
_url = os.getenv("DATABASE_URL", "sqlite:///plutchik.db")  # üretimde PostgreSQL
if _url.startswith("postgres://"): _url = _url.replace("postgres://", "postgresql+psycopg://", 1)
elif _url.startswith("postgresql://"): _url = _url.replace("postgresql://", "postgresql+psycopg://", 1)
engine = create_engine(_url)
SessionLocal = sessionmaker(engine)
now = lambda: dt.datetime.utcnow()

class Base(DeclarativeBase): pass

class Participant(Base):
    __tablename__ = "participants"
    id: Mapped[int] = mapped_column(primary_key=True)
    school_no: Mapped[str] = mapped_column(String(5), unique=True, index=True)  # katılımcı kodu: 4 rakam + a/b/c (örn. 1453a)
    student_no: Mapped[str] = mapped_column(String(4), index=True)             # kodun 4 haneli okul numarası kısmı
    slot: Mapped[str] = mapped_column(String(1))                               # kodun harfi: a, b veya c (günde 3 ölçüm)
    age: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    grade: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)  # sınıf: 9-12, 0 = Diğer
    __table_args__ = (CheckConstraint("grade = 0 OR grade BETWEEN 9 AND 12"), CheckConstraint("slot IN ('a','b','c')"))
    consent_at: Mapped[dt.datetime]
    created_at: Mapped[dt.datetime] = mapped_column(default=now)
    entries: Mapped[list["DailyEntry"]] = relationship(back_populates="participant")

class DailyEntry(Base):
    __tablename__ = "daily_entries"
    id: Mapped[int] = mapped_column(primary_key=True)
    participant_id: Mapped[int] = mapped_column(ForeignKey("participants.id"), index=True)
    day_no: Mapped[int] = mapped_column(SmallInteger)
    duration_sec: Mapped[int] = mapped_column(SmallInteger)
    image: Mapped[bytes] = deferred(mapped_column(LargeBinary, default=b""))  # çizim PNG'si veritabanında (disk silinse de kaybolmaz)
    completed: Mapped[bool] = mapped_column(default=False)  # duygu puanları da girilince True
    created_at: Mapped[dt.datetime] = mapped_column(default=now)
    __table_args__ = (UniqueConstraint("participant_id", "day_no"),
                      CheckConstraint("day_no BETWEEN 1 AND 21"),
                      CheckConstraint("duration_sec BETWEEN 30 AND 180"))
    participant: Mapped[Participant] = relationship(back_populates="entries")
    metric: Mapped["DrawingMetric"] = relationship(cascade="all, delete-orphan", uselist=False)
    scores: Mapped["EmotionScore"] = relationship(cascade="all, delete-orphan", uselist=False)
    feedback: Mapped["EmotionFeedback"] = relationship(cascade="all, delete-orphan", uselist=False)
    predictions: Mapped[list["AIPrediction"]] = relationship(cascade="all, delete-orphan", order_by="AIPrediction.id")

class DrawingMetric(Base):
    __tablename__ = "drawing_metrics"
    entry_id: Mapped[int] = mapped_column(ForeignKey("daily_entries.id"), primary_key=True)
    fill_ratio: Mapped[float]            # boyalı piksel / tüm tuval (0-1)
    empty_ratio: Mapped[float]
    dominant_colors: Mapped[list] = mapped_column(JSON)  # [{color, emotion, pct}]
    color_ratios: Mapped[dict] = mapped_column(JSON)     # {kategori: yüzde}

class EmotionScore(Base):
    __tablename__ = "emotion_scores"
    entry_id: Mapped[int] = mapped_column(ForeignKey("daily_entries.id"), primary_key=True)
    joy: Mapped[int] = mapped_column(SmallInteger)
    trust: Mapped[int] = mapped_column(SmallInteger)
    fear: Mapped[int] = mapped_column(SmallInteger)
    surprise: Mapped[int] = mapped_column(SmallInteger)
    sadness: Mapped[int] = mapped_column(SmallInteger)
    disgust: Mapped[int] = mapped_column(SmallInteger)
    anger: Mapped[int] = mapped_column(SmallInteger)
    anticipation: Mapped[int] = mapped_column(SmallInteger)
    __table_args__ = tuple(CheckConstraint(f"{k} BETWEEN 0 AND 10") for k in EMOTIONS)

class AIPrediction(Base):
    __tablename__ = "ai_predictions"
    id: Mapped[int] = mapped_column(primary_key=True)
    entry_id: Mapped[int] = mapped_column(ForeignKey("daily_entries.id"), index=True)
    model_version: Mapped[str] = mapped_column(String(20))
    created_at: Mapped[dt.datetime] = mapped_column(default=now)
    joy: Mapped[float] = mapped_column(Float)
    trust: Mapped[float] = mapped_column(Float)
    fear: Mapped[float] = mapped_column(Float)
    surprise: Mapped[float] = mapped_column(Float)
    sadness: Mapped[float] = mapped_column(Float)
    disgust: Mapped[float] = mapped_column(Float)
    anger: Mapped[float] = mapped_column(Float)
    anticipation: Mapped[float] = mapped_column(Float)

class EmotionFeedback(Base):   # 11-20. gün: katılımcının yapay zekâ tahminine geri bildirimi
    __tablename__ = "emotion_feedback"
    entry_id: Mapped[int] = mapped_column(ForeignKey("daily_entries.id"), primary_key=True)
    overall: Mapped[int] = mapped_column(SmallInteger)   # genel doğruluk 1-9
    offsets: Mapped[dict] = mapped_column(JSON)          # {duygu: -2..+2}  (-2 tahmin çok düşük ... +2 çok yüksek)
    __table_args__ = (CheckConstraint("overall BETWEEN 1 AND 9"),)

class Certificate(Base):   # 21 günü (a, b, c) tamamlayan öğrencinin teşekkür belgesi
    __tablename__ = "certificates"
    id: Mapped[int] = mapped_column(primary_key=True)
    student_no: Mapped[str] = mapped_column(String(4), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(80))
    number: Mapped[str] = mapped_column(String(10))
    grade: Mapped[int] = mapped_column(SmallInteger)
    section: Mapped[str] = mapped_column(String(10))   # şube
    issued_at: Mapped[dt.datetime] = mapped_column(default=now)

def init_db():
    insp = inspect(engine)
    if insp.has_table("participants"):
        if "age" not in [c["name"] for c in insp.get_columns("participants")]:
            Base.metadata.drop_all(engine)   # çok eski şema: sıfırlanır
        elif engine.dialect.name == "postgresql":   # eski kısıtlamaları kaldır; veri silinmez
            old = {"participants": lambda t: re.search(r"\bage\b", t) or (re.search(r"\bgrade\b", t) and "grade = 0" not in t),
                   "emotion_scores": lambda t: re.search(r"<= 9\b", t),
                   "daily_entries": lambda t: re.search(r"<= 20\b", t)}
            for tbl, bad in old.items():
                for ck in insp.get_check_constraints(tbl):
                    if ck.get("name") and bad(ck.get("sqltext") or ""):
                        with engine.begin() as c: c.execute(text(f'ALTER TABLE {tbl} DROP CONSTRAINT "{ck["name"]}"'))
    Base.metadata.create_all(engine)
