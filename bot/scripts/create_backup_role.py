"""Create (or give a new password to) the read-only database role of the nightly backup, and put
its URL into the GitHub secret BACKUP_DATABASE_URL (.github/workflows/db-backup.yml).

The backup only reads, so it should not hold the owner's password: a leaked secret would then let
someone change or delete data. The role made here can read every table and sequence in the
public schema, today's and the ones later migrations add (default privileges of the owner), and
nothing else; every session it opens is read-only as well.

Run it yourself, from the repository root, with the owner's direct URL in an env file
(DATABASE_URL_UNPOOLED=...) and the GitHub CLI signed in:

    bot\\venv\\Scripts\\python.exe bot\\scripts\\create_backup_role.py bot\\.env.prod.test

The password is generated here and goes straight to `gh secret set`; it is never printed or
written to disk. Running the script again gives the role a new password (rotation) and updates
the secret. --no-secret skips GitHub (for a test server).
"""
from __future__ import annotations

import argparse
import re
import secrets
import subprocess
import sys
import time
from pathlib import Path
from typing import Dict, List
from urllib.parse import quote, urlsplit, urlunsplit

import psycopg
from psycopg import sql

DEFAULT_ROLE = "qazmath_backup"
SECRET = "BACKUP_DATABASE_URL"
REPOSITORY = "ernurreen-rgb/mathbott"
ROLE_NAME_RE = re.compile(r"^[a-z][a-z0-9_]{2,40}$")
WRITE_PRIVILEGES = "INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER"


class RoleSetupError(Exception):
    """Something the person running the script has to fix; the message never holds a secret."""


def env_value(path: Path, name: str) -> str:
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith(name + "="):
            value = line.split("=", 1)[1].strip().strip('"').strip("'")
            if value:
                return value
    raise RoleSetupError(f"{name} is missing in {path}")


def role_url(owner_url: str, role: str, password: str) -> str:
    """The owner's URL (host, database, sslmode...) with the backup role's name and password."""
    parts = urlsplit(owner_url)
    if parts.scheme not in ("postgres", "postgresql") or not parts.hostname:
        raise RoleSetupError("The owner URL is not a PostgreSQL URL")
    host = parts.hostname if ":" not in parts.hostname else f"[{parts.hostname}]"
    netloc = f"{role}:{quote(password, safe='')}@{host}" + (f":{parts.port}" if parts.port else "")
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, ""))


def setup_role(connection: psycopg.Connection, role: str, password: str) -> Dict[str, str]:
    """Create or update the role and its grants, as the owner of the tables; one transaction."""
    if not ROLE_NAME_RE.fullmatch(role):
        raise RoleSetupError(f"Unsafe role name: {role!r}")
    owner, database = connection.execute("SELECT current_user, current_database()").fetchone()
    exists = connection.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (role,)).fetchone() is not None
    name = sql.Identifier(role)
    statements: List[sql.Composable] = [
        sql.SQL("{} ROLE {} WITH LOGIN CONNECTION LIMIT 3 PASSWORD {}").format(
            sql.SQL("ALTER" if exists else "CREATE"), name, sql.Literal(password)),
        sql.SQL("ALTER ROLE {} SET default_transaction_read_only = on").format(name),
        sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(sql.Identifier(database), name),
        sql.SQL("GRANT USAGE ON SCHEMA public TO {}").format(name),
        sql.SQL("GRANT SELECT ON ALL TABLES IN SCHEMA public TO {}").format(name),
        sql.SQL("GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO {}").format(name),
        # Tables and sequences later migrations add (they run as the owner) are readable too.
        sql.SQL("ALTER DEFAULT PRIVILEGES FOR ROLE {} IN SCHEMA public GRANT SELECT ON TABLES TO {}").format(
            sql.Identifier(owner), name),
        sql.SQL("ALTER DEFAULT PRIVILEGES FOR ROLE {} IN SCHEMA public GRANT SELECT ON SEQUENCES TO {}").format(
            sql.Identifier(owner), name),
    ]
    with connection.transaction():
        for statement in statements:
            connection.execute(statement)
    return {"role": role, "owner": owner, "database": database, "action": "updated" if exists else "created"}


def check_read_only(connection: psycopg.Connection) -> Dict[str, int]:
    """Run as the backup role: everything readable, nothing writable. Raises on any gap."""
    tables = ("FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
              "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')")
    # Materialized first: has_sequence_privilege() raises on anything but a sequence, and the
    # planner may otherwise call it before the relkind filter.
    sequences = ("FROM (WITH s AS MATERIALIZED (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                 "WHERE n.nspname = 'public' AND c.relkind = 'S') SELECT oid FROM s) c WHERE true")
    report = {
        "tables": connection.execute(f"SELECT count(*) {tables}").fetchone()[0],
        "unreadable_tables": connection.execute(
            f"SELECT count(*) {tables} AND NOT has_table_privilege(c.oid, 'SELECT')").fetchone()[0],
        "writable_tables": connection.execute(
            f"SELECT count(*) {tables} AND has_table_privilege(c.oid, %s)", (WRITE_PRIVILEGES,)).fetchone()[0],
        "unreadable_sequences": connection.execute(
            f"SELECT count(*) {sequences} AND NOT has_sequence_privilege(c.oid, 'SELECT')").fetchone()[0],
        "writable_sequences": connection.execute(
            f"SELECT count(*) {sequences} AND has_sequence_privilege(c.oid, 'UPDATE')").fetchone()[0],
        "can_create_in_schema": int(connection.execute(
            "SELECT has_schema_privilege('public', 'CREATE')").fetchone()[0]),
        "can_create_schema": int(connection.execute(
            "SELECT has_database_privilege(current_database(), 'CREATE')").fetchone()[0]),
        "read_only_sessions": int(connection.execute(
            "SELECT current_setting('default_transaction_read_only') = 'on'").fetchone()[0]),
    }
    problems = [key for key in ("unreadable_tables", "writable_tables", "unreadable_sequences",
                                "writable_sequences", "can_create_in_schema", "can_create_schema") if report[key]]
    if not report["read_only_sessions"]:
        problems.append("read_only_sessions")
    if problems:
        raise RoleSetupError("The backup role is not read-only as expected: " + ", ".join(problems))
    # The backup's own first steps: a read-only snapshot it can export to pg_dump.
    with connection.transaction():
        connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        connection.execute("SELECT pg_export_snapshot()").fetchone()
    return report


def connect_as_role(url: str, attempts: int = 10) -> psycopg.Connection:
    """A new role can take a few seconds to reach every Neon compute."""
    for attempt in range(attempts):
        try:
            return psycopg.connect(url, connect_timeout=15, autocommit=True)
        except psycopg.OperationalError:
            if attempt == attempts - 1:
                raise RoleSetupError("Could not sign in as the backup role") from None
            time.sleep(3)
    raise RoleSetupError("Could not sign in as the backup role")


def store_secret(url: str, repository: str) -> None:
    result = subprocess.run(["gh", "secret", "set", SECRET, "--repo", repository],
                            input=url.encode("utf-8"), stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if result.returncode != 0:
        raise RoleSetupError(f"gh secret set {SECRET} failed; sign in with `gh auth login` and run the script again")


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("env_file", type=Path, help="env file with DATABASE_URL_UNPOOLED (the owner's direct URL)")
    parser.add_argument("--role", default=DEFAULT_ROLE)
    parser.add_argument("--repo", default=REPOSITORY)
    parser.add_argument("--no-secret", action="store_true", help="do not touch GitHub (test servers)")
    args = parser.parse_args(argv)
    try:
        owner_url = env_value(args.env_file, "DATABASE_URL_UNPOOLED")
        password = secrets.token_urlsafe(32)
        with psycopg.connect(owner_url, connect_timeout=20) as owner:
            done = setup_role(owner, args.role, password)
        print(f"Role {done['role']} {done['action']} in {done['database']} (tables owned by {done['owner']}).")
        url = role_url(owner_url, args.role, password)
        with connect_as_role(url) as connection:
            report = check_read_only(connection)
        print(f"Checked as {args.role}: reads all {report['tables']} tables and their sequences, "
              "can write nothing, sessions are read-only.")
        if args.no_secret:
            print("GitHub secret not changed (--no-secret).")
        else:
            store_secret(url, args.repo)
            print(f"GitHub secret {SECRET} in {args.repo} now uses {args.role}.")
        return 0
    except RoleSetupError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    except psycopg.Error as exc:
        # Server messages name objects, never the password (it is sent only inside CREATE/ALTER ROLE).
        print(f"Database error: {type(exc).__name__}: {str(exc).splitlines()[0] if str(exc) else ''}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
