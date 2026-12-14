"""Export all SQLAlchemy models so Alembic metadata discovers every table."""

from qazmath.db.models.announcements import Announcement, AnnouncementDismissal
from qazmath.db.models.bank import Item, ItemSource, ItemTopic, ItemVariant, ItemVersion, Source, Topic
from qazmath.db.models.builder import Collection, CollectionDownload, CollectionItem
from qazmath.db.models.curriculum import (
    Lesson,
    LessonItem,
    MiniLesson,
    Module,
    Section,
    UserItemCompletion,
    UserLessonProgress,
)
from qazmath.db.models.enums import (
    AdminRole,
    AnswerMode,
    AttemptContext,
    DifficultyLevel,
    ItemKind,
    ItemScope,
    ItemStatus,
    QuizSessionStatus,
    ReviewStatus,
    UiLocale,
)
from qazmath.db.models.exams import ExamAttempt, ExamDraft, ExamFolder, ExamSlot, ExamTemplate
from qazmath.db.models.identity import (
    AdminAuditLog,
    PushSubscription,
    ReminderPromptEvent,
    User,
    UserAchievement,
    UserPageVisit,
)
from qazmath.db.models.learning import Attempt, ItemReport, ReviewQueue, UserTopicMastery
from qazmath.db.models.quizzes import Quiz, QuizItem, QuizParticipant, QuizSession, QuizSessionItem

__all__ = [
    "AdminAuditLog",
    "AdminRole",
    "Announcement",
    "AnnouncementDismissal",
    "AnswerMode",
    "Attempt",
    "AttemptContext",
    "Collection",
    "CollectionDownload",
    "CollectionItem",
    "DifficultyLevel",
    "ExamAttempt",
    "ExamDraft",
    "ExamFolder",
    "ExamSlot",
    "ExamTemplate",
    "Item",
    "ItemKind",
    "ItemReport",
    "ItemScope",
    "ItemSource",
    "ItemStatus",
    "ItemTopic",
    "ItemVariant",
    "ItemVersion",
    "Lesson",
    "LessonItem",
    "MiniLesson",
    "Module",
    "PushSubscription",
    "Quiz",
    "QuizItem",
    "QuizParticipant",
    "QuizSession",
    "QuizSessionItem",
    "QuizSessionStatus",
    "ReminderPromptEvent",
    "ReviewQueue",
    "ReviewStatus",
    "Section",
    "Source",
    "Topic",
    "UiLocale",
    "User",
    "UserAchievement",
    "UserItemCompletion",
    "UserLessonProgress",
    "UserPageVisit",
    "UserTopicMastery",
]
