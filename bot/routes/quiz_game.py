"""Live quiz HTTP and WebSocket boundaries for hosts and guest capabilities."""
import asyncio
import json
import logging
from uuid import uuid4
from typing import Optional, Dict, Any
from fastapi import FastAPI, HTTPException, Query, Path, Body, WebSocket, WebSocketDisconnect, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from slowapi import Limiter
from dependencies import get_db, is_content_admin, require_internal_identity, optional_internal_identity
from database import Database
from utils.quiz import QuizError, public_question
from utils.quiz_ws_auth import issue_quiz_ws_ticket, verify_quiz_ws_ticket, QUIZ_WS_TTL
from utils.quiz_entry_auth import quiz_entry_client_key
from utils.rate_limit import QUIZ_GAMEPLAY_NETWORK_LIMIT, quiz_participant_rate_limit_key

logger = logging.getLogger(__name__)

class CreateSessionRequest(BaseModel):
    quiz_id: int = Field(gt=0)
    settings: Optional[Dict[str, Any]] = None

class SoloSessionRequest(BaseModel):
    quiz_id: int = Field(gt=0)
    shuffle_questions: bool = False

class JoinSessionRequest(BaseModel):
    pin_code: str = Field(pattern=r"^[0-9]{6}$")
    nickname: str = Field(min_length=1, max_length=30)
    email: Optional[str] = None
    avatar_color: Optional[str] = Field(default=None, max_length=64)
    participant_token: Optional[str] = Field(default=None, max_length=256)

class UpdateAvatarRequest(BaseModel):
    avatar_color: str = Field(min_length=1, max_length=64)

class SubmitAnswerRequest(BaseModel):
    participant_id: int = Field(gt=0)
    question_id: int = Field(gt=0)
    answer: str = Field(max_length=5000)
    # Accepted for older clients, never used to calculate scores or deadlines.
    time_taken_seconds: Optional[float] = Field(default=None, ge=0, le=600)

class ReviewAnswerRequest(BaseModel):
    question_id: int = Field(gt=0)
    answer: str = Field(min_length=1, max_length=5000)
    participant_id: Optional[int] = Field(default=None, gt=0)

class QuizConnectionManager:
    """In-memory WebSocket connection manager for live quiz sessions."""

    MAX_WS_PER_SESSION = 500
    MAX_WS_PER_ACTOR = 5
    MAX_TOTAL_WS = 2000
    WS_SEND_TIMEOUT_SECONDS = 2.0
    WS_RECEIVE_TIMEOUT_SECONDS = 75.0

    def __init__(self):
        # session_id -> dict of client_id -> WebSocket
        self.sessions: Dict[int, Dict[str, WebSocket]] = {}
        self._client_actors: Dict[tuple[int, str], str] = {}
        self._actor_counts: Dict[str, int] = {}

    def total_connections(self) -> int:
        return sum(len(clients) for clients in self.sessions.values())

    async def connect(
        self,
        session_id: int,
        client_id: str,
        websocket: WebSocket,
        *,
        actor_key: Optional[str] = None,
    ) -> bool:
        session_clients = self.sessions.get(session_id)
        actor_limit_hit = bool(actor_key and self._actor_counts.get(actor_key, 0) >= self.MAX_WS_PER_ACTOR)
        if (
            actor_limit_hit
            or (session_clients is not None and len(session_clients) >= self.MAX_WS_PER_SESSION)
            or (self.total_connections() >= self.MAX_TOTAL_WS)
        ):
            await websocket.close(code=1013)
            return False
        await websocket.accept()
        self.sessions.setdefault(session_id, {})
        self.sessions[session_id][client_id] = websocket
        if actor_key:
            self._client_actors[(session_id, client_id)] = actor_key
            self._actor_counts[actor_key] = self._actor_counts.get(actor_key, 0) + 1
        return True

    def disconnect(self, session_id: int, client_id: str):
        if session_id in self.sessions:
            self.sessions[session_id].pop(client_id, None)
            if not self.sessions[session_id]:
                self.sessions.pop(session_id, None)
        actor_key = self._client_actors.pop((session_id, client_id), None)
        if actor_key is not None:
            remaining = self._actor_counts.get(actor_key, 0) - 1
            if remaining <= 0:
                self._actor_counts.pop(actor_key, None)
            else:
                self._actor_counts[actor_key] = remaining

    async def close_session(self, session_id: int, code: int = 1000, reason: str = "Session finished") -> int:
        clients = self.sessions.pop(session_id, None)
        if not clients:
            return 0
        targets = list(clients.items())
        for client_id, _ in targets:
            actor_key = self._client_actors.pop((session_id, client_id), None)
            if actor_key is not None:
                remaining = self._actor_counts.get(actor_key, 0) - 1
                if remaining <= 0:
                    self._actor_counts.pop(actor_key, None)
                else:
                    self._actor_counts[actor_key] = remaining

        async def _close_one(ws: WebSocket) -> None:
            try:
                await asyncio.wait_for(ws.close(code=code, reason=reason), timeout=self.WS_SEND_TIMEOUT_SECONDS)
            except Exception:
                pass

        await asyncio.gather(*(_close_one(ws) for _, ws in targets), return_exceptions=True)
        return len(targets)

    async def broadcast(self, session_id: int, message: Dict[str, Any], exclude_client: Optional[str] = None):
        clients = self.sessions.get(session_id)
        if not clients:
            return
        payload = json.dumps(message, ensure_ascii=False)
        targets = [
            (client_id, ws)
            for client_id, ws in list(clients.items())
            if not (exclude_client and client_id == exclude_client)
        ]
        if not targets:
            return

        async def _send_one(client_id: str, ws: WebSocket) -> Optional[str]:
            try:
                await asyncio.wait_for(ws.send_text(payload), timeout=self.WS_SEND_TIMEOUT_SECONDS)
                return None
            except Exception:
                return client_id

        results = await asyncio.gather(*(_send_one(cid, ws) for cid, ws in targets), return_exceptions=True)
        for failed_id in results:
            if isinstance(failed_id, str):
                self.disconnect(session_id, failed_id)


quiz_manager = QuizConnectionManager()


def setup_quiz_game_routes(app: FastAPI, db: Database, limiter: Limiter):
    @app.exception_handler(QuizError)
    async def handle_quiz_error(request: Request, exc: QuizError):
        codes = {'unauthorized': 401, 'forbidden': 403, 'not_found': 404, 'conflict': 409, 'invalid': 400, 'rate_limited': 429}
        headers = ({'Retry-After': str(exc.retry_after or 60), 'Cache-Control': 'private, no-store'}
                   if exc.kind == 'rate_limited' else None)
        return JSONResponse({'detail': str(exc)}, status_code=codes.get(exc.kind, 400), headers=headers)

    async def entry_client(request, pin_code, db):
        key = quiz_entry_client_key(request)
        retry_after = await db.quizzes.consume_entry_request(key, pin_code)
        if retry_after:
            raise QuizError('rate_limited', 'Квизге кіру сұраулары тым жиі. Кейінірек қайталаңыз.', retry_after=retry_after)
        return key

    def token(request: Request):
        return request.headers.get('X-Quiz-Participant-Token', '')

    async def access(session_id, request, user, db, host_only=False):
        session = await db.quizzes.get_session_by_id(session_id)
        if not session:
            raise HTTPException(404, 'Session not found')
        if host_only:
            if user and (session['host_id'] == user['id'] or is_content_admin(user)):
                return session, None
            raise HTTPException(403, 'Only the host may access this operation')
        participant_token = token(request)
        if participant_token:
            # Respect explicit player token even when the signed-in user is also the host or an admin (H-24).
            participant = await db.quizzes.authenticate_participant(session_id, participant_token)
            return session, participant
        if user and (session['host_id'] == user['id'] or is_content_admin(user)):
            return session, None
        participant = await db.quizzes.authenticate_participant(session_id, participant_token)
        return session, participant

    async def broadcast_scores(session_id, db, event='answer_submitted'):
        if not quiz_manager.sessions.get(session_id):
            return  # Polling deployments have no WebSocket audience to build a leaderboard for.
        await quiz_manager.broadcast(session_id, {'type': event, 'session_id': session_id,
            'leaderboard': await db.quizzes.get_session_leaderboard(session_id)})

    @app.post('/api/quiz-sessions')
    @limiter.limit('20/minute')
    async def create_game_session(request: Request, payload: CreateSessionRequest,
                                  current_user: dict = Depends(require_internal_identity), db: Database = Depends(get_db)):
        return await db.quizzes.create_session(payload.quiz_id, current_user['id'], payload.settings)

    @app.post('/api/quiz-sessions/solo')
    @limiter.limit('10/minute')
    async def start_solo_game(request: Request, payload: SoloSessionRequest,
                              current_user: dict = Depends(require_internal_identity), db: Database = Depends(get_db)):
        """«Жеке ойнау»: a one-player game that starts at once; the response is what a PIN join returns."""
        return await db.quizzes.start_solo_session(payload.quiz_id, current_user['id'],
                                                   shuffle_questions=payload.shuffle_questions)

    @app.get('/api/quiz-sessions/user/best')
    async def user_quiz_best(quiz_id: int = Query(..., gt=0),
                             current_user: dict = Depends(require_internal_identity), db: Database = Depends(get_db)):
        """The signed-in player's best finished game of a quiz, for «Сенің рекордың»."""
        return await db.quizzes.get_user_quiz_best(current_user['id'], quiz_id)

    @app.get('/api/quiz-sessions/pin/{pin_code}')
    async def lookup_session(request: Request, pin_code: str = Path(..., pattern=r"^[0-9]{6}$"), db: Database = Depends(get_db)):
        await entry_client(request, pin_code, db)
        session = await db.quizzes.get_session_by_pin(pin_code)
        if not session:
            raise HTTPException(404, 'Session not found')
        return {k: session[k] for k in ('id', 'pin_code', 'quiz_title', 'status')}

    @app.post('/api/quiz-sessions/join')
    @limiter.limit('60/minute')
    async def join_game_session(payload: JoinSessionRequest, request: Request,
                                user: Optional[dict] = Depends(optional_internal_identity), db: Database = Depends(get_db)):
        client_key = await entry_client(request, payload.pin_code, db)
        session = await db.quizzes.get_session_by_pin(payload.pin_code)
        if not session:
            raise HTTPException(404, 'Invalid PIN or finished game')
        user_id = user['id'] if user else None
        joined = await db.quizzes.join_session(session['id'], payload.nickname,
            user_id=user_id, avatar_color=payload.avatar_color, participant_token=payload.participant_token,
            entry_client_key=client_key)
        credential = joined.pop('participant_token')
        if user_id:
            await db.quizzes.claim_participant(session['id'], credential, user_id)
        await quiz_manager.broadcast(session['id'], {'type': 'participant_joined', 'participant': joined})
        return {'session': session, 'participant': joined, 'participant_token': credential}

    @app.post('/api/quiz-sessions/{session_id}/claim')
    @limiter.limit('30/minute')
    async def claim_guest_result(session_id: int, request: Request,
                                expected_email: Optional[str] = Query(None),
                                user: dict = Depends(require_internal_identity), db: Database = Depends(get_db)):
        if expected_email and expected_email.strip().lower() != user['email'].strip().lower():
            raise HTTPException(403, 'Account changed; retry with the current account')
        return await db.quizzes.claim_participant(session_id, token(request), user['id'])

    @app.get('/api/quiz-sessions/{session_id}/review')
    async def player_review(session_id: int, request: Request, participant_id: Optional[int] = Query(None, gt=0),
                            user: Optional[dict] = Depends(optional_internal_identity), db: Database = Depends(get_db)):
        return await db.quizzes.get_player_review(session_id, token(request), user['id'] if user else None, participant_id)

    @app.post('/api/quiz-sessions/{session_id}/review/answers')
    @limiter.limit('120/minute', key_func=quiz_participant_rate_limit_key)
    @limiter.limit(QUIZ_GAMEPLAY_NETWORK_LIMIT)
    async def practice_answer(session_id: int, payload: ReviewAnswerRequest, request: Request,
                              user: Optional[dict] = Depends(optional_internal_identity), db: Database = Depends(get_db)):
        return await db.quizzes.check_review_answer(session_id, payload.question_id, payload.answer,
            token(request), user['id'] if user else None, payload.participant_id)

    @app.patch('/api/quiz-sessions/{session_id}/avatar')
    @limiter.limit('60/minute', key_func=quiz_participant_rate_limit_key)
    @limiter.limit(QUIZ_GAMEPLAY_NETWORK_LIMIT)
    async def update_participant_avatar(session_id: int, payload: UpdateAvatarRequest, request: Request,
                                        db: Database = Depends(get_db)):
        participant = await db.quizzes.update_participant_avatar(session_id, payload.avatar_color, token(request))
        await quiz_manager.broadcast(session_id, {'type': 'participant_updated', 'participant': participant})
        return participant

    @app.get('/api/quiz-sessions/{session_id}')
    async def get_game_session(session_id: int, request: Request,
                               user: Optional[dict] = Depends(optional_internal_identity), db: Database = Depends(get_db)):
        session, _ = await access(session_id, request, user, db)
        return {**session, 'participants': await db.quizzes.list_participants(session_id)}

    @app.post('/api/quiz-sessions/{session_id}/start')
    @limiter.limit('30/minute')
    async def start_game_session(session_id: int, request: Request,
                                 payload: Optional[Dict[str, Any]] = Body(None),
                                 user: dict = Depends(require_internal_identity), db: Database = Depends(get_db)):
        await access(session_id, request, user, db, host_only=True)
        shuffle = payload.get('shuffle_questions') if isinstance(payload, dict) else None
        session = await db.quizzes.update_session_status(session_id, 'in_progress', shuffle_questions=shuffle)
        await quiz_manager.broadcast(session_id, {'type': 'game_started', 'session_id': session_id})
        return session

    @app.post('/api/quiz-sessions/{session_id}/finish')
    @limiter.limit('30/minute')
    async def finish_game_session(session_id: int, request: Request,
                                  user: dict = Depends(require_internal_identity), db: Database = Depends(get_db)):
        await access(session_id, request, user, db, host_only=True)
        await db.quizzes.update_session_status(session_id, 'finished')
        stats = await db.quizzes.get_session_stats(session_id)
        await quiz_manager.broadcast(session_id, {'type': 'game_finished', 'session_id': session_id, 'stats': stats})
        await quiz_manager.close_session(session_id)
        return stats

    @app.get('/api/quiz-sessions/{session_id}/questions')
    async def session_questions(session_id: int, request: Request, is_host: bool = Query(False),
                                 user: Optional[dict] = Depends(optional_internal_identity), db: Database = Depends(get_db)):
        _, participant = await access(session_id, request, user, db, host_only=is_host)
        if participant:
            # Only already-activated questions are released to players; this GET never resets clocks.
            progress = await db.quizzes.get_player_progress(session_id, token(request))
            return [progress['current_question']] if progress['current_question'] else []
        questions = await db.quizzes.get_session_questions(session_id)
        return questions if is_host else [public_question(q) for q in questions]

    @app.get('/api/quiz-sessions/{session_id}/progress')
    async def player_progress(session_id: int, request: Request, db: Database = Depends(get_db)):
        return await db.quizzes.get_player_progress(session_id, token(request))

    @app.post('/api/quiz-sessions/{session_id}/current-question')
    @limiter.limit('180/minute', key_func=quiz_participant_rate_limit_key)
    @limiter.limit(QUIZ_GAMEPLAY_NETWORK_LIMIT)
    async def current_question(session_id: int, request: Request, db: Database = Depends(get_db)):
        return await db.quizzes.activate_question(session_id, token(request))

    @app.post('/api/quiz-sessions/{session_id}/next')
    @limiter.limit('180/minute', key_func=quiz_participant_rate_limit_key)
    @limiter.limit(QUIZ_GAMEPLAY_NETWORK_LIMIT)
    async def next_question(session_id: int, request: Request, question_id: int = Body(..., embed=True), db: Database = Depends(get_db)):
        progress = await db.quizzes.activate_question(session_id, token(request), advance=True, question_id=question_id)
        if progress['participant']['is_finished']:
            await broadcast_scores(session_id, db, 'participant_finished')
        return progress

    @app.post('/api/quiz-sessions/{session_id}/answers')
    @limiter.limit('180/minute', key_func=quiz_participant_rate_limit_key)
    @limiter.limit(QUIZ_GAMEPLAY_NETWORK_LIMIT)
    async def submit_answer(session_id: int, payload: SubmitAnswerRequest, request: Request, db: Database = Depends(get_db)):
        result = await db.quizzes.record_answer(session_id, payload.participant_id, payload.question_id,
                                                payload.answer, token(request))
        if not result.pop('reused'):
            progress_participant = (result.get('progress') or {}).get('participant') or {}
            event = 'participant_finished' if progress_participant.get('is_finished') else 'answer_submitted'
            await broadcast_scores(session_id, db, event)
        return result

    @app.post('/api/quiz-sessions/{session_id}/complete')
    @limiter.limit('60/minute', key_func=quiz_participant_rate_limit_key)
    @limiter.limit(QUIZ_GAMEPLAY_NETWORK_LIMIT)
    async def complete(session_id: int, request: Request, participant_id: int = Body(..., embed=True), db: Database = Depends(get_db)):
        await db.quizzes.set_participant_finished(session_id, participant_id, token(request))
        await broadcast_scores(session_id, db, 'participant_finished')
        return {'success': True}

    @app.get('/api/quiz-sessions/{session_id}/leaderboard')
    async def leaderboard(session_id: int, request: Request,
                          user: Optional[dict] = Depends(optional_internal_identity), db: Database = Depends(get_db)):
        await access(session_id, request, user, db)
        return await db.quizzes.get_session_leaderboard(session_id)

    @app.get('/api/quiz-sessions/{session_id}/stats')
    async def stats(session_id: int, request: Request,
                     user: Optional[dict] = Depends(optional_internal_identity), db: Database = Depends(get_db)):
        session, participant = await access(session_id, request, user, db)
        if participant and session['status'] != 'finished':
            raise HTTPException(403, 'Stats are available after the game finishes')
        return await db.quizzes.get_session_stats(session_id)

    @app.get('/api/quiz-sessions/{session_id}/results')
    async def session_results(session_id: int, request: Request,
                              user: Optional[dict] = Depends(optional_internal_identity), db: Database = Depends(get_db)):
        """Get comprehensive session results including all participants, scores, and accuracy."""
        session, participant = await access(session_id, request, user, db)
        if participant and session['status'] != 'finished':
            raise HTTPException(403, 'Results are available after the game finishes')
        results = await db.quizzes.get_session_full_results(session_id)
        if not results:
            raise HTTPException(404, 'Session results not found')
        if participant:
            def _sanitize_participant(row: Dict[str, Any]) -> Dict[str, Any]:
                cleaned = {k: v for k, v in row.items() if k != 'user_id'}
                if row['id'] != participant['id']:
                    cleaned['answers'] = []
                return cleaned

            results = {
                **results,
                'participants': [_sanitize_participant(p) for p in results['participants']],
            }
        return results

    @app.get('/api/quiz-sessions/user/history')
    async def user_quiz_history(current_user: dict = Depends(require_internal_identity), db: Database = Depends(get_db)):
        """Get all quiz sessions taken by the authenticated user."""
        return await db.quizzes.get_user_quiz_history(current_user['id'])

    @app.get('/api/quiz-sessions/{session_id}/ws-token')
    @limiter.limit('60/minute', key_func=quiz_participant_rate_limit_key)
    @limiter.limit(QUIZ_GAMEPLAY_NETWORK_LIMIT)
    async def ws_ticket(session_id: int, request: Request,
                         user: Optional[dict] = Depends(optional_internal_identity), db: Database = Depends(get_db)):
        _, participant = await access(session_id, request, user, db)
        try:
            ticket = issue_quiz_ws_ticket(session_id, 'player' if participant else 'host',
                participant['id'] if participant else user['id'], participant['token_hash'] if participant else '')
        except ValueError:
            raise HTTPException(503, 'WebSocket signing is not configured')
        return {'token': ticket, 'expires_in': QUIZ_WS_TTL}

    @app.websocket('/ws/quiz/{session_id}')
    async def quiz_socket(websocket: WebSocket, session_id: int):
        claims = verify_quiz_ws_ticket(session_id, websocket.query_params.get('token', ''))
        session = await db.quizzes.get_session_by_id(session_id)
        if not claims or not session:
            await websocket.close(code=1008)
            return
        if claims['role'] == 'host':
            user = await db.users.get_user_by_id(claims['actor_id'])
            allowed = user and (session['host_id'] == user['id'] or is_content_admin(user))
        else:
            participant = await db.quizzes.get_participant(session_id, claims['actor_id'])
            allowed = participant and participant['token_hash'] == claims.get('credential')
        if not allowed:
            await websocket.close(code=1008)
            return
        client_id = str(uuid4())
        actor_key = f"{claims['role']}:{claims['actor_id']}"
        if not await quiz_manager.connect(session_id, client_id, websocket, actor_key=actor_key):
            return
        try:
            await websocket.send_json({'type': 'session_state', 'status': session['status']})
            if session['status'] == 'finished':
                await websocket.close(code=1000)
                return
            while True:
                data = await asyncio.wait_for(
                    websocket.receive_text(),
                    timeout=quiz_manager.WS_RECEIVE_TIMEOUT_SECONDS,
                )
                if len(data) > 1024:
                    await websocket.close(code=1009)
                    break
                try:
                    payload = json.loads(data)
                    if isinstance(payload, dict) and payload.get('type') == 'ping':
                        await websocket.send_json({'type': 'pong'})
                except ValueError:
                    continue
        except asyncio.TimeoutError:
            try:
                await websocket.close(code=1001)
            except Exception:
                pass
        except WebSocketDisconnect:
            pass
        finally:
            quiz_manager.disconnect(session_id, client_id)
