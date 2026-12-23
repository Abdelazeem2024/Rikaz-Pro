# Rikaz Pro — import regression harness (phase 1)

This folder tests the **import path the app actually runs**, not a copy of it.

`index.html` is loaded as-is (with the license file merged the same way `copy-dist.js`
merges it before packaging) inside a real DOM (jsdom). `window.__TAURI__.core.invoke`
is wired to a SQLite file through `lib/backend.mjs`, which reproduces the commands in
`src-tauri/src/main.rs` — same SQL, same `BEGIN/COMMIT/ROLLBACK` in `kv_atomic`,
`journal_mode=WAL` on the same database file.

So `importData()` (index.html:5458), `idbAtomic()` (1396), `buildBackupData()` (5425),
`autoBackupRun()` (5544) and `refreshDash()` run unmodified. Only the OS surfaces a
headless test cannot have are replaced: the file pickers, the WebView chrome, and
`confirm`/`prompt`, which the test answers the way a user would.

## Run it

```
cd tests/import-regression
npm install          # once: jsdom
node --no-warnings run.mjs                 # every case
node --no-warnings run.mjs --group=C       # one group (A/B/C/D/E/F)
node --no-warnings run.mjs --only=C8,E1    # named cases
node --no-warnings mutate.mjs              # prove the guards catch reintroduced defects
```

Exit code is 0 only when every case passes. Output:

- `results/cases.csv` — one row per case: status, checks passed/failed, failure text
- `results/checks.csv` — one row per assertion (107 of them)
- `results/evidence/<case>.json` — dialogs shown, toasts shown, counts, balances, diffs
- `results/mutations.csv` — each deliberate defect and whether the guard caught it
- `results/tmp/<case>/` — the database file each case ran against

`--app=/path/to/rosetta_desktop-main` points the harness at another checkout.

## What the groups cover

| group | what it proves |
|---|---|
| A | a valid current export lands: record counts, per-client balances, dashboard tiles, settings |
| B | an export from the old version does not wipe stores it never heard of |
| C | a missing / empty / truncated / non-object / non-array / id-less / duplicate / binary file leaves the existing data alone |
| D | the cancel paths of the replace / safety-copy dialogs really abort, and the delete path removes only what the file lacks |
| E | a failure inside the transaction and a SIGKILL mid-transaction both leave no partial import |
| F | the daily auto-backup writes a real complete file, and restoring it is executed and verified |
| mutations | each guard fails when its defect is reintroduced, and passes on the untouched app |

## Adding a case

Append to `lib/cases.mjs`. A case gets `ctx` with `ctx.app` (the loaded page),
`ctx.be` (the database), `ctx.pre` (the pre-import machine state) and
`ctx.check(name, ok, detail)`. Fixtures live in `lib/fixtures.mjs`; the yardstick
(balances, screen totals, expected post-import state) is in `lib/expect.mjs` and is
computed from the source file, never from the app.

## What this harness does not prove

- The compiled Rust binary on Windows: no Rust toolchain and no Windows machine here.
  `main.rs` is exercised through a faithful SQLite mirror, not as a built binary.
- The MSI install and the upgrade path, and the real 4 GB RAM case.
- The real export file produced by the customer's old version. The fixture is
  synthetic, built from the backup format `buildBackupData()` writes. Drop a real
  old-version export into `lib/fixtures.mjs` as soon as one exists.
