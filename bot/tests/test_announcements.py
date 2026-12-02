"""Announcements from the admin panel: modules map banner and push to every device.

Run from bot/: python -m pytest tests/test_announcements.py

The checks, the push loop and the modules map wiring run without a database. The route tests
need TEST_DATABASE_URL (see tests/postgres_test_db.py); without it they are skipped.
"""
import base64
import os
import time
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
from cryptography.hazmat.primitives import serialization
from fastapi import FastAPI
from py_vapid import Vapid
from slowapi import Limiter
from slowapi.util import get_remote_address

import storage
from postgres_test_db import PostgresTestCase
from routes.admin.announcements import register_announcement_routes
from routes.announcements import setup_announcements_routes
from routes.modules import setup_modules_routes
from services import announcements as service
from services.announcements import (
    AnnouncementValidationError,
    admin_announcement,
    announcement_for_user,
    clean_body,
    clean_client_request_id,
    clean_link_path,
    clean_title,
    deliver_push,
    push_payload,
)
from utils.cache import cache

SUPER = "ann-super@example.com"
REVIEWER = "ann-reviewer@example.com"
EDITOR = "ann-editor@example.com"
STUDENT = "ann-student@example.com"
OTHER = "ann-other@example.com"
REQUEST_ID = "3f2c9a1e-8b7d-4e21-9c55-0a1b2c3d4e5f"


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _vapid_environment() -> dict:
    vapid = Vapid()
    vapid.generate_keys()
    private_key = vapid.private_key.private_numbers().private_value.to_bytes(32, "big")
    public_key = vapid.public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return {"VAPID_PUBLIC_KEY": _b64url(public_key), "VAPID_PRIVATE_KEY": _b64url(private_key)}


def _device(name: str) -> dict:
    return {
        "endpoint": f"https://fcm.googleapis.com/fcm/send/{name}",
        "p256dh": _b64url(b"\x04" + bytes(64)),
        "auth": _b64url(bytes(16)),
    }


class CleaningTests(unittest.TestCase):
    def test_titles_are_one_trimmed_line_of_at_most_80_characters(self):
        self.assertEqual(clean_title("  Жаңа   модуль\nқосылды  "), "Жаңа модуль қосылды")
        self.assertEqual(clean_title("<b>Тест</b> & «сынақ»"), "<b>Тест</b> & «сынақ»")  # Shown as text, not HTML.
        self.assertEqual(clean_title("Bidi‮txet​"), "Biditxet")
        self.assertEqual(len(clean_title("ә" * 80)), 80)
        for bad in ["", "   ", "​", "ә" * 81]:
            with self.assertRaises(AnnouncementValidationError, msg=repr(bad)):
                clean_title(bad)

    def test_bodies_keep_paragraphs_and_stay_within_300_characters(self):
        self.assertEqual(clean_body("Бірінші жол\r\n\r\n\r\n\r\nЕкінші\tжол  "), "Бірінші жол\n\nЕкінші жол")
        self.assertEqual(clean_body("a\x00b\x07c"), "abc")
        self.assertEqual(len(clean_body("б" * 300)), 300)
        for bad in ["", "\n\n", "б" * 301]:
            with self.assertRaises(AnnouncementValidationError, msg=repr(bad)):
                clean_body(bad)

    def test_links_are_paths_inside_the_site(self):
        for good in ["/modules", "/modules/3", "/trial-test?tab=history", "/lessons/5#task-2", "/quizzes/%D0%B0"]:
            self.assertEqual(clean_link_path(good), good)
        self.assertIsNone(clean_link_path(""))
        self.assertIsNone(clean_link_path(None))
        self.assertEqual(clean_link_path("  /modules/1 "), "/modules/1")
        for bad in [
            "https://evil.example.com", "//evil.example.com", "/\\evil.example.com", "javascript:alert(1)",
            "modules/1", "/api/admin/roles", "/api", "/./api/x", "/../etc", "/a b", "/a\tb", "/a\"onmouseover=x",
            "/<script>", "/" + "a" * 200,
        ]:
            with self.assertRaises(AnnouncementValidationError, msg=bad):
                clean_link_path(bad)

    def test_request_ids(self):
        self.assertEqual(clean_client_request_id(REQUEST_ID), REQUEST_ID)
        for bad in ["", "short", "x" * 65, "has space in it", "../../../../"]:
            with self.assertRaises(AnnouncementValidationError, msg=bad):
                clean_client_request_id(bad)

    def test_push_payload_opens_the_link_or_the_modules_map(self):
        self.assertEqual(
            push_payload({"id": 7, "title": "T", "body": "B", "link_path": "/modules/2"}),
            {"title": "T", "body": "B", "url": "/modules/2", "tag": "announcement-7", "open": True},
        )
        self.assertEqual(push_payload({"id": 8, "title": "T", "body": "B", "link_path": None})["url"], "/modules")
        self.assertFalse(push_payload({"id": 8, "title": "T", "body": "B", "link_path": None})["open"])

    def test_a_delivery_can_be_resumed_when_partial_or_stalled(self):
        row = {"id": 1, "title": "T", "body": "B", "push_status": "partial"}
        self.assertTrue(admin_announcement(row)["push"]["can_resume"])
        self.assertTrue(admin_announcement({**row, "push_status": "sending", "push_updated_at": "2020-01-01 00:00:00"})["push"]["can_resume"])
        with patch("services.announcements.time.time", return_value=1767225600.0 + 30):  # 2026-01-01 00:00:30 UTC
            fresh = admin_announcement({**row, "push_status": "sending", "push_updated_at": "2026-01-01 00:00:00"})
        self.assertFalse(fresh["push"]["can_resume"])
        self.assertFalse(admin_announcement({**row, "push_status": "done"})["push"]["can_resume"])
        self.assertTrue(admin_announcement({**row, "ended_at": None})["active"])
        self.assertFalse(admin_announcement({**row, "ended_at": "2026-01-01 00:00:00"})["active"])


class _FakeAnnouncements:
    """push delivery state in memory, with the same claim rules as the repository."""

    def __init__(self, device_count, *, status="sending"):
        self.devices = [{"id": i + 1, **_device(f"d{i + 1}")} for i in range(device_count)]
        self.cursor = 0
        self.status = status
        self.totals = {"sent": 0, "failed": 0, "removed": 0}
        self.active = None
        self.dismissed = set()
        self.get_active = AsyncMock(side_effect=lambda: self.active)

    async def claim_push_batch(self, announcement_id, limit):
        if self.status != "sending":
            return []
        batch = [device for device in self.devices if device["id"] > self.cursor][:limit]
        if batch:
            self.cursor = batch[-1]["id"]
        return batch

    async def record_push_results(self, announcement_id, *, sent, failed, removed):
        self.totals["sent"] += sent
        self.totals["failed"] += failed
        self.totals["removed"] += removed

    async def finish_push(self, announcement_id, status):
        if self.status == "sending":
            self.status = status

    async def is_dismissed(self, announcement_id, user_id):
        return (announcement_id, user_id) in self.dismissed


class _FakeDb:
    def __init__(self, announcements):
        self.announcements = announcements
        self.push = MagicMock()
        self.push.delete_endpoints = AsyncMock(return_value=0)


ANNOUNCEMENT = {"id": 5, "title": "Жаңа модуль", "body": "Геометрия модулі қосылды.", "link_path": "/modules/4"}


class DeliveryTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        patcher = patch("services.announcements._vapid_key", return_value=object())
        patcher.start()
        self.addCleanup(patcher.stop)

    async def test_every_device_gets_it_once_and_expired_ones_are_removed(self):
        state = _FakeAnnouncements(5)
        db = _FakeDb(state)
        seen = []

        async def sender(device, payload, **kwargs):
            seen.append(device["id"])
            self.assertEqual(payload["tag"], "announcement-5")
            self.assertEqual(kwargs["ttl"], service.PUSH_TTL_SECONDS)
            return {2: "gone", 4: "failed"}.get(device["id"], "sent")

        result = await deliver_push(db, ANNOUNCEMENT, sender=sender, batch_size=2)
        self.assertEqual(result, {"status": "done", "sent": 3, "failed": 1, "removed": 1})
        self.assertEqual(sorted(seen), [1, 2, 3, 4, 5])
        self.assertEqual(state.totals, {"sent": 3, "failed": 1, "removed": 1})
        self.assertEqual(state.status, "done")
        db.push.delete_endpoints.assert_awaited_once_with([_device("d2")["endpoint"]])

        # Running it again (a second request for the same delivery) sends nothing.
        again = await deliver_push(db, ANNOUNCEMENT, sender=sender, batch_size=2)
        self.assertEqual(again["sent"], 0)
        self.assertEqual(len(seen), 5)

    async def test_running_out_of_time_leaves_a_resumable_partial_delivery(self):
        state = _FakeAnnouncements(5)
        db = _FakeDb(state)
        ticks = iter([0, 0, 50, 50])
        sender = AsyncMock(return_value="sent")
        result = await deliver_push(db, ANNOUNCEMENT, sender=sender, batch_size=2, time_budget_seconds=40,
                                    clock=lambda: next(ticks))
        self.assertEqual(result, {"status": "partial", "sent": 2, "failed": 0, "removed": 0})
        self.assertEqual(state.status, "partial")

        state.status = "sending"  # What «Жалғастыру» does (repository.resume_push).
        rest = await deliver_push(db, ANNOUNCEMENT, sender=sender, batch_size=2)
        self.assertEqual(rest, {"status": "done", "sent": 3, "failed": 0, "removed": 0})
        self.assertEqual(sorted(call.args[0]["id"] for call in sender.await_args_list), [1, 2, 3, 4, 5])

    async def test_no_devices(self):
        state = _FakeAnnouncements(0)
        result = await deliver_push(_FakeDb(state), ANNOUNCEMENT, sender=AsyncMock())
        self.assertEqual(result, {"status": "done", "sent": 0, "failed": 0, "removed": 0})


class BannerLookupTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)

    async def test_the_active_announcement_is_read_once_a_minute_and_hidden_once_dismissed(self):
        state = _FakeAnnouncements(0)
        state.active = {"id": 9, "title": "T", "body": "B", "link_path": None, "created_at": "2026-12-01 10:00:00",
                        "push_status": "done"}
        db = _FakeDb(state)
        first = await announcement_for_user(db, 1)
        self.assertEqual(first, {"id": 9, "title": "T", "body": "B", "link_path": None, "created_at": "2026-12-01 10:00:00"})
        self.assertEqual(await announcement_for_user(db, 2), first)
        self.assertEqual(state.get_active.await_count, 1)

        state.dismissed.add((9, 3))
        self.assertIsNone(await announcement_for_user(db, 3))
        self.assertEqual(await announcement_for_user(db, None), first)  # Signed out: no dismissal to look up.

    async def test_no_announcement(self):
        state = _FakeAnnouncements(0)
        self.assertIsNone(await announcement_for_user(_FakeDb(state), 1))

    async def test_a_failing_lookup_never_breaks_the_modules_map(self):
        state = _FakeAnnouncements(0)
        state.get_active = AsyncMock(side_effect=RuntimeError("relation does not exist"))
        with self.assertLogs("services.announcements", level="ERROR"):
            self.assertIsNone(await announcement_for_user(_FakeDb(state), 1))


class ModulesMapShapeTests(unittest.IsolatedAsyncioTestCase):
    """The banner rides on GET /api/modules/map; the plain list stays for older pages."""

    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)

    async def test_the_map_carries_the_announcement_only_when_asked(self):
        state = _FakeAnnouncements(0)
        state.active = {"id": 3, "title": "T", "body": "B", "link_path": "/modules/1", "created_at": "2026-12-01 10:00:00"}
        db = _FakeDb(state)
        db.curriculum = MagicMock()
        db.curriculum.get_all_modules = AsyncMock(return_value=[{"id": 1, "name": "M1", "description": "", "icon": "",
                                                                  "sort_order": 0}])
        db.curriculum.get_all_sections = AsyncMock(return_value=[])
        app = FastAPI()
        app.state.db = db
        limiter = Limiter(key_func=get_remote_address)
        app.state.limiter = limiter
        setup_modules_routes(app, db, limiter)
        with patch.dict(os.environ, {"ENVIRONMENT": "development"}):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://map.test") as client:
                plain = await client.get("/api/modules/map")
                wrapped = await client.get("/api/modules/map", params={"include": "announcement"})
        self.assertIsInstance(plain.json(), list)
        self.assertEqual(wrapped.json()["modules"], plain.json())
        self.assertEqual(wrapped.json()["announcement"]["id"], 3)
        self.assertEqual(wrapped.json()["announcement"]["link_path"], "/modules/1")


class AnnouncementRouteTests(PostgresTestCase):
    environment = _vapid_environment()

    async def asyncSetUp(self):
        await super().asyncSetUp()
        cache.clear()
        self.addCleanup(cache.clear)
        self.users = {}
        for email in (SUPER, REVIEWER, EDITOR, STUDENT, OTHER):
            self.users[email] = await self.db.users.create_user_by_email(email)
        await self.db.users.set_admin_with_role(email=SUPER, is_admin=True, role="super_admin")
        await self.db.users.set_admin_with_role(email=REVIEWER, is_admin=True, role="reviewer")
        await self.db.users.set_admin_with_role(email=EDITOR, is_admin=True, role="content_editor")

    def _client(self):
        app = FastAPI()
        app.state.db = self.db
        limiter = Limiter(key_func=get_remote_address)
        app.state.limiter = limiter
        setup_modules_routes(app, self.db, limiter)
        setup_announcements_routes(app, self.db, limiter)
        register_announcement_routes(app, self.db, limiter)
        return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://announcements.test")

    async def _banner(self, client, email):
        response = await client.get("/api/modules/map", params={"email": email, "include": "announcement"})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["announcement"]

    def _body(self, **fields):
        return {"title": "Жаңа модуль", "body": "Геометрия модулі қосылды.", "link_path": "/modules/1",
                "send_push": True, "client_request_id": REQUEST_ID, **fields}

    async def test_a_super_admin_publishes_once_and_every_device_is_told(self):
        await self.db.push.save_subscription(self.users[STUDENT]["id"], **_device("student-phone"))
        await self.db.push.save_subscription(self.users[STUDENT]["id"], **_device("student-laptop"))
        await self.db.push.save_subscription(self.users[OTHER]["id"], **_device("expired"))
        sent = []

        async def sender(device, payload, **_):
            sent.append((device["endpoint"].rsplit("/", 1)[1], payload["title"], payload["url"]))
            return "gone" if device["endpoint"].endswith("expired") else "sent"

        with patch("services.announcements.send_push", sender):
            async with self._client() as client:
                first = await client.post("/api/admin/announcements", params={"email": SUPER}, json=self._body())
                self.assertEqual(first.status_code, 200, first.text)
                # The same request again (a double click): nothing new is published or sent.
                again = await client.post("/api/admin/announcements", params={"email": SUPER}, json=self._body())
                listing = await client.get("/api/admin/announcements", params={"email": REVIEWER})
                banner = await self._banner(client, STUDENT)

        body = first.json()
        self.assertTrue(body["created"])
        self.assertEqual(body["delivery"], {"status": "done", "sent": 2, "failed": 0, "removed": 1})
        announcement = body["announcement"]
        self.assertEqual(announcement["push"]["status"], "done")
        self.assertEqual((announcement["push"]["sent"], announcement["push"]["failed"], announcement["push"]["removed"]),
                         (2, 0, 1))
        self.assertEqual(announcement["created_by_email"], SUPER)
        self.assertTrue(announcement["active"])
        self.assertEqual(sorted(sent), [("expired", "Жаңа модуль", "/modules/1"),
                                        ("student-laptop", "Жаңа модуль", "/modules/1"),
                                        ("student-phone", "Жаңа модуль", "/modules/1")])

        self.assertFalse(again.json()["created"])
        self.assertIsNone(again.json()["delivery"])
        self.assertEqual(again.json()["announcement"]["id"], announcement["id"])

        self.assertEqual(listing.status_code, 200, listing.text)
        self.assertEqual([item["id"] for item in listing.json()["items"]], [announcement["id"]])
        self.assertFalse(listing.json()["can_send"])
        self.assertEqual(listing.json()["push"], {"enabled": True, "devices": 2, "students": 1})

        self.assertEqual(banner, {"id": announcement["id"], "title": "Жаңа модуль", "body": "Геометрия модулі қосылды.",
                                  "link_path": "/modules/1", "created_at": announcement["created_at"]})
        async with self.connect() as connection:
            async with connection.execute("SELECT endpoint FROM push_subscriptions ORDER BY id") as cursor:
                endpoints = [row[0] for row in await cursor.fetchall()]
        self.assertEqual([e.rsplit("/", 1)[1] for e in endpoints], ["student-phone", "student-laptop"])

    async def test_only_a_super_admin_may_send_and_end(self):
        async with self._client() as client:
            for email in (REVIEWER, EDITOR, STUDENT):
                response = await client.post("/api/admin/announcements", params={"email": email}, json=self._body())
                self.assertEqual(response.status_code, 403, email)
            for email in (EDITOR, STUDENT):
                response = await client.get("/api/admin/announcements", params={"email": email})
                self.assertEqual(response.status_code, 403, email)
            created = await client.post("/api/admin/announcements", params={"email": SUPER},
                                        json=self._body(send_push=False))
            announcement_id = created.json()["announcement"]["id"]
            self.assertEqual(created.json()["announcement"]["push"]["status"], "none")
            refused = await client.post(f"/api/admin/announcements/{announcement_id}/end", params={"email": REVIEWER})
            self.assertEqual(refused.status_code, 403)
            listing = await client.get("/api/admin/announcements", params={"email": SUPER})
        self.assertTrue(listing.json()["can_send"])

    async def test_bad_input_is_refused(self):
        async with self._client() as client:
            for fields in [
                {"title": ""}, {"title": "ә" * 81}, {"body": "б" * 301}, {"link_path": "https://evil.example.com"},
                {"link_path": "javascript:alert(1)"}, {"link_path": "//evil.example.com"}, {"client_request_id": "x"},
            ]:
                response = await client.post("/api/admin/announcements", params={"email": SUPER}, json=self._body(**fields))
                self.assertEqual(response.status_code, 422, fields)
        async with self.connect() as connection:
            async with connection.execute("SELECT COUNT(*) FROM announcements") as cursor:
                self.assertEqual((await cursor.fetchone())[0], 0)

    async def test_students_close_the_banner_for_themselves_and_admins_end_it_for_everyone(self):
        async with self._client() as client:
            created = await client.post("/api/admin/announcements", params={"email": SUPER},
                                        json=self._body(send_push=False, link_path=None))
            announcement_id = created.json()["announcement"]["id"]
            self.assertEqual((await self._banner(client, STUDENT))["id"], announcement_id)

            dismissed = await client.post(f"/api/announcements/{announcement_id}/dismiss", params={"email": STUDENT})
            self.assertEqual(dismissed.json(), {"dismissed": True})
            again = await client.post(f"/api/announcements/{announcement_id}/dismiss", params={"email": STUDENT})
            self.assertEqual(again.json(), {"dismissed": True})
            missing = await client.post("/api/announcements/999999/dismiss", params={"email": STUDENT})
            self.assertEqual(missing.json(), {"dismissed": False})
            unsigned = await client.post(f"/api/announcements/{announcement_id}/dismiss")
            self.assertEqual(unsigned.status_code, 401)

            cache.clear()  # Another API instance: the dismissal comes from the database.
            self.assertIsNone(await self._banner(client, STUDENT))
            self.assertEqual((await self._banner(client, OTHER))["id"], announcement_id)
            listing = await client.get("/api/admin/announcements", params={"email": SUPER})
            self.assertEqual(listing.json()["items"][0]["dismissed_count"], 1)

            ended = await client.post(f"/api/admin/announcements/{announcement_id}/end", params={"email": SUPER})
            self.assertEqual(ended.status_code, 200, ended.text)
            self.assertFalse(ended.json()["announcement"]["active"])
            self.assertEqual(ended.json()["announcement"]["ended_by_email"], SUPER)
            self.assertIsNone(await self._banner(client, OTHER))
            self.assertEqual((await client.post("/api/admin/announcements/999999/end", params={"email": SUPER})).status_code, 404)

    async def test_a_new_announcement_replaces_the_previous_one(self):
        async with self._client() as client:
            first = await client.post("/api/admin/announcements", params={"email": SUPER},
                                      json=self._body(send_push=False, title="Бірінші"))
            second = await client.post("/api/admin/announcements", params={"email": SUPER},
                                       json=self._body(send_push=False, title="Екінші",
                                                       client_request_id="b1c2d3e4-0000-4000-8000-000000000002"))
            self.assertEqual((await self._banner(client, STUDENT))["title"], "Екінші")
            listing = await client.get("/api/admin/announcements", params={"email": SUPER})
        items = {item["id"]: item for item in listing.json()["items"]}
        self.assertFalse(items[first.json()["announcement"]["id"]]["active"])
        self.assertTrue(items[second.json()["announcement"]["id"]]["active"])

    async def test_a_delivery_that_ran_out_of_time_is_resumed_where_it_stopped(self):
        for index in range(5):
            await self.db.push.save_subscription(self.users[STUDENT]["id"], **_device(f"device-{index}"))
        sent = []

        async def sender(device, payload, **_):
            sent.append(device["endpoint"])
            return "sent"

        original = service.deliver_push
        runs = []

        async def deliver(db, row, **kwargs):
            runs.append(row["id"])
            if len(runs) == 1:
                ticks = iter([0, 0])  # One batch of two, then the time budget is gone.
                clock = lambda: next(ticks, 100)  # noqa: E731
            else:
                clock = time.monotonic
            return await original(db, row, batch_size=2, clock=clock, **kwargs)

        with patch("services.announcements.send_push", sender), patch("routes.admin.announcements.deliver_push", deliver):
            async with self._client() as client:
                created = await client.post("/api/admin/announcements", params={"email": SUPER}, json=self._body())
                self.assertEqual(created.status_code, 200, created.text)
                self.assertEqual(created.json()["delivery"], {"status": "partial", "sent": 2, "failed": 0, "removed": 0})
                announcement_id = created.json()["announcement"]["id"]
                self.assertTrue(created.json()["announcement"]["push"]["can_resume"])
                self.assertEqual(len(sent), 2)

                resumed = await client.post(f"/api/admin/announcements/{announcement_id}/push/resume",
                                            params={"email": SUPER})
                self.assertEqual(resumed.status_code, 200, resumed.text)
                done = await client.post(f"/api/admin/announcements/{announcement_id}/push/resume",
                                         params={"email": SUPER})
        self.assertEqual(resumed.json()["delivery"], {"status": "done", "sent": 3, "failed": 0, "removed": 0})
        self.assertEqual(resumed.json()["announcement"]["push"]["sent"], 5)
        self.assertEqual(resumed.json()["announcement"]["push"]["status"], "done")
        self.assertEqual(len(sent), 5)
        self.assertEqual(len(set(sent)), 5)
        self.assertEqual(done.status_code, 409)

    async def test_without_push_keys_only_the_banner_is_published(self):
        await self.db.push.save_subscription(self.users[STUDENT]["id"], **_device("phone"))
        sender = AsyncMock(return_value="sent")
        with patch.dict(os.environ, {"VAPID_PUBLIC_KEY": "", "VAPID_PRIVATE_KEY": ""}), \
                patch("services.announcements.send_push", sender):
            async with self._client() as client:
                created = await client.post("/api/admin/announcements", params={"email": SUPER}, json=self._body())
                listing = await client.get("/api/admin/announcements", params={"email": SUPER})
                banner = await self._banner(client, STUDENT)
        self.assertEqual(created.json()["announcement"]["push"]["status"], "disabled")
        self.assertIsNone(created.json()["delivery"])
        sender.assert_not_awaited()
        self.assertFalse(listing.json()["push"]["enabled"])
        self.assertEqual(banner["title"], "Жаңа модуль")

    async def test_the_modules_map_works_before_migration_0029(self):
        async with storage.connect(self.database_url) as connection:
            await connection.execute("DROP TABLE announcement_dismissals")
            await connection.execute("DROP TABLE announcements")
            await connection.commit()
        async with self._client() as client:
            self.assertIsNone(await self._banner(client, STUDENT))
            listing = await client.get("/api/admin/announcements", params={"email": SUPER})
            self.assertEqual(listing.status_code, 503)
            dismissed = await client.post("/api/announcements/1/dismiss", params={"email": STUDENT})
            self.assertEqual(dismissed.json(), {"dismissed": False})


if __name__ == "__main__":
    unittest.main()
