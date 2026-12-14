"""
Trial tests роуты (публичные)
"""
import asyncio
import json
import logging
import re
import weakref
from typing import Optional
from fastapi import FastAPI, HTTPException, Query, Body, Depends, Request
from slowapi import Limiter

from dependencies import get_db, optional_internal_identity, require_internal_identity
from database import Database
from utils.cache import cache
from utils.public_payload import public_options, public_review_answers, public_subquestions, task_review_snapshot
from utils.learning_progress import build_completion_identity
from utils.trial_test_topic import normalize_difficulty
from utils.validation import get_mcq_answer_count, grade_task_answer, normalize_answer_mode

logger = logging.getLogger(__name__)
_trial_test_write_locks: "weakref.WeakValueDictionary[tuple[int, int], asyncio.Lock]" = weakref.WeakValueDictionary()


def _get_trial_test_write_lock(user_id: int, test_id: int) -> asyncio.Lock:
    """Serialize writes per user/test pair within this process without leaking memory."""
    key = (int(user_id), int(test_id))
    lock = _trial_test_write_locks.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _trial_test_write_locks[key] = lock
    return lock


def _answer_to_string(value) -> str:
    if isinstance(value, (list, dict)):
        return json.dumps(value, ensure_ascii=False)
    return "" if value is None else str(value)


def _has_meaningful_trial_answer(user_answer: str) -> bool:
    """Return True only when the student actually supplied a non-empty answer."""
    cleaned = (user_answer or "").strip()
    if not cleaned:
        return False
    if cleaned.startswith("["):
        try:
            parsed = json.loads(cleaned)
            if isinstance(parsed, list):
                return any(item is not None and str(item).strip() != "" for item in parsed)
        except (ValueError, TypeError):
            pass
    return True


def setup_trial_tests_routes(app: FastAPI, db: Database, limiter: Limiter):
    """Настроить trial tests роуты"""

    @app.get("/api/trial-tests/folders")
    async def get_trial_test_folders(db: Database = Depends(get_db)):
        cache_key = "trial_tests:folders:public"
        cached = cache.get(cache_key)
        if cached is not None:
            return cached
        folders = await db.trial_tests.get_trial_test_folders(include_hidden=False)
        cache.set(cache_key, folders, ttl=120)
        return folders
    
    @app.get("/api/trial-tests")
    async def get_trial_tests(
        email: Optional[str] = Query(None),
        attempted_only: Optional[bool] = Query(False),
        category: Optional[str] = Query(None),
        folder_id: Optional[int] = Query(None, gt=0),
        current_user: Optional[dict] = Depends(optional_internal_identity),
        db: Database = Depends(get_db)
    ):
        """Get all visible trial tests, or attempted tests (including hidden) when attempted_only=true"""
        try:
            if attempted_only:
                if not current_user:
                    raise HTTPException(status_code=401, detail="Authenticated user identity is required.")
                results = await db.trial_tests.get_user_trial_test_results(current_user["id"], trial_test_id=None)
                attempted_ids = {r["trial_test_id"] for r in results}
                if not attempted_ids:
                    return []
                all_tests = await db.trial_tests.get_trial_tests(category=category, folder_id=folder_id, include_hidden=True)
                return [t for t in all_tests if t.get("id") in attempted_ids]
            cat_key = (category or "").strip().lower()
            cache_key = f"trial_tests:list:public:{folder_id or ''}:{cat_key}"
            cached = cache.get(cache_key)
            if cached is not None:
                return cached
            tests = await db.trial_tests.get_trial_tests(category=category, folder_id=folder_id, include_hidden=False)
            cache.set(cache_key, tests, ttl=120)
            return tests
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error getting trial tests: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.get("/api/trial-tests/categories")
    async def get_trial_test_categories(db: Database = Depends(get_db)):
        """Return list of categories (folders) with visible test counts."""
        try:
            cache_key = "trial_tests:categories:public"
            cached = cache.get(cache_key)
            if cached is not None:
                return cached
            categories = await db.trial_tests.get_trial_test_categories(include_hidden=False)
            cache.set(cache_key, categories, ttl=120)
            return categories
        except Exception as e:
            logger.error(f"Error getting trial test categories: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.get("/api/trial-tests/drafts")
    async def get_trial_test_draft_ids(
        email: Optional[str] = Query(None),
        current_user: dict = Depends(require_internal_identity),
        db: Database = Depends(get_db)
    ):
        """Return list of trial_test_id for which the user has a draft (for «Продолжить» on list page)."""
        try:
            test_ids = await db.trial_tests.get_user_trial_test_draft_ids(current_user["id"])
            return {"test_ids": test_ids}
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error getting trial test draft ids: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.get("/api/trial-tests/{test_id}")
    async def get_trial_test_details(
        test_id: int,
        email: Optional[str] = Query(None),
        current_user: Optional[dict] = Depends(optional_internal_identity),
        db: Database = Depends(get_db)
    ):
        """Get trial test details with tasks (without correct answers)"""
        try:
            test = await db.trial_tests.get_trial_test_by_id(test_id)
            if not test:
                raise HTTPException(status_code=404, detail="Trial test not found")
            if test.get("is_hidden") and not (current_user and current_user.get("is_admin")):
                raise HTTPException(status_code=404, detail="Trial test not found")
            
            if not isinstance(test, dict):
                test = dict(test) if hasattr(test, '__iter__') else {}
            
            tasks = await db.trial_tests.get_trial_test_tasks(test_id)
            if tasks is None:
                tasks = []
            
            tasks_data = []
            for t in tasks:
                try:
                    if not isinstance(t, dict):
                        t = dict(t) if hasattr(t, '__iter__') else {}
                    
                    options = None
                    if t.get("options"):
                        try:
                            options_value = t["options"]
                            if isinstance(options_value, str):
                                options = json.loads(options_value)
                            elif isinstance(options_value, list):
                                options = options_value
                        except Exception:
                            options = None

                    subquestions = None
                    if t.get("subquestions"):
                        try:
                            subq_value = t["subquestions"]
                            if isinstance(subq_value, str):
                                subquestions = json.loads(subq_value)
                            elif isinstance(subq_value, list):
                                subquestions = subq_value
                        except Exception:
                            subquestions = None
                    
                    raw_topic = t.get("topic")
                    topic = raw_topic.strip() if isinstance(raw_topic, str) and raw_topic.strip() else None
                    difficulty = normalize_difficulty(t.get("bank_difficulty") or t.get("difficulty"))

                    tasks_data.append({
                        "id": t.get("id"),
                        "text": t.get("text", ""),
                        "question_type": t.get("question_type", "input"),
                        "answer_mode": normalize_answer_mode(t.get("answer_mode"), t.get("question_type")),
                        "correct_count": (
                            get_mcq_answer_count(t.get("answer"))
                            if (t.get("question_type") or "input") in {"mcq", "mcq6", "context"}
                            else 1
                        ),
                        "text_scale": t.get("text_scale", "md"),
                        "options": public_options(options),
                        "subquestions": public_subquestions(subquestions),
                        "image_filename": t.get("image_filename"),
                        "sort_order": t.get("sort_order", 0),
                        "topic": topic,
                        "difficulty": difficulty,
                    })
                except Exception as e:
                    logger.error(f"Error formatting task: {e}", exc_info=True)
                    continue
            
            return {
                "id": test.get("id"),
                "title": test.get("title", ""),
                "description": test.get("description"),
                "expected_tasks_count": test.get("expected_tasks_count", 40),
                "created_at": test.get("created_at"),
                "tasks": tasks_data
            }
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error getting trial test details: {e}", exc_info=True)
            import traceback
            logger.error(f"Traceback: {traceback.format_exc()}")
            raise HTTPException(status_code=500, detail="Internal server error")
    
    @app.post("/api/trial-tests/{test_id}/submit")
    @limiter.limit("20/minute")
    async def submit_trial_test(
        request: Request,
        test_id: int,
        payload: dict = Body(...),
        db: Database = Depends(get_db)
    ):
        """Submit trial test answers and get results"""
        try:
            raw_email = payload.get("email")
            answers = payload.get("answers", {})
            if not isinstance(answers, dict):
                raise HTTPException(status_code=400, detail="answers must be an object")
            attempt_id = payload.get("attempt_id")
            if attempt_id is not None and (
                not isinstance(attempt_id, str)
                or re.fullmatch(r"[A-Za-z0-9_-]{1,64}", attempt_id) is None
            ):
                raise HTTPException(status_code=400, detail="Invalid attempt_id")

            user = await require_internal_identity(
                request=request,
                email=raw_email if isinstance(raw_email, str) else None,
                db=db,
            )
            user_email = user["email"]
            
            test = await db.trial_tests.get_trial_test_by_id(test_id)
            if not test:
                raise HTTPException(status_code=404, detail="Trial test not found")
            if test.get("is_hidden") and not user.get("is_admin"):
                raise HTTPException(status_code=404, detail="Trial test not found")

            tasks = await db.trial_tests.get_trial_test_tasks(test_id)
            if not tasks:
                raise HTTPException(status_code=404, detail="No tasks found in trial test")
            
            async with _get_trial_test_write_lock(user["id"], test_id):
                results = {}
                score = 0
                total = 0
                had_any_correct = False

                for task in tasks:
                    task_id = task["id"]
                    user_answer = _answer_to_string(
                        answers.get(str(task_id), answers.get(int(task_id), ""))
                    ).strip()
                    has_answer = _has_meaningful_trial_answer(user_answer)

                    earned_score, max_score = grade_task_answer(task, user_answer)
                    is_correct = earned_score >= max_score and max_score > 0

                    score += earned_score
                    total += max_score
                    if earned_score > 0:
                        had_any_correct = True

                    # Only reveal correct_answer for tasks the student actually attempted,
                    # so submitting an empty test never leaks all 40 answer keys.
                    results[int(task_id)] = {
                        "answer": user_answer,
                        "correct": is_correct,
                        "score": earned_score,
                        "max_score": max_score,
                        "correct_answer": task.get("answer") if has_answer else None,
                        "task": task_review_snapshot(task)
                    }

                percentage = (score / total * 100) if total > 0 else 0.0

                answers_for_db = {int(k): v for k, v in results.items()}
                completions = []
                for task in tasks:
                    task_result = results.get(int(task["id"])) or {}
                    if not task_result.get("correct"):
                        continue
                    completion = build_completion_identity(task, surface="trial_test")
                    completions.append(
                        {
                            "completion_key": completion["completion_key"],
                            "bank_task_id": completion["bank_task_id"],
                            "source": "trial_test",
                            "source_ref_id": int(task["id"]),
                        }
                    )

                submit_result = await db.trial_tests.submit_trial_test_attempt(
                    user_id=user["id"],
                    trial_test_id=test_id,
                    score=score,
                    total=total,
                    percentage=percentage,
                    answers=answers_for_db,
                    completions=completions,
                    should_update_streak=had_any_correct,
                    delete_draft=True,
                    attempt_id=attempt_id,
                )
                logger.info(f"[draft] draft deleted after submit user_id={user['id']} test_id={test_id}")

                if submit_result.get("recorded_any") or submit_result.get("streak_updated"):
                    try:
                        await db.check_and_unlock_achievements(user["id"])
                    except Exception as e:
                        logger.error(f"Failed to unlock achievements after trial submit: {e}", exc_info=True)

                cache.invalidate_pattern(f"user:stats:{user_email}")

                saved_result = submit_result["result"]
                saved_answers = saved_result.get("answers") or "{}"
                return {
                    "result_id": saved_result["id"],
                    "attempt_id": saved_result.get("attempt_id"),
                    "score": saved_result["score"],
                    "total": saved_result["total"],
                    "percentage": round(saved_result["percentage"], 2),
                    "results": public_review_answers(json.loads(saved_answers) if isinstance(saved_answers, str) else saved_answers),
                }
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error submitting trial test: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")
    
    @app.get("/api/trial-tests/{test_id}/draft")
    async def get_trial_test_draft(
        test_id: int,
        email: Optional[str] = Query(None),
        current_user: dict = Depends(require_internal_identity),
        db: Database = Depends(get_db)
    ):
        """Get user's draft (answers + current_task_index) for this trial test"""
        try:
            logger.info(f"[draft] GET draft test_id={test_id} user_id={current_user['id']}")
            draft = await db.trial_tests.get_trial_test_draft(current_user["id"], test_id)
            if not draft:
                logger.info(f"[draft] GET draft no draft for user_id={current_user['id']} test_id={test_id}")
                return {"answers": {}, "current_task_index": 0}
            answers_raw = draft.get("answers") or "{}"
            answers = json.loads(answers_raw) if isinstance(answers_raw, str) else answers_raw
            answers_int = {int(k): v for k, v in answers.items()}
            idx = draft.get("current_task_index") or 0
            logger.info(f"[draft] GET draft found user_id={current_user['id']} test_id={test_id} answers_count={len(answers_int)} current_task_index={idx}")
            return {"answers": answers_int, "current_task_index": idx}
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error getting trial test draft: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.put("/api/trial-tests/{test_id}/draft")
    @limiter.limit("60/minute")
    async def save_trial_test_draft(
        request: Request,
        test_id: int,
        payload: dict = Body(...),
        db: Database = Depends(get_db)
    ):
        """Save draft (answers + current_task_index). Called on change with debounce."""
        try:
            raw_email = payload.get("email")
            answers = payload.get("answers", {})
            if not isinstance(answers, dict):
                raise HTTPException(status_code=400, detail="answers must be an object")
            current_task_index = payload.get("current_task_index", 0)
            user = await require_internal_identity(
                request=request,
                email=raw_email if isinstance(raw_email, str) else None,
                db=db,
            )
            logger.info(f"[draft] PUT draft test_id={test_id} user_id={user['id']} answers_keys={list(answers.keys()) if answers else []} current_task_index={current_task_index}")
            answers_int = {}
            for k, v in answers.items():
                try:
                    key = int(k) if not isinstance(k, int) else k
                    if v is not None and v != "":
                        answers_int[key] = _answer_to_string(v)
                except (TypeError, ValueError):
                    continue
            async with _get_trial_test_write_lock(user["id"], test_id):
                await db.trial_tests.upsert_trial_test_draft(user["id"], test_id, answers_int, current_task_index)
            logger.info(f"[draft] PUT draft saved user_id={user['id']} test_id={test_id} answers_count={len(answers_int)}")
            return {"ok": True}
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error saving trial test draft: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.get("/api/trial-tests/{test_id}/results")
    async def get_trial_test_results(
        test_id: int,
        email: Optional[str] = Query(None),
        current_user: dict = Depends(require_internal_identity),
        db: Database = Depends(get_db)
    ):
        """Get user's trial test results for a specific test"""
        try:
            results = await db.trial_tests.get_user_trial_test_results(current_user["id"], trial_test_id=test_id)
            
            for result in results:
                if result.get("answers"):
                    try:
                        result["answers"] = json.loads(result["answers"]) if isinstance(result["answers"], str) else result["answers"]
                    except Exception:
                        result["answers"] = {}
                result["answers"] = public_review_answers(result.get("answers"))
            
            return results
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error getting trial test results: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")
