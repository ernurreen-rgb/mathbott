"""
Routes for users
"""
import asyncio
import logging
from typing import Optional
from fastapi import Depends, HTTPException, Query, Request
from slowapi import Limiter
from database import Database
from dependencies import get_db, require_internal_identity, resolve_authenticated_email
from models.requests import LanguageUpdateRequest, NicknameUpdateRequest
from settings import get_settings
from utils.cache import cache
from utils.timezone import today_almaty
from utils.validation import validate_email

logger = logging.getLogger(__name__)

_ALLOWED_USER_WEB_FIELDS = frozenset(
    {
        "id",
        "email",
        "nickname",
        "language",
        "total_solved",
        "streak",
        "last_streak_date",
        "recent_activity_timestamps",
        "is_admin",
        "achievements",
    }
)


def setup_users_routes(app, db, limiter: Limiter):
    """Setup user routes"""
    
    @app.get("/api/user/web/{email}")
    @limiter.limit("60/minute")
    async def get_user_web(
        request: Request,
        email: str, 
        refresh_achievements: bool = Query(False),
        fields: Optional[str] = Query(None, description="Comma-separated list of fields to include (e.g., 'id,email,nickname')"),
        db: Database = Depends(get_db),
    ):
        """
        Get user statistics for web - creates user if doesn't exist
        
        Returns user progress and achievements.
        """
        authenticated_email = await resolve_authenticated_email(request=request, email=email)
        try:
            normalized_email = validate_email(authenticated_email)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        requested_fields = None
        if fields:
            requested_fields = sorted(
                {f.strip() for f in fields.split(",") if f.strip() in _ALLOWED_USER_WEB_FIELDS}
            )
            fields_key = ",".join(requested_fields) if requested_fields else "minimal"
        else:
            fields_key = "all"
        cache_key = f"user:stats:{normalized_email}:{refresh_achievements}:{fields_key}"
        if not refresh_achievements:
            cached_stats = cache.get(cache_key)
            if cached_stats is not None:
                return cached_stats
        
        user = await db.users.get_user_by_email(normalized_email)
        if not user:
            # Auto-create user for web interface
            admin_email = get_settings().admin_email
            user = await db.users.create_user_by_email(normalized_email, check_admin_email=admin_email)
            logger.info(f"Created new web user: {normalized_email}")
            if admin_email and normalized_email == admin_email.lower():
                logger.info(f"User {normalized_email} created as admin")

        is_admin = bool(user.get("is_admin"))

        field_set = set(requested_fields) if requested_fields is not None else None
        need_achievements = refresh_achievements or field_set is None or "achievements" in field_set
        need_recent_activity = field_set is None or "recent_activity_timestamps" in field_set

        achievements = []
        recent_activity_timestamps = []
        if refresh_achievements:
            try:
                await db.check_and_unlock_achievements(user["id"])
            except Exception as e:
                logger.error(f"Error checking achievements: {e}", exc_info=True)

        if need_achievements and need_recent_activity:
            achievements, recent_activity_timestamps = await asyncio.gather(
                db.achievements.get_user_achievements(user["id"]),
                db.users.get_recent_activity_timestamps(user["id"]),
            )
        elif need_achievements:
            achievements = await db.achievements.get_user_achievements(user["id"])
        elif need_recent_activity:
            recent_activity_timestamps = await db.users.get_recent_activity_timestamps(user["id"])
        
        # Normalize last_streak_date for the frontend (string YYYY-MM-DD or null)
        last_streak_date_value = user.get("last_streak_date")
        try:
            from datetime import date, datetime
            if isinstance(last_streak_date_value, (date, datetime)):
                last_streak_date_value = last_streak_date_value.date().isoformat() if isinstance(last_streak_date_value, datetime) else last_streak_date_value.isoformat()
            elif isinstance(last_streak_date_value, str) and " " in last_streak_date_value:
                # e.g. "2025-12-19 00:00:00" -> "2025-12-19"
                last_streak_date_value = last_streak_date_value.split()[0]
        except Exception:
            pass

        # If streak is already broken (gap >= 2 days in Almaty time), show 0 on web until next solve.
        streak_value = int(user.get("streak", 0) or 0)
        if last_streak_date_value:
            try:
                from datetime import datetime
                last_streak_date_parsed = (
                    datetime.strptime(last_streak_date_value, "%Y-%m-%d").date()
                    if isinstance(last_streak_date_value, str)
                    else last_streak_date_value
                )
                if (today_almaty() - last_streak_date_parsed).days > 1:
                    streak_value = 0
            except Exception:
                # If parsing fails, keep stored streak_value
                pass

        result = {
            "id": user["id"],
            "email": user["email"],
            "nickname": user.get("nickname"),
            "language": user.get("language"),
            "total_solved": user["total_solved"],
            "streak": streak_value,
            "last_streak_date": last_streak_date_value,
            "recent_activity_timestamps": recent_activity_timestamps,
            "is_admin": is_admin,
            "achievements": achievements
        }
        
        # Apply field selection if specified
        if requested_fields is not None:
            field_set = set(requested_fields)
            filtered_result = {k: v for k, v in result.items() if k in field_set}
            # Always include id and email for identification
            filtered_result["id"] = result["id"]
            filtered_result["email"] = result["email"]
            result = filtered_result
        
        # Cache result (TTL 10 seconds as per plan)
        cache.set(cache_key, result, ttl=10)
        return result

    @app.get("/api/user/public/{identifier}")
    @limiter.limit("30/minute")
    async def get_public_user_profile(request: Request, identifier: str):
        """
        Get public user profile by ID (statistics and achievements)
        Does not require authentication; rate limited to slow down profile enumeration
        Returns public data without email and is_admin
        
        **Example Request:**
        ```
        GET /api/user/public/123
        ```
        
        **Example Response:**
        ```json
        {
          "id": 123,
          "nickname": "TestUser",
          "total_solved": 50,
          "streak": 3,
          "last_streak_date": "2024-01-15",
          "achievements": [...]
        }
        ```
        
        **Error Codes:**
        - 200: Success
        - 404: User not found
        - 500: Internal server error
        """
        try:
            user_id = int(identifier)
        except ValueError:
            raise HTTPException(status_code=404, detail="User not found")

        if user_id <= 0:
            raise HTTPException(status_code=404, detail="User not found")

        cache_key = f"user:public:id:{user_id}"
        cached_profile = cache.get(cache_key)
        if cached_profile is not None:
            return cached_profile

        user = await db.users.get_user_by_id(user_id)
        
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        
        # Check and normalize streak (same logic as get_user_web)
        last_streak_date_value = user.get("last_streak_date")
        try:
            from datetime import date, datetime
            if isinstance(last_streak_date_value, (date, datetime)):
                last_streak_date_value = last_streak_date_value.date().isoformat() if isinstance(last_streak_date_value, datetime) else last_streak_date_value.isoformat()
            elif isinstance(last_streak_date_value, str) and " " in last_streak_date_value:
                last_streak_date_value = last_streak_date_value.split()[0]
        except Exception:
            pass
        
        streak_value = int(user.get("streak", 0) or 0)
        if last_streak_date_value:
            try:
                from datetime import date, datetime
                last_streak_date_parsed = (
                    datetime.strptime(last_streak_date_value, "%Y-%m-%d").date()
                    if isinstance(last_streak_date_value, str)
                    else last_streak_date_value
                )
                if (today_almaty() - last_streak_date_parsed).days > 1:
                    streak_value = 0
            except Exception:
                pass
        
        # Get user achievements
        achievements = await db.achievements.get_user_achievements(user["id"])
        recent_activity_timestamps = await db.users.get_recent_activity_timestamps(user["id"])
        
        # Return public profile data (WITHOUT email and is_admin)
        result = {
            "id": user["id"],
            "nickname": user.get("nickname"),
            "total_solved": user["total_solved"],
            "streak": streak_value,
            "last_streak_date": last_streak_date_value,
            "recent_activity_timestamps": recent_activity_timestamps,
            "achievements": achievements
        }
        
        # Cache result (TTL 10 seconds)
        cache.set(cache_key, result, ttl=10)
        return result

    @app.post("/api/user/web/nickname")
    @limiter.limit("5/minute")
    async def update_nickname(
        request: Request,
        nickname_request: NicknameUpdateRequest,
        db: Database = Depends(get_db),
    ):
        """Update user nickname"""
        user = await require_internal_identity(
            request=request,
            email=str(nickname_request.email),
            db=db,
        )
        normalized_email = user["email"]
        await db.users.update_user_nickname(normalized_email, nickname_request.nickname)
        cache.invalidate_pattern(f"user:stats:{normalized_email}")
        return {"success": True}

    @app.post("/api/user/web/language")
    @limiter.limit("20/minute")
    async def update_language(
        request: Request,
        language_request: LanguageUpdateRequest,
        db: Database = Depends(get_db),
    ):
        """Remember the student's interface language so it follows them to other devices."""
        user = await require_internal_identity(
            request=request,
            email=str(language_request.email),
            db=db,
        )
        normalized_email = user["email"]
        await db.users.update_user_language(normalized_email, language_request.language)
        cache.invalidate_pattern(f"user:stats:{normalized_email}")
        return {"success": True}
