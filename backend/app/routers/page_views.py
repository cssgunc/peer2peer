from typing import Annotated

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas.analytics import PageViewInputDTO
from app.security.rate_limit import client_ip, rate_limit
from app.services.page_views import record_page_view

# A fast reader clicking through every public page stays well under this.
PER_IP_LIMIT = 30
PER_IP_WINDOW_SECONDS = 60
# Across everyone, so a script rotating IPs can't flood the table.
GLOBAL_LIMIT = 3000
GLOBAL_WINDOW_SECONDS = 60
GLOBAL_KEY = "all"

router = APIRouter(tags=["analytics"])


@router.post(
    "/pageviews",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[
        Depends(rate_limit("pageviews", PER_IP_LIMIT, PER_IP_WINDOW_SECONDS)),
        Depends(
            rate_limit(
                "pageviews-global",
                GLOBAL_LIMIT,
                GLOBAL_WINDOW_SECONDS,
                key=lambda _request: GLOBAL_KEY,
            )
        ),
    ],
)
def create_page_view(
    payload: PageViewInputDTO, request: Request, db: Annotated[Session, Depends(get_db)]
) -> None:
    # The IP and user agent only feed the daily visitor hash; neither is stored or logged.
    record_page_view(
        db,
        path=payload.path,
        referrer_host=payload.referrer_host,
        ip=client_ip(request),
        user_agent=request.headers.get("user-agent", ""),
    )
    db.commit()
