#!/usr/bin/env python3
"""Negative controls for the Rust trust-boundary tests.

A test whose first run is green has never been seen red, so nothing yet says it can fail. Each control below
puts one defect back into src-tauri/src/main.rs, runs the one test that is supposed to catch it, and requires
that test to FAIL. Three outcomes are treated as a failure of the control itself, not of the product:

  * the mutation did not apply (the source text is not there any more - the code moved, and this control is
    stale);
  * the crate did not compile (a mutation that breaks the build proves nothing about the test);
  * the test still passed (the test is vacuous - it does not read what its name says it reads).

The file is restored after every control, and the run ends with the tree byte-identical to how it started.
"""
import hashlib
import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
MAIN = ROOT / "src-tauri" / "src" / "main.rs"
MANIFEST = ROOT / "src-tauri" / "Cargo.toml"

# (row, what the defect is, exact source text, replacement, test that must catch it)
CONTROLS = [
    (
        "R-085",
        "read order: drop ORDER BY id, so the rows come back in whatever order the plan gives",
        '"SELECT data FROM kv_store WHERE store = ?1 ORDER BY id"',
        '"SELECT data FROM kv_store WHERE store = ?1"',
        "rows_come_back_in_a_defined_order",
    ),
    (
        # Planner-independent companion to the control above: dropping ORDER BY only
        # changes the result under a plan that does not already scan (store, id), so
        # this one reverses the order outright and must fail under every plan.
        "R-085",
        "read order: reverse ORDER BY id, so the rows come back in the opposite order",
        '"SELECT data FROM kv_store WHERE store = ?1 ORDER BY id"',
        '"SELECT data FROM kv_store WHERE store = ?1 ORDER BY id DESC"',
        "rows_come_back_in_a_defined_order",
    ),
    (
        "R-065",
        "startup order: initialise the database before the integrity check instead of after it",
        "    check(conn)?;\n    init_db(conn, db_path)",
        "    init_db(conn, db_path)?;\n    check(conn)?;\n    Ok(())",
        "nothing_is_written_before_the_integrity_check",
    ),
    (
        "R-069",
        "record size: lift the 32 MiB cap on one record",
        "const MAX_DATA_BYTES: usize = 32 * 1024 * 1024;",
        "const MAX_DATA_BYTES: usize = usize::MAX;",
        "a_record_over_the_byte_cap_is_refused_and_the_message_names_the_cap",
    ),
    (
        "R-069",
        "store name: lift the 64 character cap",
        "const MAX_STORE_LEN: usize = 64;",
        "const MAX_STORE_LEN: usize = 4096;",
        "a_store_name_over_the_cap_is_refused_and_the_message_names_it",
    ),
    (
        "R-075",
        "file size: lift the 256 MiB cap on a backup file",
        "const MAX_BACKUP_BYTES: usize = 256 * 1024 * 1024;",
        "const MAX_BACKUP_BYTES: usize = usize::MAX;",
        "a_file_over_the_cap_is_refused_and_the_message_names_the_cap",
    ),
    (
        # CI230: WHERE json_valid(data) did not stop SQLite evaluating json_type
        # inside an OR branch on a corrupt row ("malformed JSON", cargo 53/54).
        # Unguarding one json_type must make the balance test fail again.
        "CI230",
        "corrupt row: drop the CASE json_valid guard on one json_type in the balance aggregate",
        "(store='invoices' AND ((CASE WHEN json_valid(data) THEN json_type(data,'$.net') END) NOT IN ('integer','real')",
        "(store='invoices' AND (json_type(data,'$.net') NOT IN ('integer','real')",
        "balance_totals_match_the_frontend_rules",
    ),
    (
        "R-075",
        "symlink: stop refusing a symlink that sits under a valid backup name",
        "        Ok(md) if md.file_type().is_symlink() => Err(format!(",
        "        Ok(md) if md.file_type().is_symlink() && false => Err(format!(",
        "a_symlink_under_a_valid_backup_name_is_refused",
    ),
]


def sha(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run_test(name: str):
    # The filter is a substring of the test path on purpose: cargo prints tests as `tests::<fn>`, and --exact
    # with a bare function name would select nothing and exit 0 - the control would read as vacuous.
    proc = subprocess.run(
        ["cargo", "test", "--manifest-path", str(MANIFEST), name],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
    )
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


def main() -> int:
    if not MAIN.exists():
        print(f"main.rs not found at {MAIN}", file=sys.stderr)
        return 2

    original = MAIN.read_text(encoding="utf-8")
    before = sha(MAIN)
    failures = []

    for row, what, old, new, test in CONTROLS:
        count = original.count(old)
        if count != 1:
            failures.append(f"{row} {test}: mutation target appears {count} times in main.rs, expected once ({what})")
            print(f"STALE  {row}  {test}  ({count} matches)")
            continue

        MAIN.write_text(original.replace(old, new, 1), encoding="utf-8")
        try:
            code, out = run_test(test)
        finally:
            MAIN.write_text(original, encoding="utf-8")

        if "could not compile" in out or "error[" in out:
            failures.append(f"{row} {test}: the mutated crate did not compile, so the control proves nothing")
            print(f"BROKEN {row}  {test}  (mutation does not compile)")
            continue

        if "running 1 test" not in out:
            failures.append(f"{row} {test}: the filter selected no single test, so the control measured nothing")
            print(f"NO-MATCH {row}  {test}  (filter selected no single test)")
            continue

        if code == 0:
            failures.append(
                f"{row} {test}: the test still passed with the defect in place - it does not read what its name says"
            )
            print(f"VACUOUS {row}  {test}  (test passed with the defect in place)")
        elif "test result: FAILED" in out:
            print(f"KILLED {row}  {test}  (test failed as it should with the defect in place)")
        else:
            failures.append(f"{row} {test}: the run failed without reporting a failing test")
            print(f"BROKEN {row}  {test}  (run failed without a failing test)")

    after = sha(MAIN)
    if after != before:
        failures.append("main.rs was not restored byte-for-byte after the controls")
        print("RESTORE FAILED: main.rs changed", file=sys.stderr)

    print()
    if failures:
        print(f"{len(failures)} control(s) failed:")
        for f in failures:
            print("  - " + f)
        return 1
    print(f"all {len(CONTROLS)} controls killed their test; main.rs restored ({before[:12]})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
