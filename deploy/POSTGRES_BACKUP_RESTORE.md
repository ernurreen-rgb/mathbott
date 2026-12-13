# PostgreSQL backup and restore drill

Run `bot/scripts/postgres_backup.py` with the backend Python dependencies and
PostgreSQL clients installed. Use the same PostgreSQL major version as the
source when possible. `pg_dump` must not be older than the source server, and
the restore server/client must not be older than the dump client. The production
drill on 2026-11-02 used PostgreSQL **18.6** throughout.

The tool reads only explicitly supplied environment variables. It does not load
`.env` files and never falls back to `DATABASE_URL`. Connection URLs and passwords
are passed to clients through their libpq environment variables, not argv/logs.
Neon requires its **direct/unpooled** endpoint for this workflow.

## Create a backup

Inject the direct source URL from the secret store as
`MATHBOT_BACKUP_SOURCE_URL`. If a trusted shell already contains the direct
`DATABASE_MIGRATION_URL`, PowerShell can copy it without printing its value:

```powershell
$env:MATHBOT_BACKUP_SOURCE_URL = $env:DATABASE_MIGRATION_URL
python bot/scripts/postgres_backup.py backup --output C:\private-backups\snapshot-20261102
```

If PostgreSQL clients are not on PATH, put `--pg-bin` **before** the subcommand:

```powershell
python bot/scripts/postgres_backup.py --pg-bin 'C:\Program Files\PostgreSQL\18\bin' backup --output C:\private-backups\snapshot-20261102
```

The output directory must be new. Keep it in a private location outside the
checkout. On Windows, use a parent with restricted ACLs; POSIX directory/file
modes alone do not restrict Windows access. The tool creates:

- `database.dump`: PostgreSQL custom-format archive of the entire `public` schema.
- `manifest.json`: archive SHA-256, exported snapshot time, schema/content
  fingerprints, and all current migration checksums in `bot/migrations/postgres/` (seven migrations as of `0007_trial_test_folders`; six at the time of the 2026-11-02 drill). No source URL/password.

The exporter holds a **REPEATABLE READ, READ ONLY** transaction open, exports its
snapshot and uses that same snapshot for `pg_dump --snapshot` and row fingerprints.
Live writes can continue. Table row order is canonicalized using the C collation;
column position checks ignore physical gaps left by dropped columns. Failed or
interrupted output without a completed manifest is not a valid bundle. Existing
directories are never overwritten, including incomplete attempts.

The database archive contains application data. `backups/` and `*.dump` are
gitignored, but the operational copy should remain outside Git. CI uses only
synthetic databases and uploads only its JUnit report.

## Restore into a separate empty database

Create a **new** database on an isolated server/Neon test branch. Its name must
match `mathbot_restore_[a-z0-9_]+`, for example `mathbot_restore_20261102`. Keep
the default empty `public` schema. Use an owner role with permission to create
the restored objects, and inject that database's direct URL as
`MATHBOT_RESTORE_TARGET_URL`. The script does not create/drop databases.

First run the read-only preflight:

```powershell
python bot/scripts/postgres_backup.py restore --backup C:\private-backups\snapshot-20261102
```

It verifies the archive digest, target name, source/target distinction, server
version and absence of user relations/functions. Even an existing empty table
causes refusal. It does not seed or migrate the target.

Then apply the already reviewed bundle to that empty target:

```powershell
python bot/scripts/postgres_backup.py restore --backup C:\private-backups\snapshot-20261102 --apply
```

`pg_restore` uses `--single-transaction --exit-on-error --no-owner --no-privileges
--no-tablespaces`. No `--clean` or `--create` is used. Only the public-schema
creation TOC entry is omitted because the fresh target already has that schema.
An error rolls back the restore transaction, including earlier DDL/data. A second
restore to the now populated target is refused.

After restoration the tool checks every table's row count/content digest, schema
definitions (columns, constraints, indexes, functions, views, triggers, sequence
definitions), local migration checksums and identity/serial sequence positions.
It reads source/target only for verification. A post-restore verification failure
leaves the target isolated for inspection; it does not delete or repair anything.
The test database must remain offline while the drill runs. Client/database
exception details are suppressed to prevent credentials/data entering logs.

## Manual restore verification

Automated regression suites and the CI restore job were removed on 2026-11-05.
Use the backup and restore commands above against a new, isolated empty target
when a recovery drill is needed. The restore tool still verifies archive,
schema/content/migration checksums and sequence positions, and refuses to
overwrite an existing target. Historical drill results below remain evidence of
the release at that date.

## Nightly backups to Google Drive

[`.github/workflows/db-backup.yml`](../.github/workflows/db-backup.yml) runs every night at
21:30 UTC (02:30 in Kazakhstan) and on demand (Actions → Database backup → Run workflow). It:

1. dumps production with `postgres_backup.py backup` from the direct Neon URL;
2. restores the bundle with `restore --apply` into a throwaway PostgreSQL 18 service, which
   checks every table, the schema, the migrations and the sequences;
3. encrypts the bundle (`qazmath/` with `database.dump` and `manifest.json`) as
   `qazmath-YYYY-MM-DD.tar.gpg` (GnuPG, AES-256, passphrase);
4. copies it to Google Drive `QazMath backups/daily/`, and on the 1st of a month also to
   `QazMath backups/monthly/`;
5. deletes daily copies older than 60 days. Monthly copies are kept.

The repository is public, so nothing stays on GitHub: no artifacts, and the logs show only
totals. The Drive remote uses the `drive.file` scope, so the workflow sees only the files it
created, not the rest of the Drive. A failed run sends GitHub's failed-workflow email. GitHub
turns off scheduled workflows in a public repository after 60 days without activity; turn it
back on from the Actions page if that happens.

The **Резервтік көшірме** block on `/admin/ops` shows the latest run (result, start, length, a
link to it), the last successful backup, and a warning when the latest run failed or no backup
has succeeded for 36 hours. The API reads the runs from the public GitHub API
([`bot/services/backup_status.py`](../bot/services/backup_status.py)) and keeps the answer for
10 minutes; `GITHUB_API_TOKEN` on the API project is optional.

### One-time setup

On a computer with `gh` signed in to the repository:

1. Install rclone and connect Google Drive (the second command opens the browser; sign in to
   the Google account whose Drive keeps the backups):

   ```powershell
   winget install Rclone.Rclone
   rclone config create gdrive drive scope=drive.file
   ```

2. Store three repository secrets. Pipe the values straight into `gh` so they are never shown:
   - `RCLONE_CONFIG`: `rclone config show gdrive | gh secret set RCLONE_CONFIG`
   - `BACKUP_PASSPHRASE`: a long random passphrase, for example from a file:
     `Get-Content <passphrase file> -Raw | gh secret set BACKUP_PASSPHRASE`
   - `BACKUP_DATABASE_URL`: the direct (unpooled) Neon URL of the production database, signed in
     as the read-only role `qazmath_backup`. Do not paste the owner's URL: the secret only needs to
     read, and a leaked owner password could change or delete data. Create the role and set the
     secret in one go (the password is generated there and never shown):
     `bot\venv\Scripts\python.exe bot\scripts\create_backup_role.py path\to\production.env`
     (keep the env file outside the repository working tree and delete temporary copies afterwards).
     The role reads every table and sequence in `public`, including ones later migrations add, and
     can write nothing; run the script again to give it a new password. Each backup checks this and
     its run summary says "Database role: read-only" (a warning otherwise).

   Keep the passphrase in a password manager as well, not on the same Drive: the backups
   cannot be decrypted without it.

3. Run the workflow once (`gh workflow run db-backup.yml`) and check the run summary and the
   new file on Drive.

### Restore from a Google Drive copy

1. Download the `.tar.gpg` file from Google Drive.
2. Decrypt and unpack it (Git Bash on Windows has both `gpg` and `tar`); `gpg` asks for the
   passphrase:

   ```bash
   gpg --decrypt --output qazmath.tar qazmath-2026-12-02.tar.gpg
   tar -xf qazmath.tar
   ```

3. Restore the `qazmath` bundle into a new empty database as described in
   [Restore into a separate empty database](#restore-into-a-separate-empty-database),
   with `--backup qazmath`.

## Scope and recorded production drill

The 2026-11-02 production snapshot restored **44 tables / 2,155 rows**, with
matching schema/data/migration checksums and **38 sequence positions**. A new user
ID was generated only in the restored database and its insert was rolled back.
The source had no writes. The local restore server was authenticated, bound to
loopback, kept in an ACL-restricted private directory and stopped after the drill.

This is a logical `public`-schema recovery drill. It does not include S3 image
bytes, database roles/ACLs/tablespaces, other schemas, provider point-in-time
recovery, or a switch of production traffic. Scheduled off-site copies are the nightly
Google Drive backups above; S3 image bytes still have no backup of their own.

Client contracts: [pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html),
[pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html),
[official Ubuntu client packages](https://www.postgresql.org/download/linux/ubuntu/).
