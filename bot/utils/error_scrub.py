"""Cleaning error reports before they are stored, and grouping repeats of the same error.

Error text can carry personal data: an email in a URL or in a database error, a token in a query
string. Everything stored in error_log goes through scrub(); paths lose their query string and
their numeric ids, so the same error on /lessons/12 and /lessons/40 is one group.
"""
from __future__ import annotations

import hashlib
import re

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
# JWTs, hex digests, long base64/urlsafe strings: tokens, signatures, session ids.
_JWT = re.compile(r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*")
_TOKEN = re.compile(r"(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])")
_SECRET_QUERY = re.compile(r"(?i)\b(token|key|secret|password|signature|sig|code|email)=([^&\s\"']+)")
_DIGITS = re.compile(r"\d+")
_ID_SEGMENT = re.compile(r"/\d+(?=/|$)")
_SPACES = re.compile(r"\s+")


def scrub(text: object, limit: int) -> str:
    """Text without emails, tokens and secret query values, cut to `limit` characters."""
    value = str(text or "")
    value = _JWT.sub("[token]", value)
    value = _EMAIL.sub("[email]", value)
    value = _SECRET_QUERY.sub(lambda match: f"{match.group(1)}=[hidden]", value)
    value = _TOKEN.sub("[token]", value)
    value = value.replace("\x00", "")
    return value[:limit]


def normalize_path(path: object) -> str:
    """A URL path for grouping and display: no origin, query or hash, numeric segments as :id."""
    value = str(path or "").strip()
    value = re.sub(r"^[a-z]+://[^/]+", "", value, flags=re.I)
    value = value.split("?", 1)[0].split("#", 1)[0] or "/"
    value = _ID_SEGMENT.sub("/:id", value)
    return scrub(value, 200)


def one_line(text: object, limit: int) -> str:
    return _SPACES.sub(" ", scrub(text, limit * 2)).strip()[:limit]


def fingerprint(source: str, name: str, message: str, path: str) -> str:
    """The same error, whatever ids or numbers its message mentions, groups into one row."""
    key = "|".join((source, name.strip(), _DIGITS.sub("#", message.strip())[:300], path))
    return hashlib.sha256(key.encode("utf-8")).hexdigest()
