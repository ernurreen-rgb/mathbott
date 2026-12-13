"""
Task questions роуты
"""
import logging
from typing import Optional
from fastapi import FastAPI, HTTPException, Query, Form, Request, Depends
from slowapi import Limiter

from dependencies import get_db, optional_internal_identity, require_internal_identity
from database import Database
from repositories.module_review_repository import LESSON_LOCKED_MESSAGE
from utils.cache import cache
from utils.learning_progress import build_completion_identity

logger = logging.getLogger(__name__)


def setup_questions_routes(app: FastAPI, db: Database, limiter: Limiter):
    """Настроить questions роуты"""
    
    @app.get("/api/tasks/{task_id}/questions")
    async def get_task_questions(
        task_id: int,
        email: Optional[str] = Query(None),
        current_user: Optional[dict] = Depends(optional_internal_identity),
        db: Database = Depends(get_db)
    ):
        """Get all questions for a task with user progress"""
        task = await db.tasks.get_task_by_id(task_id)
        if not task or task.get("deleted_at") or task.get("bank_deleted_at") or (
            "bank_task_id" in task and task.get("bank_task_id") is None
        ):
            raise HTTPException(status_code=404, detail="Task not found")

        mini_lesson_id = task.get("mini_lesson_id")
        if mini_lesson_id:
            if current_user is None:
                if not await db.module_review.is_guest_allowed_mini_lesson(int(mini_lesson_id)):
                    raise HTTPException(status_code=401, detail="Authentication required")
            elif not current_user.get("is_admin"):
                if await db.module_review.get_mini_lesson_lock(current_user["id"], int(mini_lesson_id)):
                    raise HTTPException(status_code=423, detail=LESSON_LOCKED_MESSAGE)
        elif current_user is None:
            raise HTTPException(status_code=401, detail="Authentication required")

        user_id = current_user["id"] if current_user else None
        
        questions = await db.progress.get_task_questions(task_id)
        user_progress = {}
        if user_id:
            user_progress = await db.progress.get_user_task_question_progress(user_id, task_id)
        
        result = []
        for i, question in enumerate(questions):
            result.append({
                "index": i,
                "text": question.get("text", ""),
                "completed": user_progress.get(i, False)
            })
        
        return result
    
    @app.post("/api/tasks/{task_id}/questions/check")
    @limiter.limit("10/minute")
    async def check_task_question_answer(
        request: Request,
        task_id: int,
        question_index: int = Form(...),
        answer: str = Form(...),
        email: str = Form(...),
        db: Database = Depends(get_db)
    ):
        """Check answer for a specific question in a task"""
        try:
            user = await require_internal_identity(request=request, email=email, db=db)
            user_email = user["email"]
            logger.info(
                "Received question check request: task_id=%s, question_index=%s, user_id=%s, answer_length=%s",
                task_id,
                question_index,
                user["id"],
                len(answer),
            )
            
            task = await db.tasks.get_task_by_id(task_id)
            if not task or task.get("deleted_at") or task.get("bank_deleted_at") or (
                "bank_task_id" in task and task.get("bank_task_id") is None
            ):
                logger.warning(f"Task not found: {task_id}")
                raise HTTPException(status_code=404, detail="Task not found")
            if task.get("mini_lesson_id") and not user.get("is_admin"):
                if await db.module_review.get_mini_lesson_lock(user["id"], int(task["mini_lesson_id"])):
                    raise HTTPException(status_code=423, detail=LESSON_LOCKED_MESSAGE)

            questions = await db.progress.get_task_questions(task_id)
            if not questions:
                raise HTTPException(status_code=400, detail="Task has no legacy questions")
            if question_index < 0 or question_index >= len(questions):
                raise HTTPException(status_code=400, detail="Invalid question index")
            
            logger.info(f"Checking question answer for task {task_id}, question {question_index}")
            is_correct = await db.progress.check_task_question_answer(task_id, question_index, answer)
            logger.info(f"Question answer check result: {is_correct}")
            
            # Record progress
            await db.progress.record_task_question_progress(user["id"], task_id, question_index, is_correct)
            
            # Check if all questions in the task are completed
            all_completed = await db.progress.check_if_task_all_questions_completed(user["id"], task_id)
            logger.info(f"All questions completed: {all_completed}")
            
            if all_completed:
                # Mark task as completed
                await db.progress.update_task_progress(user["id"], task_id, "completed")
                completion = build_completion_identity(task, surface="module")
                completion_result = await db.users.record_task_completion_once(
                    user_id=user["id"],
                    completion_key=completion["completion_key"],
                    bank_task_id=completion["bank_task_id"],
                    source="module",
                    source_ref_id=task_id,
                )
                cache.invalidate_pattern(f"user:stats:{user_email}")
                cache.invalidate_pattern(f"modules:map:{user_email}")
                if completion_result.get("recorded"):
                    try:
                        await db.users.update_streak(user["id"])
                    except Exception as e:
                        logger.error(f"Failed to update streak: {e}", exc_info=True)
                    try:
                        await db.check_and_unlock_achievements(user["id"])
                    except Exception as e:
                        logger.error(f"Failed to check achievements: {e}", exc_info=True)
            
            # Never leak the correct answer on a wrong attempt while the question remains retryable.
            result = {
                "correct": is_correct,
                "correct_answer": None,
                "all_completed": all_completed
            }
            logger.info(f"Returning question check result: {result}")
            return result
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error checking question answer: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")
