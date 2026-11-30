import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Index, LargeBinary, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

# The only public pages we count (TDD 4.6.9). /text-us, /portal, and /dev are never sent.
TRACKED_PATHS = ("/", "/about", "/contact", "/faq", "/resources")
REFERRER_HOST_MAX_LENGTH = 253
VISITOR_HASH_BYTES = 16


class PageView(Base):
    """One public page view, for cookieless website analytics (TDD 4.6.9).

    `visitor_hash` is keyed with a random salt that lives only in memory and is replaced at
    local midnight, so it can't be reversed to an IP or linked across days. Never add the IP,
    the user agent, or anything else that could identify a visitor.
    """

    __tablename__ = "page_views"
    __table_args__ = (
        CheckConstraint(
            "path IN (" + ", ".join(f"'{path}'" for path in TRACKED_PATHS) + ")",
            name="ck_page_views_path",
        ),
        Index("ix_page_views_viewed_at", "viewed_at"),
    )

    # UUIDv4 rather than v7, so the id doesn't repeat the timestamp at millisecond precision.
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    path: Mapped[str] = mapped_column(String(16))
    # Set only on the first view of a page load, and only for another site.
    referrer_host: Mapped[str | None] = mapped_column(String(REFERRER_HOST_MAX_LENGTH))
    visitor_hash: Mapped[bytes] = mapped_column(LargeBinary(VISITOR_HASH_BYTES))
    viewed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
