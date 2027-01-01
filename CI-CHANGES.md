# CI build route and R-074 Stage 1 - what changed

> **Historical (superseded in part, 2026-12-22):** R-074 Stage 2 has landed — the page has zero
> inline `on*=` handlers (delegated listeners) and the policy carries `script-src-attr 'none'`.
> `style-src 'unsafe-inline'` remains for inline styles (named split). The Stage-1 body below is
> the record of that earlier work, not current state.

> **Note (cut6):** the body below was written against an earlier tree than the one it ships in. The document
> is kept as the record of that work; where it names a hash, a line or a workflow file, treat the tree as the
> source of truth, not this page. The two text anchors it mentions (tests/updater/harness.mjs and
> tests/real-bytes/download-cap.mjs) have both been re-anchored since: harness.mjs now slices to
> `const PW_MIN_LEN=` by name, and tests.yml calls download-cap with `--mutate=cap`.

**Tree this document ships in: index.html sha256
80bf0c5dce707702c889c4eb846ceddacc5a39d39646730de31ade3b986f3b2d (1.1.76).**

The work below was written against an earlier tree, `1242c7ee7984d75a7945f2af84b05f510791274b1bb320355ef5ddbbdf6574b8`,
and references to that hash in this document are the tree the work started on, not the tree it ships in. The files
here were taken whole from that work and assembled onto this tree; `index.html` was not touched by the assembly.

Prepared 20 Dec 2026. **Not pushed, no repository created, nothing uploaded, no build delivered.**

## The build route (the twelve rows)

| path | change | why |
|---|---|---|
| `.github/workflows/tests.yml` | repaired | Its `installer-acceptance` job could not have run: it built with `--release --feed-url ...` (the release path ignores the flags and requires the empty dependency set), so the job that was supposed to prove the installer never got to the installer. The repaired job carries the seeded-database steps and the debug build path the flags need. |
| `.github/workflows/acceptance.yml` | new | The two conditions a hosted image does not have: WebView2 removed with no internet (R-033), and a kill inside the Roaming-to-Local copy (R-025). Dispatch only. |
| `.github/workflows/build.yml` | removed — build merged into `tests.yml` | Superseded: tests and build are one run in `tests.yml` (validation only, no publish/release step; the light MSI is uploaded as an artifact). The old `build.yml` still in the repository must be deleted manually on upload, since a modified-files package cannot delete files. |
| `.github/ci/` | new | `msi-lib.ps1`, `kill-mid-copy.ps1`, `rust-negative-controls.py`, `app-version.mjs`, `bump-version.mjs`. |
| `.gitignore` | new | `node_modules/`, `dist/`, `src-tauri/target/`, harness evidence and tmp, `*.pem`. Without it the first push commits a 2 GB `target/`. |

## R-074 Stage 1 (the CSP and the eval)

| path | change | why |
|---|---|---|
| `copy-dist.js` | the page's inline script becomes `dist/app.js`; `license.cjs` becomes `dist/license-module.js`, a real script defining a factory; the shim's one `new Function(...)` call is replaced | code built from a string is code a policy cannot allow without `'unsafe-eval'`. |
| `tools/update/csp.cjs` | new: builds the policy and stamps `app.security.csp` | `connect-src` has to name the host the updater actually fetches from, and that host is a build-time fact. |
| `src-tauri/tauri.conf.json` | `csp` only | `script-src 'self'`, handler permission moved to `script-src-attr 'unsafe-inline'`, `media-src 'self'`, and `connect-src` with no bare `https:`. |
| `tests/csp/page-under-policy.mjs` | new | the case that loads the built page in Chromium under the shipped policy, presses a real button, and asks the page's own licence loader for its module. |

**Stage 1 is a named partial, not the row.** It closes: code built from a string, executable inline `<script>`
blocks, the bare `https:` outbound channel, and the licence module's inability to load. It leaves the 267 inline
handler attributes, permitted by `script-src-attr 'unsafe-inline'`, so an injected event handler still runs. That is
Stage 2, a page refactor.

## R-078's size cap (real bytes)

`tests/real-bytes/download-cap.mjs` measures the cap on a real stream in a real browser: a TLS server on the port the
page's policy allows, a signed manifest declaring 1 MiB, and a body that keeps sending. The jsdom harness cannot do
this - it never consumes the body, so the loop writes nothing and the cap never engages. The mutation is anchored on
the guard in the streaming loop, and it disables the condition rather than deleting lines.

## The shop's data across the update

`tests/real-bytes/seed-and-read.mjs` seeds a database and reads it back after the move. The migration itself
(checkpoint, count comparison, rename, marker) is in `src-tauri/src/main.rs` and its proof is the Rust test plus the
acceptance job's kill-inside-the-copy run - not this harness.
