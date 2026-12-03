"""
Admin trial test routes.
"""
from .common import *  # noqa: F401,F403
from pydantic import BaseModel, Field
from repositories.trial_folder_repository import TrialFolderError


class TrialFolderCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    parent_id: Optional[int] = Field(default=None, gt=0)
    sort_order: int = 0
    move_existing_tests: bool = False


class TrialFolderUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    parent_id: Optional[int] = Field(default=None, gt=0)
    sort_order: Optional[int] = None

MAX_TRIAL_TEST_CATEGORY_LENGTH = 120


def _normalize_admin_category(category: Optional[str]) -> str:
    cleaned = (category or "").strip() or "Жалпы"
    try:
        return validate_string_length(
            cleaned,
            min_length=1,
            max_length=MAX_TRIAL_TEST_CATEGORY_LENGTH,
            field_name="category",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def register_trial_tests_routes(app: FastAPI, db: Database, limiter: Limiter):
    @app.get("/api/admin/trial-tests/folders")
    async def get_folders(admin_user: dict = Depends(require_admin), db: Database = Depends(get_db)):
        return await db.trial_tests.get_trial_test_folders(include_empty=True, include_hidden=True)

    @app.post("/api/admin/trial-tests/folders")
    async def create_folder(payload: TrialFolderCreate, admin_user: dict = Depends(require_admin), db: Database = Depends(get_db)):
        try:
            return await db.trial_tests.create_trial_test_folder(**payload.model_dump())
        except TrialFolderError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    @app.patch("/api/admin/trial-tests/folders/{folder_id}")
    async def update_folder(folder_id: int, payload: TrialFolderUpdate, admin_user: dict = Depends(require_admin), db: Database = Depends(get_db)):
        try:
            values = payload.model_dump(exclude_unset=True)
            if "name" in values and values["name"] is None or "sort_order" in values and values["sort_order"] is None:
                raise HTTPException(status_code=400, detail="Атауы мен реті бос болмауы керек.")
            return await db.trial_tests.update_trial_test_folder(folder_id, move="parent_id" in values, **values)
        except TrialFolderError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    @app.delete("/api/admin/trial-tests/folders/{folder_id}")
    async def delete_folder(folder_id: int, admin_user: dict = Depends(require_admin), db: Database = Depends(get_db)):
        try:
            await db.trial_tests.delete_trial_test_folder(folder_id)
            return {"success": True}
        except TrialFolderError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    # Trial tests admin
    @app.get("/api/admin/trial-tests")
    async def get_admin_trial_tests(
        category: Optional[str] = Query(None),
        folder_id: Optional[int] = Query(None, gt=0),
        admin_user: dict = Depends(require_admin),
        db: Database = Depends(get_db)
    ):
        """Get all trial tests including hidden ones (admin only)"""
        try:
            tests = await db.trial_tests.get_trial_tests(category=category, folder_id=folder_id, include_hidden=True)
            return tests
        except Exception as e:
            logger.error(f"Error getting trial tests: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.get("/api/admin/trial-tests/categories")
    async def get_admin_trial_test_categories(
        admin_user: dict = Depends(require_admin),
        db: Database = Depends(get_db)
    ):
        """Get trial test categories (admin only)"""
        try:
            return await db.trial_tests.get_trial_test_categories(include_hidden=True)
        except Exception as e:
            logger.error(f"Error getting trial test categories: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.post("/api/admin/trial-tests")
    async def create_trial_test_admin(
        title: str = Form(...),
        description: Optional[str] = Form(None),
        sort_order: int = Form(0),
        expected_tasks_count: int = Form(40),
        category: str = Form("Жалпы"),
        folder_id: Optional[int] = Form(None, gt=0),
        is_hidden: bool = Form(False),
        email: str = Form(...),
        db: Database = Depends(get_db)
    ):
        """Create a new trial test (admin only)"""
        admin_user = await require_admin(email=email, db=db)
        normalized_category = _normalize_admin_category(category)
        
        try:
            test = await db.trial_tests.create_trial_test(
                title=title,
                description=description if description and description.strip() else None,
                sort_order=sort_order,
                created_by=admin_user["id"],
                expected_tasks_count=expected_tasks_count,
                category=normalized_category,
                folder_id=folder_id,
                is_hidden=is_hidden,
            )
            return test
        except TrialFolderError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error creating trial test: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.put("/api/admin/trial-tests/{test_id}")
    async def update_trial_test_admin(
        test_id: int,
        title: Optional[str] = Form(None),
        description: Optional[str] = Form(None),
        sort_order: Optional[int] = Form(None),
        expected_tasks_count: Optional[int] = Form(None),
        category: Optional[str] = Form(None),
        folder_id: Optional[int] = Form(None, gt=0),
        is_hidden: Optional[bool] = Form(None),
        email: str = Form(...),
        db: Database = Depends(get_db)
    ):
        """Update trial test (admin only)"""
        await require_admin(email=email, db=db)
        normalized_category = _normalize_admin_category(category) if category is not None else None
        
        try:
            test = await db.trial_tests.update_trial_test(
                test_id=test_id,
                title=title,
                description=description.strip() if description is not None else None,
                sort_order=sort_order,
                expected_tasks_count=expected_tasks_count,
                category=normalized_category,
                folder_id=folder_id,
                is_hidden=is_hidden,
            )
            if not test:
                raise HTTPException(status_code=404, detail="Trial test not found")
            return test
        except TrialFolderError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error updating trial test: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.delete("/api/admin/trial-tests/{test_id}")
    async def delete_trial_test_admin(
        test_id: int,
        email: str = Query(...),
        db: Database = Depends(get_db)
    ):
        """Delete trial test (admin only)"""
        await require_admin(email=email, db=db)
        
        try:
            await db.trial_tests.delete_trial_test(test_id)
            return {"success": True}
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Error deleting trial test: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.get("/api/admin/trial-tests/{test_id}/tasks")
    async def get_trial_test_tasks_admin(
        test_id: int,
        email: str = Query(...),
        db: Database = Depends(get_db),
    ):
        """Get trial test tasks for admin editing, including answers and bank metadata."""
        await require_admin(email=email, db=db)

        test = await db.trial_tests.get_trial_test_by_id(test_id)
        if not test:
            raise HTTPException(status_code=404, detail="Trial test not found")

        tasks = await db.trial_tests.get_trial_test_tasks(test_id)
        serialized_tasks = [_serialize_bank_placement_task(task) for task in tasks]

        # Batch-enrich topics and difficulty for linked bank tasks (avoids N+1 queries).
        unique_bank_ids = sorted({
            int(t["bank_task_id"])
            for t in serialized_tasks
            if isinstance(t.get("bank_task_id"), int) and int(t["bank_task_id"]) > 0
        })
        meta_by_id = await db.bank_tasks.get_tasks_metadata_by_ids(unique_bank_ids)
        for item in serialized_tasks:
            bank_id = item.get("bank_task_id")
            meta = meta_by_id.get(bank_id) if isinstance(bank_id, int) else None
            if not meta:
                continue
            item["bank_topics"] = meta.get("topics") or []
            item["bank_difficulty"] = meta.get("difficulty") or item.get("bank_difficulty")
            if isinstance(item.get("bank_task"), dict):
                item["bank_task"]["difficulty"] = item["bank_difficulty"]
                item["bank_task"]["topics"] = item["bank_topics"]

        return {
            "tasks": serialized_tasks,
            "placements": serialized_tasks,
            "expected_tasks_count": int(test.get("expected_tasks_count") or 40),
        }

    @app.put("/api/admin/trial-tests/{test_id}/slots/{slot_index}")
    async def upsert_trial_test_slot_admin(
        test_id: int,
        slot_index: int,
        payload: dict = Body(...),
        db: Database = Depends(get_db),
    ):
        """Upsert trial-test slot placement by slot index (1-based)."""
        email = payload.get("email")
        if not isinstance(email, str) or not email.strip():
            raise HTTPException(status_code=400, detail="email is required")
        admin_user = await require_admin(email=email, db=db)

        test = await db.trial_tests.get_trial_test_by_id(test_id)
        if not test:
            raise HTTPException(status_code=404, detail="Trial test not found")
        if slot_index < 1:
            raise HTTPException(status_code=400, detail="slot_index must be >= 1")

        raw_bank_task_id = payload.get("bank_task_id")
        bank_task_id: Optional[int] = None
        if raw_bank_task_id is not None:
            try:
                bank_task_id = int(raw_bank_task_id)
            except Exception:
                raise HTTPException(status_code=400, detail="bank_task_id must be integer")

        if bank_task_id:
            existing_bank = await db.bank_tasks.get_task_by_id(bank_task_id, include_deleted=False)
            if not existing_bank:
                raise HTTPException(status_code=404, detail="Bank task not found")
        else:
            text = str(payload.get("text") or "")
            answer = str(payload.get("answer") or "")
            question_type = str(payload.get("question_type") or "input")
            answer_mode = _normalize_answer_mode_or_raise(payload.get("answer_mode"), question_type)
            accepted_answers = _normalize_accepted_answers_or_raise(payload.get("accepted_answers"))
            text_scale = _normalize_text_scale(payload.get("text_scale"))

            raw_options = payload.get("options")
            if isinstance(raw_options, str):
                options_list = _parse_options_json(raw_options)
            else:
                options_list = raw_options if isinstance(raw_options, list) else None

            raw_subquestions = payload.get("subquestions")
            if isinstance(raw_subquestions, str):
                subquestions_list = _parse_subquestions_json(raw_subquestions)
            else:
                subquestions_list = raw_subquestions if isinstance(raw_subquestions, list) else None

            _validate_trial_like_payload(question_type, options_list, subquestions_list)
            answer = _normalize_trial_like_answer_or_raise(question_type, answer, options_list)

            difficulty_value = _validate_bank_difficulty(payload.get("bank_difficulty") or "B")
            raw_topics = payload.get("bank_topics")
            if isinstance(raw_topics, str):
                try:
                    topics_list = json.loads(raw_topics) if raw_topics.strip() else []
                except Exception as e:
                    raise HTTPException(status_code=400, detail=f"Invalid bank_topics JSON: {str(e)}")
            else:
                topics_list = raw_topics if isinstance(raw_topics, list) else []
            topics_value = _validate_bank_topics(topics_list)

            created_bank = await db.bank_tasks.create_task(
                text=text,
                answer=answer,
                question_type=question_type,
                answer_mode=answer_mode,
                accepted_answers=accepted_answers,
                text_scale=text_scale,
                difficulty=difficulty_value,
                topics=topics_value,
                options=options_list,
                subquestions=subquestions_list,
                image_filename=None,
                solution_filename=None,
                created_by=admin_user["id"],
            )
            bank_task_id = int(created_bank["id"])

        placement = await db.trial_tests.upsert_trial_test_slot(
            trial_test_id=test_id,
            slot_index=slot_index,
            bank_task_id=bank_task_id,
            created_by=admin_user["id"],
        )
        serialized = _serialize_bank_placement_task(placement)
        linked_bank = await db.bank_tasks.get_task_by_id(bank_task_id, include_deleted=True)
        if linked_bank:
            serialized["bank_topics"] = linked_bank.get("topics") if isinstance(linked_bank.get("topics"), list) else []
            if isinstance(serialized.get("bank_task"), dict):
                serialized["bank_task"]["topics"] = serialized["bank_topics"]
                serialized["bank_task"]["difficulty"] = linked_bank.get("difficulty")
        return serialized

    @app.delete("/api/admin/trial-tests/{test_id}/slots/{slot_index}")
    async def clear_trial_test_slot_admin(
        test_id: int,
        slot_index: int,
        email: str = Query(...),
        db: Database = Depends(get_db),
    ):
        """Clear trial-test slot placement by slot index (1-based)."""
        await require_admin(email=email, db=db)
        test = await db.trial_tests.get_trial_test_by_id(test_id)
        if not test:
            raise HTTPException(status_code=404, detail="Trial test not found")
        if slot_index < 1:
            raise HTTPException(status_code=400, detail="slot_index must be >= 1")
        cleared = await db.trial_tests.clear_trial_test_slot(test_id, slot_index)
        return {"success": True, "cleared": cleared}

    @app.post("/api/admin/trial-tests/{test_id}/tasks/create")
    async def create_task_for_trial_test_admin(
        test_id: int,
        text: str = Form(""),
        answer: str = Form(""),
        question_type: str = Form("input"),
        answer_mode: Optional[str] = Form(None),
        accepted_answers: Optional[str] = Form(None),
        text_scale: str = Form("md"),
        options: Optional[str] = Form(None),
        subquestions: Optional[str] = Form(None),
        bank_difficulty: Optional[str] = Form(None),
        bank_topics: Optional[str] = Form(None),
        image: Optional[UploadFile] = File(None),
        sort_order: int = Form(0),
        email: str = Form(...),
        db: Database = Depends(get_db)
    ):
        """Create a new task for a trial test (admin only)"""
        admin_user = await require_admin(email=email, db=db)
        
        test = await db.trial_tests.get_trial_test_by_id(test_id)
        if not test:
            raise HTTPException(status_code=404, detail="Trial test not found")
        
        logger.info(
            "Create trial test task: question_type=%s, has_options=%s, has_subquestions=%s, has_image=%s",
            question_type,
            bool(options),
            bool(subquestions),
            bool(image),
        )
        options_list = None
        if options:
            try:
                options_list = json.loads(options)
                if not isinstance(options_list, list):
                    raise ValueError("Options must be a JSON array")
            except Exception as e:
                raise HTTPException(status_code=400, detail=f"Invalid options JSON: {str(e)}")

        if subquestions is not None and not subquestions.strip():
            subquestions = None
        subquestions_list = None
        if subquestions:
            try:
                subquestions_list = json.loads(subquestions)
                if not isinstance(subquestions_list, list) or len(subquestions_list) != 2:
                    raise ValueError("Subquestions must be a JSON array of length 2")
            except Exception as e:
                raise HTTPException(status_code=400, detail=f"Invalid subquestions JSON: {str(e)}")
        logger.info("Parsed subquestions (trial test create): %s", subquestions_list)

        _validate_trial_like_payload(question_type, options_list, subquestions_list)
        answer_mode_value = _normalize_answer_mode_or_raise(answer_mode, question_type)
        accepted_answers_value = _normalize_accepted_answers_or_raise(accepted_answers)
        answer = _normalize_trial_like_answer_or_raise(question_type, answer, options_list)

        difficulty_value = _validate_bank_difficulty(bank_difficulty) if bank_difficulty else "B"
        text_scale_value = _normalize_text_scale(text_scale)
        topics_value = _parse_bank_topics_json(bank_topics, default_when_missing=[]) or []

        bank_image_filename = await save_image_upload(image) if image else None

        bank_task = await db.bank_tasks.create_task(
            text=text,
            answer=answer,
            question_type=question_type,
            answer_mode=answer_mode_value,
            accepted_answers=accepted_answers_value,
            text_scale=text_scale_value,
            difficulty=difficulty_value,
            topics=topics_value,
            options=options_list,
            subquestions=subquestions_list,
            image_filename=bank_image_filename,
            solution_filename=None,
            created_by=admin_user["id"],
        )
        bank_task_id = bank_task.get("id")
        if not isinstance(bank_task_id, int):
            raise HTTPException(status_code=500, detail="Failed to create bank task")

        try:
            task = await db.trial_tests.create_trial_test_task(
                trial_test_id=test_id,
                text=text,
                answer=answer,
                question_type=question_type,
                text_scale=text_scale_value,
                options=options_list,
                subquestions=subquestions_list,
                image_filename=None,
                solution_filename=None,
                created_by=admin_user["id"],
                sort_order=sort_order,
                bank_task_id=bank_task_id,
            )
        except Exception:
            # Best effort rollback to avoid leaving orphaned active bank tasks.
            try:
                await db.bank_tasks.soft_delete_task(bank_task_id)
            except Exception:
                pass
            raise

        return task

    async def _update_trial_test_task_admin_common(
        *,
        test_id: int,
        task_id: int,
        text: str,
        answer: str,
        question_type: str,
        answer_mode: Optional[str],
        accepted_answers: Optional[str],
        text_scale: str,
        options: Optional[str],
        subquestions: Optional[str],
        bank_difficulty: Optional[str],
        bank_topics: Optional[str],
        image: Optional[UploadFile],
        remove_image: Optional[str],
        sort_order: Optional[int],
        email: str,
        db: Database,
        source_label: str,
    ) -> dict:
        admin_user = await require_admin(email=email, db=db)
        remove_image_flag = str(remove_image).lower() in ("true", "1", "yes") if remove_image else False

        task = await db.trial_tests.get_trial_test_task(task_id)
        if not task or task.get("trial_test_id") != test_id:
            raise HTTPException(status_code=404, detail="Trial test task not found")

        if not _can_manage_admin_task(task, admin_user):
            raise HTTPException(status_code=403, detail="You can only edit your own tasks")

        logger.info(
            "Update trial test task %s: question_type=%s, has_options=%s, has_subquestions=%s, has_image=%s",
            source_label,
            question_type,
            bool(options),
            bool(subquestions),
            bool(image),
        )

        options_list = None
        if options:
            try:
                options_list = json.loads(options)
                if not isinstance(options_list, list):
                    raise ValueError("Options must be a JSON array")
            except Exception as e:
                raise HTTPException(status_code=400, detail=f"Invalid options JSON: {str(e)}")

        if subquestions is not None and not subquestions.strip():
            subquestions = None
        subquestions_list = None
        if subquestions:
            try:
                subquestions_list = json.loads(subquestions)
                if not isinstance(subquestions_list, list) or len(subquestions_list) != 2:
                    raise ValueError("Subquestions must be a JSON array of length 2")
            except Exception as e:
                raise HTTPException(status_code=400, detail=f"Invalid subquestions JSON: {str(e)}")
        logger.info("Parsed subquestions (trial test %s): %s", source_label, subquestions_list)

        _validate_trial_like_payload(question_type, options_list, subquestions_list)
        if question_type not in {*MCQ_QUESTION_TYPES, "select"}:
            options_list = []
        if question_type != "select":
            subquestions_list = []
        answer_mode_value = (
            _normalize_answer_mode_or_raise(answer_mode, question_type)
            if answer_mode is not None
            else None
        )
        accepted_answers_value = (
            _normalize_accepted_answers_or_raise(accepted_answers)
            if accepted_answers is not None
            else None
        )
        answer = _normalize_trial_like_answer_or_raise(question_type, answer, options_list)
        if question_type == "tf":
            normalized_tf = str(answer or "").strip().lower()
            if normalized_tf not in {"true", "false"}:
                raise HTTPException(status_code=400, detail="tf answer must be 'true' or 'false'")
            answer = normalized_tf

        difficulty_value = _validate_bank_difficulty(bank_difficulty) if bank_difficulty and bank_difficulty.strip() else None
        text_scale_value = _normalize_text_scale(text_scale)
        topics_value = _parse_bank_topics_json(bank_topics, default_when_missing=None)

        # Keep files referenced by bank history, other placements and results.
        if remove_image_flag:
            image_filename = ""
        elif image:
            image_filename = await save_image_upload(image)
        else:
            image_filename = None

        if sort_order is not None:
            await db.trial_tests.update_trial_test_task(
                task_id=task_id,
                sort_order=sort_order,
            )

        bank_task_id = task.get("bank_task_id")
        updated_bank = None
        if isinstance(bank_task_id, int) and bank_task_id > 0:
            bank_task = await db.bank_tasks.get_task_by_id(bank_task_id, include_deleted=True)
            if bank_task:
                updated_bank = await db.bank_tasks.update_task(
                    task_id=bank_task_id,
                    text=text if text else None,
                    answer=answer if answer else None,
                    question_type=question_type,
                    answer_mode=answer_mode_value,
                    accepted_answers=accepted_answers_value,
                    text_scale=text_scale_value,
                    options=options_list,
                    subquestions=subquestions_list,
                    image_filename=image_filename,
                    solution_filename=None,
                    difficulty=difficulty_value,
                    topics=topics_value,
                    actor_user_id=admin_user["id"],
                    source="admin_trial_task_update",
                )

        if updated_bank is None:
            replacement = await _replacement_bank_task_fields(
                db,
                bank_task_id,
                text=text or None,
                answer=answer or None,
                question_type=question_type,
                answer_mode=answer_mode_value,
                accepted_answers=accepted_answers_value,
                text_scale=text_scale_value,
                difficulty=difficulty_value,
                topics=topics_value,
                options=options_list,
                subquestions=subquestions_list,
                image_filename=image_filename,
            )
            created_bank = await db.bank_tasks.create_task(
                **replacement,
                created_by=admin_user["id"],
                source="admin_trial_task_relink",
            )
            new_bank_id = created_bank.get("id") if isinstance(created_bank, dict) else None
            if not isinstance(new_bank_id, int) or new_bank_id <= 0:
                raise HTTPException(status_code=500, detail="Failed to persist trial test task content")
            await db.trial_tests.update_trial_test_task(task_id=task_id, bank_task_id=new_bank_id)

        return {"success": True}

    @app.put("/api/admin/trial-tests/{test_id}/tasks/{task_id}")
    async def update_task_for_trial_test_admin(
        test_id: int,
        task_id: int,
        text: str = Form(""),
        answer: str = Form(""),
        question_type: str = Form("input"),
        answer_mode: Optional[str] = Form(None),
        accepted_answers: Optional[str] = Form(None),
        text_scale: str = Form("md"),
        options: Optional[str] = Form(None),
        subquestions: Optional[str] = Form(None),
        bank_difficulty: Optional[str] = Form(None),
        bank_topics: Optional[str] = Form(None),
        image: Optional[UploadFile] = File(None),
        remove_image: Optional[str] = Form(None),
        sort_order: Optional[int] = Form(None),
        email: str = Form(...),
        db: Database = Depends(get_db)
    ):
        """Update a task for a trial test (admin only)"""
        return await _update_trial_test_task_admin_common(
            test_id=test_id,
            task_id=task_id,
            text=text,
            answer=answer,
            question_type=question_type,
            answer_mode=answer_mode,
            accepted_answers=accepted_answers,
            text_scale=text_scale,
            options=options,
            subquestions=subquestions,
            bank_difficulty=bank_difficulty,
            bank_topics=bank_topics,
            image=image,
            remove_image=remove_image,
            sort_order=sort_order,
            email=email,
            db=db,
            source_label="PUT",
        )

    @app.post("/api/admin/trial-tests/{test_id}/tasks/{task_id}/update")
    async def update_task_for_trial_test_admin_post(
        test_id: int,
        task_id: int,
        text: str = Form(""),
        answer: str = Form(""),
        question_type: str = Form("input"),
        answer_mode: Optional[str] = Form(None),
        accepted_answers: Optional[str] = Form(None),
        text_scale: str = Form("md"),
        options: Optional[str] = Form(None),
        subquestions: Optional[str] = Form(None),
        bank_difficulty: Optional[str] = Form(None),
        bank_topics: Optional[str] = Form(None),
        image: Optional[UploadFile] = File(None),
        remove_image: Optional[str] = Form(None),
        sort_order: Optional[int] = Form(None),
        email: str = Form(...),
        db: Database = Depends(get_db)
    ):
        """Update a task for a trial test (admin only, POST fallback)"""
        return await _update_trial_test_task_admin_common(
            test_id=test_id,
            task_id=task_id,
            text=text,
            answer=answer,
            question_type=question_type,
            answer_mode=answer_mode,
            accepted_answers=accepted_answers,
            text_scale=text_scale,
            options=options,
            subquestions=subquestions,
            bank_difficulty=bank_difficulty,
            bank_topics=bank_topics,
            image=image,
            remove_image=remove_image,
            sort_order=sort_order,
            email=email,
            db=db,
            source_label="POST",
        )

    @app.delete("/api/admin/trial-tests/{test_id}/tasks/{task_id}")
    async def remove_task_from_trial_test_admin(
        test_id: int,
        task_id: int,
        email: str = Query(...),
        db: Database = Depends(get_db)
    ):
        """Remove a task from a trial test (admin only)"""
        await require_admin(email=email, db=db)
        
        try:
            await db.trial_tests.remove_task_from_trial_test(test_id, task_id)
            return {"success": True}
        except Exception as e:
            logger.error(f"Error removing task from trial test: {e}", exc_info=True)
            raise HTTPException(status_code=500, detail="Internal server error")

    @app.post("/api/admin/trial-tests/{test_id}/tasks/from-bank")
    async def add_tasks_from_bank_to_trial_test(
        test_id: int,
        payload: dict = Body(...),
        db: Database = Depends(get_db)
    ):
        """Copy selected bank tasks into a trial test as snapshots."""
        email = payload.get("email")
        bank_task_ids = payload.get("bank_task_ids")

        if not isinstance(email, str) or not email.strip():
            raise HTTPException(status_code=400, detail="email is required")
        if not isinstance(bank_task_ids, list):
            raise HTTPException(status_code=400, detail="bank_task_ids must be an array")
        if len(bank_task_ids) > 200:
            raise HTTPException(status_code=400, detail="Too many bank_task_ids (max 200)")

        admin_user = await require_admin(email=email, db=db)
        test = await db.trial_tests.get_trial_test_by_id(test_id)
        if not test:
            raise HTTPException(status_code=404, detail="Trial test not found")

        result = await db.bank_tasks.copy_tasks_to_trial_test(
            trial_test_id=test_id,
            bank_task_ids=bank_task_ids,
            created_by=admin_user["id"],
        )
        return result
