"""Import every model here so metadata includes all tables."""

from app.models.account import Account, AccountRole, AuthSession
from app.models.audit import AuditLog
from app.models.content_block import ContentBlock
from app.models.faq import Faq
from app.models.feedback import FeedbackSubmission
from app.models.fit_guide import Fit, FitGuideItem
from app.models.hours import HoursException, WeeklyHours
from app.models.messaging import (
    Channel,
    ClosedBy,
    Conversation,
    ConversationIntakeTopic,
    ConversationStatus,
    DeliveryStatus,
    Message,
    MessageSender,
    Texter,
)
from app.models.page_view import PageView
from app.models.report import (
    ConversationReport,
    ConversationReportResource,
    ConversationReportTopic,
    ExitSurvey,
    ReportOption,
    ReportOptionKind,
    SurveyFeeling,
    SurveyUseAgain,
)
from app.models.resource import Resource, ResourceTag, ResourceTagLink
from app.models.shift import Shift, ShiftEndReason
from app.models.site_setting import SiteSetting
from app.models.statistic import Statistic

__all__ = [
    "Faq",
    "Statistic",
    "Account",
    "AccountRole",
    "AuthSession",
    "AuditLog",
    "Channel",
    "ClosedBy",
    "ContentBlock",
    "Conversation",
    "ConversationStatus",
    "DeliveryStatus",
    "ConversationIntakeTopic",
    "ExitSurvey",
    "SurveyFeeling",
    "SurveyUseAgain",
    "ConversationReportResource",
    "FeedbackSubmission",
    "Fit",
    "FitGuideItem",
    "HoursException",
    "Message",
    "PageView",
    "MessageSender",
    "Resource",
    "ResourceTag",
    "ResourceTagLink",
    "SiteSetting",
    "Shift",
    "ShiftEndReason",
    "Texter",
    "WeeklyHours",
    "ConversationReport",
    "ConversationReportTopic",
    "ReportOption",
    "ReportOptionKind",
]
