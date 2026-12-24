#!/usr/bin/env python3
"""Seed a large, valid SQLite database for the R-025 kill-during-migration job.

Extracted from acceptance.yml, where this was an inline `python -c` one-liner:
the size, the free-space requirement and the failure message now live in one
reviewable place instead of inside a workflow string.

The database is the app's own shape (kv_store) with one huge row, so the
Roaming->Local copy on first launch has a real window to be killed inside,
and a completed copy opens as a valid database.

Free space is checked BEFORE writing: the seed itself plus the copy the app
is about to make both have to fit, or the job would fail mid-copy for a
reason that has nothing to do with R-025. A short disk is a named failure
with both numbers, in seconds.

Usage: python .github/ci/seed-large-db.py <db-path> [--bytes N]
"""
import argparse
import os
import shutil
import sqlite3
import sys

DEFAULT_BYTES = 300_000_000
# Seed file + the migration copy of it + SQLite/page overhead headroom.
FREE_SPACE_FACTOR = 2.2


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("db", help="path of the database file to create")
    ap.add_argument("--bytes", type=int, default=DEFAULT_BYTES,
                    help="size of the seeded payload row (default %(default)s)")
    args = ap.parse_args()

    db = os.path.abspath(args.db)
    directory = os.path.dirname(db) or "."
    os.makedirs(directory, exist_ok=True)

    need = int(args.bytes * FREE_SPACE_FACTOR)
    free = shutil.disk_usage(directory).free
    print(f"seed-large-db: need {need:,} free bytes "
          f"(seed {args.bytes:,} x {FREE_SPACE_FACTOR} for the migration copy), "
          f"have {free:,} on {directory}")
    if free < need:
        print(f"FAIL seed-large-db: not enough free space to seed {db}: "
              f"need {need:,} bytes, have {free:,}. "
              f"The R-025 copy could not complete on this runner either.",
              file=sys.stderr)
        return 2

    if os.path.exists(db):
        os.remove(db)
    conn = sqlite3.connect(db)
    try:
        conn.execute(
            "create table kv_store(store text, id text, data text, "
            "primary key(store,id))"
        )
        conn.execute(
            "insert into kv_store values(?,?,?)",
            ("invoices", "big", "x" * args.bytes),
        )
        conn.commit()
    finally:
        conn.close()

    size = os.path.getsize(db)
    if size < args.bytes:
        print(f"FAIL seed-large-db: seeded file is {size:,} bytes, "
              f"smaller than the {args.bytes:,}-byte payload it must carry",
              file=sys.stderr)
        return 2
    print(f"seeded: {size:,} bytes at {db}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
