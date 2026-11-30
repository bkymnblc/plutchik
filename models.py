"""İlişkisel şema: Participant 1-N DailyEntry; DailyEntry 1-1 DrawingMetric, 1-1 EmotionScore, 1-N AIPrediction."""
import os, datetime as dt
from sqlalchemy import create_engine, inspect, ForeignKey, SmallInteger, Float, String, JSON, LargeBinary, UniqueConstraint, CheckConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker, deferred

COLLECT_DAYS, TOTAL_DAYS = 10, 20   # 1-10: veri toplama, 11-20: yapay zekâ tahmini + geri bildirim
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
    school_no: Mapped[str] = mapped_column(String(4), unique=True, index=True)
    grade: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)  # sınıf: 9-12
    __table_args__ = (CheckConstraint("grade BETWEEN 9 AND 12"),)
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
                      CheckConstraint("day_no BETWEEN 1 AND 20"),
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
    __table_args__ = tuple(CheckConstraint(f"{k} BETWEEN 1 AND 9") for k in EMOTIONS)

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

def init_db():
    insp = inspect(engine)
    if insp.has_table("participants") and "grade" not in [c["name"] for c in insp.get_columns("participants")]:
        Base.metadata.drop_all(engine)   # eski (10 günlük) şema: bir kereliğine sıfırlanır
    Base.metadata.create_all(engine)
