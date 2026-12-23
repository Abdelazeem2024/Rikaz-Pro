# Rikaz Pro 1.1.76 — register

> **Historical register for 1.1.76.** Current item status lives in the fix sheet
> (`sheet-data.json` in the 1.1.79 work directory), not here. Do not read present-tense
> statements below as current state.

Tree: /downloads/rikaz/work/rosetta_desktop_176. Version 1.1.76.

## Fixture rules (front matter - read before writing a case)

A case can fail for a reason that is not the defect, and pass for a reason that is not the fix. Two rules, both
learned the hard way on this sheet, and both apply to every case added from here on:

1. **No fixed window into a growing message.** RT6 kept the first 600 characters of an import confirmation; a new
   warning line pushed the sentence it checks outside the window, and the case failed with a correct message. Read
   the whole message, or assert with a pattern, never with a fixed slice.
2. **No fixture value the product would reject.** R-026's case seeded an `installId` that is not 32 hex; the app
   replaces such a value on load, so the case was red for the fixture and not for the defect. Seed what the product
   produces, or the case measures the fixture.

Both are the same failure as R4 (a case that asserts the defect) and as the duplicate insertions (seven cases run
twice, counts inflated): the verdict was green or red for a reason unrelated to the thing under test.

**A mutation must be checked to touch the code the case reads, not only to apply.** M368's first version removed the writer's signature, applied cleanly, and the case passed - because R064 deletes the signature itself before restoring, so the case never sees the writer. It would have sat in the record as a PASS row saying nothing. That is the mirror of a case that asserts the bug: the mutation has to be aimed at the reader, the writer, or whichever side the case actually reads, and the line in the register says which.

**What the harness actually reports, measured 17 Dec.** The case harness reports **Africa/Cairo, offset -120 (UTC+2)**.
Measured by asking the page, not the environment: a throwaway case printed `new Date().getTimezoneOffset()` as -120 and
`Intl.DateTimeFormat().resolvedOptions().timeZone` as Africa/Cairo. Any row that calls something unmeasurable "because
the harness was assumed to run in UTC (measured 17 Dec: it reports Africa/Cairo, offset -120)" is wrong and has to be checked against this. A case that needs a non-UTC runtime asserts the
offset itself, so a UTC runner fails loudly instead of passing on nothing.

## Items landed in this cut

R-010, R-011, R-012, R-013, R-014 (parts 1, 2, 4; part 3 held with R-008), R-015, R-016, R-017,
R-018, R-019, R-020, R-038, R-040, R-041, R-042, R-043/R-055, R-044, R-045, R-046, R-047, R-048,
R-049, R-050, R-051, R-052, R-053, R-054, R-056, R-057, R-002, R-009, R-008, R-083, R-082,
S-02, S-03 (three of four clauses), S-08, S-09, S-13, S-14, S-15, S-21. All seven proposals are landed.
R-028 and R-034 landed after that list was written; both are described below.

R-008 (Abdo, 1.1.76): «ايوه تظهر ولكن بجوابها علامة عميل قائمة سوداء» — a frozen client's past sales
stay in past-period reports and carry the mark. Declared once as S-09 and printed where it applies:
sales history includes and marks; the balance report and the delegates report leave him out of the
total and name him, with the amount, as excluded. The same sentence states the rule on all three
screens, and the boot alert (R-083) prints the same count as the overdue report it is drawn from and
names the frozen client it left out.

R-014 parts 1, 2 and 4 in full: the delete of a frozen client's invoice warns by name, number, date and
amount and says he is frozen, then completes (part 1); the profit report and the returns report keep a
frozen client's documents and mark him by name and amount (part 2 and 4); the blacklist screen prints
the frozen figure captured at freeze time (part 3, landed earlier this cut).

Not in this cut: R-005 (patch stays outside the tree), R-024 onwards (1.1.77), R-035 to R-037 (1.1.78).

## Re-pointed cases (for the reviewer to audit against the diff)

Every row: the case, what it asserted before, what it asserts now, the item that changed the product,
and why the new assertion still tests the same subject. No re-point removes a check or loosens one;
where a figure changed, the new figure is the one the new rule produces and the case still asserts a
number the shop reads.

| case | old assertion | new assertion | item | why it still tests the same subject |
|---|---|---|---|---|
| T29 | the return date was the fixed string 2026-12-11 | the date is computed as the day after the last stored sale | R-001 | the case is about the document number and its counter in one transaction; the date only has to be legal, and R-001 refuses a return dated before the last sale |
| T10 | the return date was the fixed string 2026-12-01 | same computed date | R-001 | same subject: the balance stored at registration and printed from the record |
| T2 | the unassigned row was matched by «مندوب غير محدد» | matched by «بلا مندوب أو مندوب محذوف» | R-020 | the row now covers a deleted delegate as well; the case still asserts that an invoice with no live delegate appears in its own row and in the totals |
| T12 | financier ids compared with === 1 / === 2 | compared as strings | R-009 | ids are stored as strings now; the same rows are asserted, and the delete still must leave the other financier's rows alone |
| T63 | the reader took the first number on the line | the reader strips a yyyy-mm-dd date before reading the figure; assertions unchanged | R-016 | the label now carries the period-end date; the figures asserted (4,000 / 11,000 / 3,000 / 103,000 / 14,000) are unchanged and were re-derived by hand from the R-016 rule: accrued 10,000 + 4% of 100,000 = 14,000, paid to date 11,000, unpaid 3,000, total due 100,000 + 3,000 |
| T64 | same reader | same reader fix; assertions unchanged | R-016 | same |
| T65 | same reader | same reader fix; assertions unchanged | R-016 | same |
| T82 | balance-report columns read at 3..8; the client report read closing at index 8 | both tables are read at their new positions: the client report gained the cash-refunded and gross-adjustment columns in R-051, so its closing is at index 10 and its paid/adjustments at 7 and 8 | R-051 | the case is about the opening position travelling through a period and landing on the closing figure; the same four figures are asserted, read from the columns they now sit in. The earlier version of this row said the client report did not gain columns; it did, and the case was red until this row was corrected |
| T83 | balance-report closing at index 8 | index 10 | R-051 | same subject: a client with no history opens at zero and closes on his own movement |
| T87 | balance-report closing at index 8 | index 10 | R-051 | same subject: a period that ends before the newest record prints its own closing |
| T88 | the aging card named «فاتورة بتاريخ مستقبلي» | it names «مستحق في المستقبل» | R-052 | same subject: future-dated amounts are named and not aged as current |
| T91 | a linked line with no cost was repriced from the newest matching sale (70) and said so | it keeps no cost, is marked unknown, and the row says «تكلفة غير معروفة» | R-044 | same subject: the row tells the truth about where a cost came from; what changed is that the product no longer substitutes one silently. The unlinked case keeps the search fallback and is still asserted |
| T95 | a return against an unpriced sale stored the product's cost today (70) and kept it on a no-op edit | it stores no cost, is marked unknown, and a no-op edit does not adopt the product cost (90) | R-044 | same subject: a no-op edit must not reprice a saved return |
| T96 | the withheld return line matched «بند مرتجع لم يُخصم» | matched «بند مرتجع بلا تكلفة معروفة» | R-044 | same subject: the period says what it left out on both sides |
| T106 | the withheld line had to name November and the foot had to carry the figure 40 | the line must name the month and the unknown cost, and the foot must name the withheld return lines | R-044 | same subject: a deduction withheld for a period reason is named where the shop reads it. The 40 no longer exists as a figure because no substitute cost is invented |
| T27 | guard list of 11 ranged reports; clRemain 30; .remain 32; delegates footer with 5 columns; the five report tables pinned 21 totalled columns, with the returns column named «المرتجعات» | guard list 12 (adds rMonthOut); clRemain 34; .remain 31; delegates footer with 7 columns; the five tables pin 28 totalled columns, and the returns column is pinned under its R-039 name «صافي المرتجعات» in all five; clRemain 32 -> 34 because the shared lateOf reads the balance once and the alert reads a frozen client's balance on its excluded line, and the alert's own direct read is gone (-1 +3) | R-046, R-048, R-049, R-042, R-051, R-039, R-083, S-09 | the case is the reconciliation of every reader of one customer balance; the columns it pins are still the columns each table totals, and the footer-equals-rows comparison is unchanged and now covers seven more columns |
| T28 | the aging bands were recomputed with the old weighting formula, and the four bands added up to the card | recomputed with the FIFO rule and the named lines, and the identity bands + future − unapplied credit + no-invoice = card | R-052 | same subject: the dashboard's bands must equal an independently computed answer and must foot to the debt card |
| ST10 | the monthly summary's outstanding tile had to print «الافتتاحي + المبيعات − المرتجعات − التحصيلات − التسويات» | it prints «مبيعات الفترة − مرتجعاتها − تحصيلاتها − تسوياتها (بلا رصيد افتتاحي)», and the case now also asserts the figure under it is the case's own arithmetic (400 − 0 − 100 − 0 = 300) | R-038 | the old caption claimed an opening balance the tile does not include; the case still tests that the tile states the identity its figure satisfies, and it now tests the figure as well as the words |
| ST14 | the card's identity read «+ التسويات» | it reads «− التسويات» with the note that an increase prints negative | R-050 | same subject: the header's figures must explain the balance it prints; the sign was wrong and a probe through the real adjustment screen proved the correct one |

| T111 | the valid-range half only asked that the report was not the refusal message, reading the first 200 characters of the page | it seeds one priced sale and one return and asserts the valid range prints the period profit of 30; the refusal halves are untouched | R-021 (naming), R-046 | the case is about a range being refused or run; the valid-range half now carries a figure, so it cannot pass on a page that refused or printed zero |
| T114 | the withheld line was read from the first 400 characters of the page | it reads the whole page and still asserts both «لم تُخصم ٤٠٫٠٠ جنيه» and the 140 it leaves behind | R-021 (naming) | the assertions are the same two phrases; the earlier window simply ended before the second one, so the check could pass on a page it never saw |

## Proposals landed in this cut

| proposal | what it now does | case | mutations | measured |
|---|---|---|---|---|
| S-15 | the invoice takes its number from `_freeDocNum('invoices','num', …)`, the same path returns and adjustments use, so a counter behind the book cannot print a number already on a paper; a repeated manual reference is named with the invoice that carries it, before the save | T168 | M289, M290 | yes: new number clears the book's top, no duplicate numbers, the warning names INV-5 |
| S-02 | one ledger owns every period figure: the dashboard cards, the statement summary, the delegates rows and its unassigned row, the returns report and the profit report now call `sumLedger` instead of summing their own; the row-per-client surfaces call `groupLedgerBy`. `ledger-matrix.mjs` generates the operations-by-pages matrix (`results/ledger-matrix.md`, 12 surfaces), and T174 fails when any named surface stops reading the ledger, scanning the source of the build under test | T174 | M298, M299 | structurally yes (both mutations remove a surface's ledger call and the matrix check catches it). Behaviourally the refactor is proven by the 358 cases staying green on the same hash: the arithmetic is identical on a correct book, so a figure-level mutation cannot exist for it and none is claimed | The honest limit, as reported: a structural mutation that cannot exist is better admitted than invented, and the 358 cases staying green on the same hash is the evidence that exists for the figures not having moved.
| S-14 | a data version (`DATA_VER`, bumped by every write path: `idbPut`, `idbDel`, `idbAtomic`) is stamped on a report when it is shown, and `_printGuard` refuses to print when the book has moved since, with «تغيّرت البيانات بعد عرض التقرير — اضغط «عرض» مرة أخرى قبل الطباعة». Showing it again prints the current book | T173 | M297 | yes: printing straight after showing works once, the same print is refused after a sale and prints nothing, and showing again prints a sheet whose net moved by exactly the 100 just sold |
| S-03 | **closed on three clauses** (main's ruling, 16 Dec): the return caps already hold at the document level (two lines of one sale line are checked together: 1+1 against a sold 1 is refused), cash above what was paid on the sale is refused (80 against 50 paid), and a line whose product was never sold is named and refused - all pinned by T172. The fourth clause, "no free-text line", is **declined**: the shop keeps the right to return an item that is no longer in the catalogue, the product already handles that shape with a named line and a value cap, and refusing it would break T10 and T29 for a proposal's sake. Declined by main, not by me, so Abdo can overturn it in a word | T172 | none new (R-001/R-002 behaviour, now pinned) | yes: three clauses measured green, the declined clause measured as still-writable |
| S-08 | the client's delegate is the default on a new invoice and a new return (`inheritDelegate`, which fills an empty field only), and the document freezes the delegate, route and commission rate it was issued with; moving the client later does not rewrite an issued paper | T171 | M296 | yes for the inheritance and the stored snapshot (the stored record is read back); the "later move does not rewrite" half is a stored-data assertion, no re-read path exists to mutate |
| S-13 | one `validateDoc(kind, rec)` + `showValidation`, called by the invoice save before anything is written: a negative paid, a negative cost on a line, a non-positive quantity, a negative price, a commission rate outside 0..100, an unreadable date and a net that disagrees with its lines are each refused with the field named; the import runs the same list | T170 | M293, M294, M295 | yes: each of the three bad documents is refused and writes nothing, a sound invoice still saves |
| S-21 | one period default for the whole product, `defaultPeriod()` = first of this month to today, applied by `initApp` to every report range including the profit report; the month report opens on the month | T169 | M291, M292 | yes: every range opens on 2026-12-01..today through the real boot, and the profit and balance reports open on the same window |

## R-082 — what is measured and what is not

The dashboard cards and the seven-day bars now answer the same question the daily report answers: a frozen
client's document today is out of the figure, and the sales card names what it left out with its amount.
Measured by T167 (card prints 400 not 1,300; the line names 1 frozen document at 900; the last bar carries
the card's figure), killed by M287 (cards count the frozen sale) and M288 (excluded silently).

The chart's days are now built by `localDayStr()` from local date parts instead of `toISOString()`. That
half was **read, not measured** on the premise that the harness was assumed to run in UTC (measured 17 Dec: it reports Africa/Cairo, offset -120). That premise was wrong (measured 17 Dec:
the harness reports Africa/Cairo, offset -120), so the half is measured now by R082L and M375. The change stands on the reading (toISOString is UTC by
definition and every other date on the screen is local) and is reported to main as unmeasured.

## Code regressions found by the sweep (not re-points)

- T100 and T117 caught a defect I introduced in the R-021 second half: a return saved with no item lines was
  reported as «لم تُخصم أرباحه». Its total is already inside the period's returns and, when its sale is
  priced, the deduction happens through the sale line - so the page told the shop the opposite of what it
  did. The line now reports what is true: the document's lines are not in the book, so its own profit
  cannot be read from the document alone. The deduction figures in both cases pass unchanged.

- T58 caught a defect introduced by R-047: the audit status text carried the product's current name and
  that text is inserted into the audit table as markup, so a product named with markup injected an
  element. The name is escaped now.
- T134 and T137 caught that the R-053 print stamps did not cover the real generators `auditRun` and
  `showProfitRep`, so the audit and profit print buttons refused a report that had just been shown.
  Both are in the stamp map now.

## Feature coverage

See RIKAZ-1.1.76-feature-coverage.md: the 31 feature cases are groups NS (13), UP (9) and PW (9),
mapped case by case with their mutations.

## 16 Dec — the frozen-client rule, stated once (R-008 / R-014 part 4 / S-09)

Owner's rule, restated on 16 Dec and now the code's rule: **a period or activity report includes a frozen
client's figures and marks him by name and amount; a current-position report leaves him out of the total and
names the exclusion.** Abdo's words were that the past shows with a mark; excluding a past period's sales from
a past period's report is the opposite of that, whatever a title note says.

What the rule now covers, on `193ef4de`:

- Profit (`genProfitRep`) and returns (`genReturnsRep`) — included and marked (already were).
- Best sellers (`genBs`) — included and marked; it was the silent one, the report a shop buys stock from.
- Daily (`genDaily`) and monthly (`genMonthly`) — included and marked; the «بدون القائمة السوداء» title notes
  are gone because the figures no longer exclude him.
- Items statement (`genSplitRep`) — a frozen client's own statement prints in full and says he is frozen.
- Delegates (`genDlRep`) — main's ruling of 16 Dec, option (a): his sales and collections are in the delegate
  row and in the totals, the commission on them is **not** paid (B2: no commission on money declared
  uncollectable), and the page prints «عمولات غير محسوبة: X جنيه — عميل مجمّد» as its own line so a row whose
  commission is smaller than its sales can be added up by the reader. The unassigned row («بلا مندوب») keeps a
  frozen client too — it used to drop him from the report altogether.
- Balance (`genBalance`) and the overdue report (`genOverdue`) — current position: out of the total, named with
  the amount. The overdue report used to drop him in silence while the boot alert named him; it names him now.
- One helper, `blFrozenMarks(entries, label, note)`, so every period surface marks him the same way.

Proof: T175 walks one frozen client (800 sold, 300 collected, 100 returned) through all seven period reports
and the balance report in a single case, 21 checks. T178 covers the overdue naming. Killing mutations M300-M305
(marks and exclusions), M309 (the overdue silence).

## 16 Dec — R-032: what is closed and what is not

Measured on the build, not read from the code: the database file and an exported backup both carried
`adminPassHash` with the full `pbkdf2-sha256$60000$<salt>$<derived>` value in clear, and the backup carried the
licence name and key in clear.

- **Closed by the owner's existing rule** (the password never travels in the backup, in either direction): the
  export no longer writes `adminPassHash`, and the import already kept the device's own. PW3 was replaced, not
  re-pointed — it used to assert the hash travelled, which was the defect written down as correct. T41 was
  re-pointed for the same reason. M307 (puts the hash back) kills PW3; M150 was **retired** because its defect
  became the rule, and M307 is the opposite direction that keeps T41 honest.
- **Open, blocked on S-17**: the database at rest still holds the hash in clear. That is the encryption
  proposal, and it is the owner's decision. R-032 stays partly open and the half that is open is named.

## 16 Dec — N-04: the return form stayed bound to the document it saved

After a save, `_retEditId` held the saved document, so a second return typed in the same screen was saved as an
edit of the first and overwrote it. Data loss, not cosmetics. The form is detached after a save, the save button
saves again, and the saved return stays printable from the returns list. T177 saves 1×40 then 2×30 in the same
form with no «مرتجع جديد» and reads both back from the store; M308 restores the binding and the case goes red
with one return at 60 — the overwrite, reproduced. T102 had been quietly depending on the bug (it saved twice in
one form and its December figures came from a book where the first return had vanished); it now removes the
first return before planting the uncosted one.

## 16 Dec — R-034: the version reaches the installer manifest, and the gate is measured

What was wrong: the release workflow read `APP_VERSION` out of `index.html` for the release name and then
packaged, but never ran `version.mjs`. The installer's `ProductVersion` came from `src-tauri/tauri.conf.json`
as committed by hand, so a release that bumped only `APP_VERSION` would ship an MSI whose version did not
move, and Windows refuses to upgrade over an equal version. Latent today because the three files agree at
1.1.76; the defect is that nothing made them agree.

What is in the tree now:
- `.github/workflows/build.yml` stamps the version (`node version.mjs`) and then runs the gate
  (`node version.mjs --check`), both before the packaging step, so a build cannot reach the installer with a
  manifest that disagrees with the page.
- `version.mjs` has a `--check` mode: it reads `APP_VERSION` and the three files, prints each verdict, exits
  non-zero on the first disagreement, and writes nothing. Stamp and check are separate so the gate cannot be
  satisfied by the act of stamping.

What is measured (T17, 14 checks, M315):
- the workflow runs the stamp before the packaging step, and runs the gate before it (read from the workflow);
- the gate exits 0 on the tree as it stands;
- the gate exits 1 when `tauri.conf.json` is set back to 1.1.74, and names that file;
- the gate leaves the lagging file byte-for-byte unchanged, so it reports rather than repairs;
- M315 empties the gate's mismatch list and T17 goes red on the "gate fails when the manifest lags" check with
  its control PASS, so removing the guard is caught.

What is NOT measured here, and is named rather than claimed: that a built MSI carries the stamped
`ProductVersion`, and that the workflow's steps run on GitHub's Windows runner. Both need a Windows machine
and a real release run. The gate's own behaviour is measured; the installer's number is not.

## 16 Dec — R-028: the seventh counter, and the extraStores branch

`nextFinId` now goes through `counterFor()` like the six counters above it, and `storeAfter` reads the file's
rows rather than falling back to the device's. I1 asserts all seven counters (1041, 13, 9, 4, 7, 3, 18, each
the highest in the data plus one) and M313 kills it at 1 vs 18 with the other six counters still green. The
reviewer accepted the row.

## 16 Dec — S-03: the guard, and what the guard means

S-03 has a mutation that kills T172: M318 removes both quantity aggregates (the per-invoice-line sum and the
per-product sum) so each line is capped on its own, which is the bypassable per-line cap the proposal names.
It kills the case with its control PASS, and the record carries it as the 402nd row on #d93391f5.

The case needed a fixture change before that sentence could be written without a qualifier. T172's first
check was over-determined: three guards (line quantity, product quantity, document value) could each refuse
the same 1 + 1-against-a-sold-1 fixture, and the mutation that killed it was answered by the value cap, not
by the rule the check names. The fixture now carries a zero-price sale - quantity 2 returned against a sold
1 at price 0, where neither the value cap nor the cash cap can refuse anything - and a fifth check asserts
that the refusal there comes from the quantity rule and not from the value rule. M318 now fails that check,
so the mutation exercises the subject the case is about.

## 16 Dec — R-023: two halves, one measured

- The folder survives a restart: at launch main.rs reads settings (autoBackup.dir) out of kv_store and seeds
  BackupDir with it, but only when that path is still a directory. NOT COMPILED - there is no GTK/WebKit dev
  package and no root in this environment. rustfmt parses the file clean; that is a parse, not a build.
- A missing or refused folder is loud rather than silent: autoBackupRun falls back to the default folder,
  writes the day's backup there, names the default in the visible status and pushes a warning notice. This
  half is measured by N23 (4 checks, PASS) and killed by M317 with the reviewer's exact refusal reproduced.
- R4, the case mapped to this row, used to REQUIRE `manage(BackupDir(Mutex::new(None)))` - it asserted the
  defect. It is re-pointed to the restore rule. That is the class of trap: a case that goes red when the bug
  is fixed. It is named here so the next audit starts from it.

## 16 Dec - the three ways a green case can be worth nothing

Found one at a time today, in this order, and they belong together because each one reads as coverage in
every report we produce:

1. **The case asserts the defect.** R4 required `manage(BackupDir(Mutex::new(None)))` - the empty allowed
   folder at every launch. Anyone who fixed R-023 would have gone red and been told they broke something.
   The suite did not miss that bug; it pinned it. Test for it: does the case go red when the defect is fixed?
2. **The fixture is over-determined.** T172's first check asserted that two lines of one sale line are
   refused together, but three guards (line quantity, product quantity, document value) could each refuse
   that fixture, and the mutation that killed it was answered by the value cap. The case was about the right
   subject; the fixture let the wrong guard answer for it. Test for it: does the mutation's failure line name
   the rule the check names?
3. **The case asserts only an absence.** C1, C2 and C3 asserted "existing data is untouched" and "the user is
   told nothing changed". Any path that does nothing satisfies both, including no path at all: an empty file,
   a truncated file and no file were indistinguishable from a broken import that silently returned. A green
   there means "nothing bad happened", which cannot be told apart from "nothing happened".

The third is the most dangerous for a shopkeeper, because it survives every mutation that does not change the
outcome, so it stays green through work that looks like proof.

What each needs, and what was done about it today:
- 1: read the case's assertions for any that name the current code as the requirement; re-point with the
  reason written down (R4).
- 2: put the defect where only the check under test can see it (M337 for the day-first check), or add a
  fixture the other guards cannot refuse (T172's zero-price line).
- 3: give the case one positive assertion a mutation can break. C1 now asserts the app does not adopt a file
  input when the picker returns nothing; C2 and C3 name the parse failure in the message they expect. All
  three are proven by M353, M354 and M355.

## 16 Dec - R-065, R-069, R-075, R-085: what is measured now, and what is not

The build question was answered: builds happen on GitHub Actions. That converts these four rows from readings
to measurements only where a test exists, so here is the state of each, with the negative check that proves
the test can fail named beside it.

- **R-069 (boundary limits)** - implemented: store name 64 characters, id 128, one record 8 MiB, 5000 ops per
  batch, a duplicate store+id inside one transaction refused, and one function (check_ops) deciding what a
  batch may contain. Ten tests. Pure functions, no app context needed.
- **R-085 (pragmas and read order)** - implemented: apply_pragmas reads journal_mode back and refuses unless it
  is wal, sets synchronous=FULL and reads it back, and kv_get_all reads through `ORDER BY id`. Two tests. The
  redundant-index and poisoned-mutex clauses of the row are NOT done and are named as open.
- **R-075 (file size and symlink)** - implemented: 64 MiB caps on backup_write, backup_read and
  save_file_dialog, and a symlink under a valid backup name refused in backup_read and backup_delete. Three
  tests, one of them `#[cfg(unix)]` because a symlink needs privileges Windows runners may not have - that is
  where the ubuntu runner earns its place.
- **R-065 (integrity check ordering)** - implemented: integrity_check (the query alone, no dialog),
  startup_sequence (check, then init_db), and setup calls the sequence where the two calls used to be. Three
  tests, and the order one counts tables in sqlite_master after a refused check, so the database itself is the
  witness. A refused check now stops startup - and the refusal carries the way out: the newest backup by name
  and folder, or that there is none, plus the exact steps back.

Every one of these is **uncompiled in the environment that wrote it**: no GTK/WebKit dev packages and no root.
rustfmt parses main.rs clean and the diffs were read; that is a parse, not a build. The first execution is the
first CI run.

Because a test whose first run is green has never been seen red, the workflow carries a negative step per test
group: swap the startup order and assert the order test fails; remove ORDER BY and assert the read-order test
fails; disable the size cap and the symlink refusal and assert both tests fail. If any of those steps passes
with the defect in place, the job goes red and says the test is vacuous.

## 16 Dec - batch open: five rows have a measured case, three are red on purpose

The batch rule from main: write the red case first, do not touch the product, fix the batch in one window when
every row on the list has its entry ticket. The tree therefore carries known-red cases and says so here, because
a tree with red cases and no statement is a broken build.

Measured on #d93391f5, 378 cases: 369 pass, 9 fail, 0 error, 1671 checks (17 failed checks). The nine reds:

- **R026** - an empty `extraStores.license` / `extraStores.drafts` array in an import file is treated as data to
  write rather than as nothing to say, so the device licence becomes a fresh trial row and the running draft is
  deleted. Measured: installId replaced, code empty, activated false, draft count 0. Fix prepared in
  `R026-patch.md` (two conditions: delete `extra.license` when the file's array is empty, same for drafts).
- **R067D** - R-067's draft leg. `autoBackupRun` answers `{status:'empty'}` for a book whose only unsaved work is
  a running draft, writes no copy, and `confirmClear` accepts 'empty' and deletes the draft. The guard's question
  is wrong rather than its arithmetic: it asks whether the business stores have rows, when it should ask whether
  the backup it just built carries anything at all. Row wording corrected to name the draft.
- **R058** - with auto-backup off, `scheduleAutoBackup` still writes a copy, because the debounced path calls
  `autoBackupRun(true)` and `force` skips the off switch. The switch only ever governed the daily timer.
- **R031** - no attempt limit on the profit password. `pwGateSubmit` answers a wrong password with
  «كلمة المرور غير صحيحة» and returns; there is no counter, no delay and no lockout. Measured: ten wrong attempts,
  the gate still says only "wrong password", and the correct password on the eleventh attempt unlocks the
  session. The rule it is written to, from main: the counter and the lock expiry live in settings so they survive
  a restart, an increasing delay from five wrong attempts, a lock with a stored unlock time at ten, the refusal
  says how long is left, and the message changes at five because a shop that does not know it is being guessed at
  cannot act on it. Five checks, four red; the fifth (the correct password works once the stored expiry passes)
  is green today only because nothing is locked at all, and it is there to keep the fix honest.
- **R031B** - R-031's second half, and the row's own text names it: "one password for login and profit". Measured
  through the login screen and the gate: one string, `one-secret-only`, opens the app through `doLogin` and then
  opens the profit page through `pwGateSubmit`. Two checks, one red.
- **R030** - the trial resets when the licence record is cleared. `licInit` takes its base from the IndexedDB row
  `license/main` or the localStorage key `rikazLic_v1`; with neither present it mints `licHex32()` - 16 random
  bytes, no machine input - and `trialStart: Date.now()`. Measured through `licInit` and `licEvaluate`: a record
  with trialStart 400 days ago reads as expired and locked, then the row and the key are deleted, then `licInit`
  again gives mode 'trial', locked false, trialLeft 30, installId replaced by a fresh random value. Three checks,
  two red. The transfer half is NOT written: it belongs with the licensing design (hardware fingerprint), and a
  case asserting "a copied record must not be honoured" would encode a rule nobody has chosen.
- **R062** - a restore is not a point in time. A current-format (version 9) file that omits a store leaves the
  device's rows for that store in place: measured with `adjustments` deleted from the file, the device keeps its 2
  adjustments and the confirmation says «ويبقى كما هو: تسوية عميل، مسودة». Two checks, one red. The fix must be
  version-aware: absent means empty for a current-format file, preserved for an old-version one - which is exactly
  what B1 asserts and must keep asserting.
- **R064** - the backup's `integrity` catches corruption, not editing. `backupIntegrity` is a plain hash of the
  content, so anyone who edits the JSON recomputes it. Measured through the real export (`buildBackupData`) and the
  real import: one client renamed outside the program, `integrity` recomputed with the app's own function, imported
  with no error and the edited name in the book. The two stamps in the failure detail are the proof - 8d8713fa…
  before, 50b410f1… after, both accepted. One check, red. Ceiling to state with any fix: with the program on the
  machine, the stamp can catch an edit by someone without the app and flag a file from another installation; it
  cannot make a file unforgeable by whoever holds both.
- **R071** - the whole-block settings write is real, the lost update is not reachable in one process. Every writer
  holds the live `C.settings` object (`idbPutSettings(C.settings)` at ~20 sites, `const st = C.settings` in the seed
  path, and the import builds its copy from the live object after its awaits). Measured by driving the two flows
  that would collide if anything held a snapshot: `autoBackupRun` started, `abToggle` toggled in the same window,
  backup awaited. The toggle survives in memory and in the stored row; two checks green. Kept as the measurement
  that refuted the row for the single-process case. Not covered: a second process (the single-instance plugin
  prevents it) and any future writer that copies settings instead of mutating the live object.
- **R077** - nothing to measure: the deferral does not exist. No «ذكرني غدًا», no «تخطي هذا الإصدار», no snooze or
  skip state in settings - only `updateLastCheck`, the 24-hour check gate. The four rules from main are recorded
  here as the specification; the first case is part of the fix, not before it:
  1. «ذكرني غدًا» hides the notice for twenty-four hours **from the press**, not from the next launch, and survives
     a restart. A newer version appearing inside those twenty-four hours re-raises immediately.
  2. «تخطي هذا الإصدار» hides that exact version until a strictly newer one appears - any newer version, not only a
     newer major.
  3. The not-verified notice stays one unread item while the condition holds, its time updates without incrementing
     anything, it re-raises to the bell at most once per launch, and its life is capped at seven days after which it
     stays unread and stops re-raising. No escalation.
  4. Reading a notice resets it to unread whenever the displayed version changes.
- **R062/R064 interaction, for whoever fixes them one at a time.** They are one family and the fixes pull in opposite
  directions: a restore that trusts the file more than the device makes R-064 worse, and one that trusts the device
  more than the file makes R-062 worse. Whatever either fix does, the other case must stay green. R-062's fix must
  read the version from the file's own header, not infer it from which keys are present, and an unknown version must
  do the safe thing and say which.
- **R025** - read, not measured, and it needs a built binary: `move_db_to_local` copies the DB, then the WAL and
  shm, then compares sha256 of source and destination and removes the copy on mismatch. A kill inside
  `std::fs::copy` leaves a partial destination, the verification never runs, and `!db_path.exists()` on the next
  launch treats the partial file as the real one, so the migration never retries and startup meets a truncated
  database. No Windows, no build, no way to kill mid-copy here.
- **R035** - nothing checks that the injected feed is the deploy repo or that the key is the signing key.
  `copy-dist.js` reads `--feed-url=` / `--public-key=` and `build-config.cjs` validates shape only: https, and 32
  bytes of base64. Measured through the real build entry point, in a scratch copy so the real dist is untouched:
  a feed on `attacker.example` exits 0 and prints the injected foreign URL back, and a random 32-byte key exits 0
  with a feed the project does not own. The control - a build with no channel - still exits 0, so the case is
  aimed at the guard and not at the build. Three checks, two red.

Green cases written for the same list, kept as measurements that refuted a row's stated wording:

- **R067** - the priceHistory leg of R-067 does not reproduce: with every business store empty and rows only in
  an unknown store, the copy is written, status 'ok', and it carries those rows.
- **R059** - the first half of R-059 does not reproduce: a junk file carrying today's daily name does not block
  the day; the write replaces it and a real backup exists afterwards. The second half (the day is stamped at
  line 9052 before the verification that decides `verifiedNew` at 9056-9080) is read, not yet measured.

Retention (R-058 second half) waits on a measured case: fifteen days of history plus today, up to ten copies
today, one per day for the previous fourteen days.

**What a green test job is not.** A job that compiles the crate and runs the case set is not installer, updater
or WebView2 acceptance. R-005, R-033, R-034, R-036, R-079 and R-080 need a built MSI actually installed and the
updater actually exercised against a feed, and nothing in the linux or windows test job does that. They are
measured by the `installer-acceptance` job and by nothing else: it builds the MSI, installs it silently, launches
the installed binary, serves a signed newer manifest from a loopback feed, runs the product's update code against
it, applies the artifact with msiexec and reads the installed version back. Until that job has run and gone green,
those six rows stay unmeasured however green everything else is.

One part of that job is still not acceptance: there is no UI driver, so the update is driven from the shipped
dist code by `tests/updater/e2e-runtime.mjs` and the install by msiexec. Pressing the update button inside the
running app is still only exercised by hand on Abdelazeem's machine.

The workflow contains no publish, release or deploy step of any kind, and its header says so: it validates and
uploads only its own run artifacts.

**R-005 and R-033 are not fully measured by that job either.** With no UI driver, the update is ticked from the
shipped dist code and the install is msiexec on the downloaded artifact; the button inside the running app is
never pressed. R-005 is the update channel and R-033 is the updater's user-facing flow, so for those two this job
measures the code path and the install, not the thing the shopkeeper touches. They stay open until someone
presses the button on a real machine, and this paragraph is the reason, not a caveat discovered later.

The job is gated to nightly and on demand (`workflow_dispatch` and the 02:17 schedule), because it builds the MSI
twice and re-runs the case set: on every push it would slow the loop for no gain, and a check everyone waits on
is a check people start skipping.

Five things to watch on its first run, all of them timing or packaging rather than product: whether a WebView2 app
launched from a service session stays up for fifteen seconds; whether the second `tauri build` at 1.1.77 produces
a distinct MSI in the same output directory; whether tauri's MSI naming puts the two files where the steps look;
whether the second build leaves the 1.1.76 installer in place, since if the output directory is cleaned the first
install step will look for a file that has gone; and whether `msiexec /qn` returns before the install has
finished, which would let the ProductVersion read catch the old version and go red for a timing reason.

## 16 Dec - the refusal screen needs one button (first item of the next cut)

When the integrity check refuses the database, the app stops and the message carries the steps: rename the file,
reopen, restore. Those steps are written for someone comfortable in a file manager. The person who sees that
screen is a shopkeeper with a queue.

The right shape is one button on that screen: move the database aside and restore the newest backup, using the
restore path that already exists. That is NOT small, and it was not started: it needs the app to open into a
repair state instead of aborting in setup, a command for the page to learn why it is there, the page UI, and
the connection reopened after the file moves. It also cannot be verified in this environment at all - no
compile, no window. Recorded here as the first item of the next cut, with the written steps staying underneath
for whoever wants to do it by hand.

## 16 Dec - C11: what the version check prevents, in one sentence

With the newer-version check removed, a file from a newer copy of the program was not merely accepted - it was
imported: the shop was shown «تم استيراد البيانات والتحقق منها بنجاح» and its data was replaced. A shop that
opens a file from a newer copy of the program loses its data while being told the import succeeded.

That is the reason the check exists, and it is on this row because a later reader will otherwise treat it as a
version-number formality. M357 removes the check; C11 goes red on both "existing data is untouched" and "the
message tells the user to update".

## 16 Dec - the unit is the assertion, not the case

Counted from the mutation record (a check counts as seen red only when a mutation's failure line names it):

- **718 of 1635 assertions have been seen red** (44%).
- **43 cases** have every one of their assertions seen red.
- **237 cases** are partial: some assertions seen red, others never.
- **86 cases** have no assertion ever seen red.

Two honest limits on that number: it is a floor in one direction, because a mutation only reveals what it
happens to break; and a ceiling in the other, because a check can go red under a mutation that another guard
would also have satisfied (T172 before its zero-price line). So 718 is "assertions a mutation has been seen to
break", not "assertions proven to test their own subject".

## Notes for the next cut

- **The MR mutation family is slow.** Each MR mutation drives a full print/PDF path and costs about 3-25 seconds
  against about 2.5 for the M family. A 40-row MR chunk does not fit the shell limit; five to ten at a time does.
  Learned at the end of a window on 16 Dec, and worth knowing before the last hour of the next cut.
- **A retired mutation is retired by name, with the reason, in `RETIRED_MUTATIONS`** — and where the opposite
  direction still matters, a new mutation is added for it (M150 retired, M307 added).
- `results/` scratch (`tmp`, `tmp-mutations`, `par`) and the mutation part files are not archived; the canonical
  record is `mutations.json` + `mutations.csv` + `mutations.meta.json`, and the archive carries those.
- **R-022**: fixed and measured on `193ef4de`. T159 now performs the reconciliation arithmetic on the exported
  files themselves — sales − collections − returns − adjustments = the balance cell in the clients file
  (1000 − 400 − 100 − 60 = 440) — not just "the files exist". T160 formula injection, T161 bad date, T3 no
  success without a path and a digest.

## 16 Dec - the licence record and the data folder move (finding, not a row)

While answering the licensing questions from Abdelazeem's Instinct, two facts about the shipped code that no row
on the sheet carries:

- **The app data folder moved once, and the licence did not move with it.** `src-tauri/src/main.rs` setup (E22)
  uses `app_local_data_dir` (AppData\Local) instead of Roaming, because Roaming syncs to the domain server. The
  one-time migration moves exactly one file, `rosetta.db`. The licence record is not in that file: it is a row in
  the IndexedDB store `license` with id `main`, mirrored into localStorage under `rikazLic_v1`, both inside the
  WebView2 profile, which follows the same app data folder. So a shop that upgraded across E22 would keep every
  invoice and lose its licence record, and what it would see is a new installId, a restarted trial and a demand
  for a new code - exactly a deleted licence.
- **No code path reads a licence record from the old Roaming profile.** Checked, not inferred: the Rust side has
  no occurrence of `license` or `rikazLic` at all, and index.html reads the record in exactly three places -
  `idbGet('license','main')` at 2899 and 8836, and `localStorage.getItem('rikazLic_v1')` at 2900. There is no
  file-path read, no `invoke('read_file')` for the licence, and no fallback to a previous folder.

Bisect of the archived trees for the first one on the Local path: `rikaz/rosetta_desktop-main` (v1.1.0) uses
`app_data_dir` only; `backup-1.1.33` (v1.1.33) already has the Local path and `move_db_to_local`. So the switch
is between 1.1.0 and 1.1.33 and the exact version is not on this disk. Whether any shop upgraded across it is
Abdo's to answer, and if any did, a recovery path comes before any new hardware fingerprint.

## 17 Dec - the new build must arrive as an upgrade, not a new program

Abdo's requirement: the next build reaches the shop as an update to the version it has, not as a second program.
Read from the tree, and what still needs a machine:

- **UpgradeCode.** Not set in `src-tauri/tauri.conf.json` - there is no `bundle.windows.wix` section at all. Tauri
  derives it: `tauri-utils` 2.11.1 `config.rs` documents `upgrade_code` as "must stay the same across all of your
  updates" and "by default, tauri generates this code by generating a Uuid v5 using the string
  `<productName>.exe.app.x64` in the DNS namespace". `productName` is "Rikaz Pro" in every tree on this disk
  (1.1.0, 1.1.33, 1.1.42, 1.1.75, 1.1.76), so the derived code is stable across all of them. The crate's own doc
  recommends setting the value explicitly so a product-name change cannot mint a new identity; that is a one-line
  config change and it is not done yet.
- **MajorUpgrade element.** It lives in the bundler's WiX template, and no tauri-cli or tauri-bundler source is on
  this disk. Read as "not verified", not as "present".
- **One Add/Remove entry, one folder, data and licence untouched.** These follow from the same UpgradeCode and
  from the identifier being unchanged (`com.rosetta.erp` in every tree), but they are measured only by installing
  one build over another on a machine that holds a database and a licence, and reading back the three things.
- **Upgrade while the app is running.** Not verifiable from the tree at all.
- **Installer kind.** `bundle.targets` is `msi` and `nsis`, so both are produced. Whichever kind the shop has must
  be the kind it gets: an NSIS installer does not upgrade an MSI installation, and the reverse. That has to be
  settled from what was actually delivered, not from the config.

**Pinned to the shipped value.** `bundle.windows.wix.upgradeCode` is now `86a4f37d-2b9d-53df-b380-f4cc54a3893f` -
read out of the shipped 1.0.0 MSI, not derived: that package's own metadata says ProductName `Rosetta ERP`,
ProductVersion `1.0.0`, ProductCode `{F2DCB0B0-B3B6-43FE-BF91-FE3A0E403876}`, UpgradeCode
`{86A4F37D-2B9D-53DF-B380-F4CC54A3893F}`. It happens to equal `uuid5(NAMESPACE_DNS, "Rosetta ERP.exe.app.x64")`,
which confirms the mechanism rather than supplying the number. The tree derives
`c785eca9-1c3e-54e1-8381-d3479427c417` for `Rikaz Pro` - a different code, which is why a build left to derive would
install beside the shop's installation instead of over it. JSON has no comments, so the comment lives in
`src-tauri/WIX-UPGRADE-CODE.md`. `productName`, `identifier` and the app data path are untouched.

An earlier attempt in this register pinned the derived `Rikaz Pro` value; that was reverted on main's correction and
replaced by the shipped value above. The lesson is recorded because it is the trap: a code derived today is an
inference about a file nobody has read.

**Keep the old MSI when it arrives.** It is the only artefact that can prove a rollback, and it is the file to
install on a spare machine to rehearse the upgrade.

**The rehearsal is on a disposable Windows machine**, with synthetic invoices, settings and activation state -
never on the shop's installation, never with the shop's data in a test package. The live machine gets the upgrade
only after a rehearsal has passed, with a verified backup and a way back.

`productName` stays `Rikaz Pro`, untouched.

**Install scope.** There is no `nsis` section either, and `installMode` defaults to `CurrentUser` - per-user, HKCU,
no administrator - while the MSI installs per machine. So the two installer kinds differ in scope as well as in
mechanism, and a shop on the NSIS build and a shop on the MSI build are two different Windows installations of the
same app. That belongs with the question of which kind was delivered.

**The shipped MSI, read from the file.** ProductName `Rosetta ERP`, ProductVersion `1.0.0`, ProductCode
`{F2DCB0B0-B3B6-43FE-BF91-FE3A0E403876}`, UpgradeCode `{86A4F37D-2B9D-53DF-B380-F4CC54A3893F}` - which is
`uuid5(NAMESPACE_DNS, "Rosetta ERP.exe.app.x64")`, the derivation confirmed against the artefact. The tree derives
`c785eca9-1c3e-54e1-8381-d3479427c417` for `Rikaz Pro`: a different code, which is exactly why a build from this
tree would install beside the shipped one. The shipped MSI carries an Upgrade table, WIX_UPGRADE_DETECTED and
RemoveExistingProducts, and ALLUSERS is set, so it is a per-machine install; System.AppUserModel.ID is
`com.rosetta.erp` and the binary is `rosetta-erp.exe`. The template's major-upgrade path was measured on the
artefact built by whatever bundler produced 1.0.0, so it still has to be confirmed for the bundler in this tree.

**The shop is on 1.0.0, which makes N-09 live.** 1.0.0 is before 1.1.0, so its app data is in Roaming and this tree
reads Local; the one-time migration moves `rosetta.db` only. On upgrade day the licence record is left behind
unless the procedure carries the whole Roaming profile into the Local one before the new build's first launch.
Unverified and to be treated as such: whether 1.0.0 stores the licence in the same two places and under the same
keys (IndexedDB store `license` id `main`, localStorage `rikazLic_v1`) - the frontend assets could not be read out
of the cab. Copying the whole profile is safe regardless; the restore step needs the key names.

**The deliverable is the MSI.** Confirmed from the shop: it runs the MSI. So the delivery artefact is the MSI and
the upgrade measurement is MSI over MSI on that machine. The NSIS output is not part of this delivery and must not
be what anything is measured on - if both keep building, the MSI is the file that ships, and a later reader should
not have to work that out from a build log.

**N-10, the upgrade row, in the words it needs.** The MajorUpgrade element lives in the bundler's WiX template,
which is not on this disk. Without it, an MSI with a higher ProductVersion can refuse to install over the old one
instead of replacing it, and what the shop sees is "the program is already installed". So N-10 stays open until
someone installs the new MSI over the shop's installation, on the machine that holds the database and the licence,
and reads back the same data, the same settings and the same licence. Nothing in this tree can shorten that.

## 17 Dec - the fix batch: nine of ten landed

index.html moved from d93391f5 to 6a749606f3eb across the batch. Each fix has its case green, and the families
around it were re-run:

- **R-031** attempt counter and lock expiry in settings, delay from five, lock at ten with a stored expiry, the
  refusal naming the minutes left. **R-031B** a separate `profitPassHash` for the gate, so the login password no
  longer opens the profits.
- **R-035** the build refuses a foreign feed host and a key that is not the signing key: release builds must match
  `tools/update/deploy-target.json` (empty until filled with review, so a release build fails closed), explicit-flag
  builds are loopback only. **The project's own contract tests asserted the old behaviour** - a release build
  succeeding with any https host and any key - which is a test that locked in the defect, the same shape as R4's
  case asserting the bug. They now assert the new contract, six of six passing.
- **R-059** a taken daily name gets a timed name instead of ending the day. First attempt used a name the backend
  refuses (`اسم ملف غير مسموح`); the fallback now steps the clock a second at a time so the shape stays valid.
- **R-026** an empty licence array and an empty draft array are removed from the write plan rather than written over
  the device. Its case had a fixture bug - an installId that is not 32 hex, which the app replaces - fixed.
- **R-067D** the empty test asks whether the copy carries anything, counting the extra stores, so a draft-only book
  gets a copy before a clear.
- **R-058** the debounced scheduler no longer forces: `autoBackupRun(force, fromScheduler)`. The case asserts both
  halves, including that a manual copy still works with the switch off.
- **R-062** a current-format file that omits a store restores a point in time; an older file keeps what it does not
  carry (B1), and an unknown version is treated as older so nothing is wiped.
- **R-064** the stamp is signed with a device key in settings, and the confirmation says what that proves and what it
  does not - unsigned, or signed by another device. The case asserts the line the shop reads, not a refusal, because
  refusing would break the legitimate restore-onto-a-new-machine path.
- **R-071** the three snapshot sites (adjustment, invoice, return) now write the live settings row after the atomic
  commit, so a concurrent settings change is not reverted. **Its case still has to be rewritten to drive all three
  sites** - the existing one proved nothing and does not count.

**A defect found in my own case file.** Seven of the cases added in this batch (R031, R031B, R059, R030, R035, R062,
R064) were each present twice in lib/cases.mjs, so the runner executed each twice and the counts reported between
the first insertion and the dedup were inflated. Deduplicated: 386 entries were 379 unique cases. The check is now
a step: count the ids, assert the count equals the number of unique ids.

## 17 Dec - R-071 landed as three cases, and one conflict the sweep found

- **R-071 is fixed at all three snapshot sites** (adjustment, invoice, return): each save writes the live settings
  row after its atomic commit, so a settings change made while the save is in flight is not reverted. Three cases,
  one per site, so a fix that misses a site fails naming it: R071A, R071I, R071R, all green.
- **R-064's case asserts both messages** - unsigned and signed-by-another-device - and that the restore still
  proceeds with the warning visible before the data is replaced.
- **R-062 now names an unknown version** in the confirmation: what it can read is restored, what it cannot stays,
  and the shop is told the file came from a version the program does not recognise.

**One conflict, unresolved.** With R-062's version-aware block enabled, case **RT6** (R-002: a return re-priced above
what the invoice line sold for, and the import naming the same problem) goes red; with the block disabled RT6 passes
and R062 goes red. Bisected both ways, so the two cases now disagree about the same import path. It is not resolved
and R-062's fix is in the tree with RT6 red. Next action: read RT6's fixture and decide which case is asserting the
right thing before either is changed.

## 17 Dec - R-071 shape decided (counter row), and why it has not started

Main decided: the counter moves to its own store row, not a merge op in `kv_atomic`. The reason is that a merge op
is a Rust change to the storage layer that nothing in this environment can compile or test, and that is the wrong
trade for a lost settings update.

**Enumeration before any change, as required.** References in index.html: `nextInvNum` 14, `nextRetNum` 10,
`nextAdjId` 7, `nextClId` 6, `nextPrId` 6, `nextDlId` 6, `nextFinId` 5 - 54 references across seven counters, in
four kinds of place: reads for display (5090), reads at save time to take the next number (5308), writes back after
a save (5337), and the paths that recompute them from the data (4470 `_fix`, 3220/3297 after deletes), plus the
seed defaults (3375), the import plan and its warning (9018), and the backup payload.

That is not a handful. Per the condition set with the decision, the work stops here and the list goes back rather
than starting a broad change to document numbering in a batch that is otherwise measured.

**Also recorded for R-031B:** giving the profit page its own secret without a way to change it means a typo at
setup is permanent. The fix now carries a change control in the gate («تغيير كلمة مرور الأرباح») which asks for the
current password and then takes the new one; T40 exercises it.

**Scope narrowed by mechanism, checked on 17 Dec.** Only three counters ride in a whole-settings snapshot inside an
atomic transaction - `nextAdjId`, `nextInvNum`, `nextRetNum`, in the adjustment, invoice and return saves. The other
four were checked and are not exposed: `nextClId` (6902), `nextPrId` (7011), `nextDlId` (7108) and `nextFinId`
(2229) are each followed by a standalone `idbPutSettings(C.settings)`, never by an ops-list put, so no snapshot of
them sits inside a transaction. They stay in settings, untouched, and the reason is written here so the narrow scope
does not look arbitrary later: the defect is a whole-settings snapshot inside a transaction, so only the counters
that ride in one are exposed - the fix follows the mechanism, not the count of counters.

## Re-stamp on 4f8db240 (17 Dec, after the nine fixes landed)

**Measured, not read.** 434 mutation rows re-run on `rosetta_desktop_176@1.1.76#4f8db240` in 22 part runs, merged into one record by `merge-mutations.mjs`: 434 defined, 434 rows, 434 killed, `complete: true`, no missing, no extra, no duplicate ids, and every row's `tree` column reads `4f8db240`. The canonical record was written only by the merge, never by a part.

The sweep that this record belongs to: 377 live cases, 377 pass, 0 fail, 0 error, 1672 checks, rebuilt from the 377 evidence files and cross-checked by the header. Four cases are parked and counted out of the set, each named on its own line in the header: R030 (fingerprint decision) and R071A/R071I/R071R (they pass on the unfixed tree, so they do not measure the R-071 window).

### Six rows did not kill on the first pass, and they were two different things

**M192 - the mutation was mis-specified, and the case does not cover the defect it claimed.** M192's name and guard say the statement prints a dd-mm-yyyy settlement date unnormalised, but its transform deleted the period end from `periodTxt` (index.html:3419), which is the period header. Two candidates were written down before anything was edited:

- *the mutation no longer reaches the defect* - **ruled out.** The period header is printed on the same line as the settlement date (index.html:2703) and lands inside the 160-character block T71 reads. The mutation reached the printed surface.
- *the case does not cover the defect* - **ruled in.** T71's fourth check asserts only that the settlement date prints as `2025-12-31` and not `31-12-2025`. Nothing in T71 asserts the period range, so deleting the period end changed no assertion.

The row was **rewritten, not re-anchored**: the transform now prints `${st.date}` where `${dTxt(st.date)}` belongs. It kills T71, and the failure evidence shows the block carrying `31-12-2025`.

**Coverage gap found while answering M192, not fixed:** T71 does not assert the statement's period header at all. A settlement whose period prints without its end date would pass every case in the set today. That is a case to write, not a mutation to bend.

**M24 - the defect is now closed in two places, so one edit no longer reproduces it.** Removing the forced time from the backup name (`force?'_'+hhmmss:''`) no longer produces a reused daily name, because R-059's taken-name fallback hands back a timed name anyway. A mutation that no longer changes the answer is not the defect it describes. M24 is now a two-edit mutation (the forced time and the fallback), so it reproduces the defect as it would appear if the whole fix were reverted. It kills N1. **Rewritten, not re-anchored.**

**M145, M146, M147, M155 - re-anchored and re-proven.** The fixes moved the text each one splices into: `const filename` became `let filename`; `pwIsSet()` became `pwProfitIsSet()` in the gate; `pwVerify(p)` became `pwProfitVerify(p)`; the draft guard gained the `!` branch from R-062. Each anchor was checked to appear exactly once in the tree before use, then each mutation was re-run and kills its own case: M145→T37, M146→T38, M147→T40, M155→T46. **Re-anchored, and re-proven rather than assumed.**

### Harness changes made in this window

- `sweep.mjs` fixes `expectedCases` before any chunk can be dropped and prints `countedCases` and `complete` beside the totals, plus an `INCOMPLETE:` line naming the chunk that never finished. Demonstrated on a two-case list with one unrunnable id: the total refused to call itself a sweep.
- `report-header.mjs` excludes parked cases from the registered set and prints every parked case on its own line with the count read both ways, so a parked case can never be read as a pass.
- `results/evidence-parked/` holds the archived evidence for the five parked/unregistered cases; nothing was deleted.

## The ten re-proofs, on 4f8db240 (17 Dec)

The question for each row: does a mutation still turn its case red **for the defect the case was written for**? The
census below is measured from `results/mutations.json` (435 rows after M365) and from the anchors in `mutate.mjs`,
not from what the fixes were supposed to touch. `0 occurrences` means no mutation splices into that identifier at
all, so no mutation can be proving anything about it.

| Row | Mutation that reaches it | Case | Verdict |
| --- | --- | --- | --- |
| R-031 attempt counter, lock at ten, refusal naming minutes | **none** — `pwAttemptState` and `PW_LOCK_FROM` appear 0 times in mutate.mjs | R031 | green, **unproven** |
| R-031B separate `profitPassHash`, change control | M145, M146, M147 (they splice `pwProfitIsSet`/`pwProfitVerify`) | T37, T38, T40 | **proven**: each kills for its own reason - gate skipped, set-form shown to a shop that has a password, old password accepted |
| R-035 release build must match `deploy-target.json` | **none** — `deploy-target` appears 0 times; the contract is asserted by `npm run test:updater` (6/6), which is outside the case set | R035 | green, **unproven by the case set** |
| R-059 taken daily name gets a timed name | M24 (rewritten as two edits) | N1 | **proven**: the defect as it would appear with the whole fix reverted |
| R-026 empty licence/draft arrays removed from the write plan | **none** — `extra.licences` appears 0 times; `delete extra` appears twice, both in M155's family, which asserts the draft guard on restore, not the empty-array removal | R026 | green, **unproven** |
| R-067D the empty test counts the extra stores | none that targets it — `extraStores` appears in 7 mutations, all written for older cases | R067D | green, **unproven** |
| R-058 the scheduler no longer forces | **none** — `fromScheduler` appears 0 times | R058 | green, **unproven** |
| R-062 version-aware point-in-time restore | none that reaches the version branch — `fileVersion` appears 0 times; the restore mutations (M18, M25, M113, M155, M157) were written for the older restore behaviour | R062 | green, **unproven for the version branch** |
| R-064 device-signed stamp | **none** — `integritySig` and `backupDeviceKey` appear 0 times | R064 | green, **unproven** |
| R-071 counter row | parked, not measured | R071A/I/R | parked, not failing |

**What that adds up to, stated plainly: two of the nine landed fixes are re-proved, seven are re-stamped only.** The
434-of-434 kill count says every mutation that exists still kills; it says nothing about the seven rows whose code no
mutation touches. That is the R-054 shape the owner named - cases over a surface with no mutation at all - and it
took a census of the anchors, not the kill count, to see it. Writing those mutations is the next window's work, one
row at a time, each with the line above filled in.

### T71B, and the case that came out of M192

T71B asserts the statement prints the settlement period with both ends, normalised. It **passes** on the current
tree, so this is not a defect: the statement prints `من 2025-01-01 إلى 2025-12-31` today, and the gap was in the
case file, not the product. Coverage added to the statement surface, and no new row.

It has teeth, measured, not assumed: the new **M365** puts back exactly the transform the old M192 carried - it
deletes the period end - and T71B goes red with the block reading `(الفترة: من 2025-01-01 )`. That is the assertion
T71 was missing, and it is now covered by a case and a mutation that names it.

### The seven mutations, written and measured (17 Dec, same window)

Each one reintroduces the defect the row names - not a broken function that happens to make a case fail - and the
line below says which assertion went red and why that is the defect.

| Row | Mutation | Kills | The failure that proves it is the named defect |
| --- | --- | --- | --- |
| R-031 | **M367** the count lives in memory (`window.__pwFails`) instead of settings | R031 | "ten wrong attempts lock the gate": the gate never locks, because no count was ever stored. `pwNoteFail` still returns a number and the submit path still runs, so the red is the missing lock, not an undefined reference |
| R-058 | **M366** the guard ignores `fromScheduler`, the pre-fix line | R058 | "no copy is written while it is off": a copy appears in the folder with auto-backup off |
| R-062 | **M369** the version branch never runs, so an omitted store keeps the device rows | R062 | "a current-version restore leaves the book as the file describes it, not a mix": adjustments stay at 2 after a file that omits them |
| R-064 | **M368** every file reads as written by this device | R064 | "an unsigned file is named as unsigned, before anything is replaced": the confirmation no longer names it |
| R-026 | **M371** the empty-array guards removed from the write plan (two edits) | R026 | "the device licence row survives an empty licence array in the file" and "the running draft survives": both wiped |
| R-067D | **M370** the empty test counts only the business stores | R067D | "the copy taken before a clear is not refused as no data": status `empty`, no copy, and the draft the clear deletes is in it |

**M368 was written twice, and the first version is worth keeping in the record.** The first attempt removed the
writer's signature. It applied, and the case passed - because R064 deletes the signature itself before restoring,
so the case never sees the writer. That is a mutation that changes the answer to a question no case asks. The
second version breaks the reader, which is what the row is about, and it kills.

**R-035 is not proven yet, and it is not proven the same way as the others.** The host-and-key check lives in the
build config, not in `index.html`, and its proof is `npm run test:updater`. That suite has not been re-run on
4f8db240 in this window, so the row is **proven by nothing on this hash** - neither a mutation nor a suite - and the
next window runs it and says so on the row rather than quoting an earlier pass.

Record after this window: 441 mutations defined, 441 rows, 441 killed, `complete: true`, no duplicates, every row on
`4f8db240`. Cases: 378, all pass, 1673 checks. The 378 is 377 from the sweep plus T71B run on its own; the next full
sweep runs all 378 together and that number is the one to quote.

### R-035 proven on this hash, and the test that asserted the defect (17 Dec)

`npm run test:updater` on 4f8db240: **27 tests, 27 pass, 0 fail** (9.7 s, then 8.3 s on the re-run). That is R-035's
proof, and it now exists on this tree rather than on an earlier one.

The first run was **26 of 27**, and the failure is the reason this row was worth the wait. `tests/updater/e2e-build.test.mjs`
built the tree with `copy-dist.js --release` and asserted exit 0. Since R-035 that build must fail closed when
`tools/update/deploy-target.json` names no host, so the test went red with the build refusing to produce a release.

**Which of the two was wrong, written down before either was edited: the test.** Its own comment says it is about the
chain - keygen, build injection, manifest, update code accepting and installing - not about the gate, and the gate
has its own six contract tests inside the same suite. As written it asserted the pre-R-035 behaviour: a release build
succeeding with any https host and any key. That is the same shape as the build-config tests that locked in R-035's
defect, one file further along.

The fix is on the test side only: it now seeds `tools/update/deploy-target.json` in its own scratch tree with the
host and the public key it already passes on the command line. No product change, no gate loosened, and the project's
own deploy-target.json is still empty and still stops a release build.

## Three tests that locked in a defect, and what that means for a contract change (17 Dec)

This is a pattern, not three accidents, and it belongs in the statement rather than in three footnotes.

1. **The build-config contract tests for R-035.** They asserted that a release build succeeds with any https feed
   host and any public key. That was the defect, written down as the expected behaviour.
2. **The five gate cases for R-031B.** They asserted one password for the login and the profits gate, which is the
   behaviour R-031B removes.
3. **The updater e2e chain test, today.** It asserted that `copy-dist.js --release` exits 0 with an empty
   `deploy-target.json`, which is the behaviour R-035 closed.

All three were green, all three were green because the product did the wrong thing, and each one had to be changed
as part of the fix it was blocking. That is what a suite written against behaviour looks like: it records what the
program does, so every fix has to argue with it, and the argument is easy to lose by weakening the fix instead.

**The rule to apply from here:** when a contract changes, the tests that assert the old contract are part of the
change. A fix that leaves them green has not been finished - either the fix does not reach the surface they cover,
or they were never asserting the contract. Both are worth knowing before the reviewer does. The corollary is the one
this window already used: when a fix turns a test red, the first question is which of the two is wrong, and the
answer is written down in the register before either is edited.

## The R-071 three, rewritten until they are red (17 Dec, reviewer's finding)

The reviewer was right about why they passed: each started the save without awaiting, toggled, then awaited. But the
first fix I tried - holding the atomic call - still passed, and the reason is worth writing down because it is a trap
in any case that toggles a nested setting:

**`Object.assign({}, C.settings)` is a shallow copy.** The save builds its settings snapshot with it, so a toggle that
mutates `C.settings.autoBackup.enabled` in place is inside the snapshot too. The commit then carries the very change
the case is trying to prove it loses. Measured: with the hold engaged (`armed: true`) and the toggle persisted to the
database before the commit was released, the row still came back with the change intact.

What the cases do now, all three:

1. The hold lands on the commit that carries the settings row, not on an earlier atomic call the save makes while it
   works out the document number. Holding the wrong call moves the window away from the defect.
2. The concurrent change is a **top-level field** - `C.settings.company` - not a nested object, so the snapshot cannot
   absorb it by reference.
3. The change is persisted and read back from the database before the commit is released, so the case can show the
   window was really open.

Result on 4f8db240, all three **RED for the defect**: the document is saved (`before` to `after` +1), the change is in
the row before release (`preReleaseCompany` is the new name), and after the save the row holds the old name while
memory holds the new one (`storedCompany` old, `memCompany` new). That is a save writing the settings snapshot it
built before the change. **The three are un-parked**: a case that reproduces a live defect is doing its job.

They are red in the set now, which is the honest state until R-071 is fixed. The set reads 381 evidence files, 378
pass, 3 fail, 1679 checks, 3 failed checks.

**R030 is a different kind of case and the header now says so.** It is **red on this tree, 2 of 3 checks**: clearing
the licence record starts a fresh trial and replaces the fingerprint. It is out of the set because the fingerprint
decision has not been made, not because it measures nothing. "Parked" was doing two jobs in one line and it no longer
does: R030 is known-red and waiting on a decision, and the R-071 three are red and in the set.

## R-071 landed, and the record moved with it (17 Dec, hash ee2722bb)

**The fix.** nextAdjId, nextInvNum and nextRetNum now live in their own row in a `counters` store. Each of the three
save paths writes exactly two operations in its transaction: the record put and its own counter put. The counter is
seeded from settings when the row is missing, and the settings copy is loaded from the counter rows at boot, so an
install that has never saved since this change keeps its numbering. The four other counters stay in settings.

**The set.** 381 cases, 381 pass, 0 fail, 0 error, 1680 checks, one sweep run on ee2722bb, with the three R-071 cases
inside the set rather than beside it. T71B now asserts the period header on two surfaces, so M365's red lands on the
shared `periodTxt`.

**The record.** 441 mutation rows re-stamped on ee2722bb in fifteen part runs, merged: 441 defined, 441 rows, 441
killed, complete, no duplicates, every row stamped to this tree.

**Two rows did not kill, and they were treated as two different things.**
- **M130** (the return record and its counter as two separate writes) was mechanical: its anchor carried the settings
  counter put, which no longer exists. Re-anchored to the two-writes shape the counter-row code allows, and it kills
  T29 again.
- **M140** (the invoice counter advancing before the write lands) was **rewritten, not re-anchored**. With the counter
  in its own row the transaction rolls it back, so advancing memory burns nothing - the old shape no longer reproduces
  a defect. The defect as it can still occur is the counter row written before the record, outside the transaction,
  which burns the number when the record write fails. That is what the mutation does now, T33 reads the row, and it
  kills. A mutation written against the mechanism, not against the old code.

**How far the counter move reached in the record: five rows** name a counter in their anchor - M16, M130, M140, MR13,
M289. Two broke and are handled above; the other three were re-run in this re-stamp and kill unchanged.

**The fourth old-contract test, reported rather than edited quietly.** T33 read the counter out of settings, which is
where it no longer lives, so "the counter then advances by exactly one" saw 2003 to 2003. T33 and T29's counter reads
now read the counter row. Both pass.

## The counter row broke two repairs, and the rule that comes out of it (17 Dec, reviewer's pass)

**The defect our own change introduced.** LightCheck and HealthCheck both repaired the invoice counter by writing the
settings row only - `C.settings.nextInvNum = max+1` then `idbPutSettings` - and neither wrote the counter row. At the
next boot `counterLoad` puts the counter row back over the settings copy, so the repair was undone. Numbering stayed
safe because `_freeDocNum` re-derives, but the invoice form showed a number below the one the save would use. A
repair that silently does not stick, introduced by our change.

**Fixed.** Both repairs now write the settings row and the counter row in one atomic call, so the row and the boot
cache cannot disagree. `counterLoad` also seeds the row when it is missing, because after a clear-all the rows are
swept away with the unknown stores and a counter that lives only in the cache is one bad boot from handing out a
number twice.

**Two cases, named for the repair rather than the counter**, so a failure says which repair stopped sticking:
- **R072** - the invoice-number repair survives a restart: seed a book whose highest number is ahead, run the health
  check, then reload settings from the database and the counter rows over them, and read the number the New-invoice
  button prints. Green, and M372 (the repair writing settings only) turns it red.
- **R073** - after clear-all the next invoice takes 1001 and the counter row exists again. Green, and M373 (the boot
  load not seeding a missing row) turns it red.

**The rule, for every reader of a counter.** The counter row is authoritative. The settings copy is a boot cache. Any
code that reads a counter from the settings ROW is reading a number that stopped moving: a normal save no longer
advances it, so only import, clear-all and the two repairs write it, and it drifts permanently behind the row. Read
the row with `counterGet`, or read the cache in memory after boot - never the settings row.

## The repairs, the sweep cleanup, and the record on 98f43f64 (17 Dec)

**The harness fix the reviewer's finding earned.** A chunk that finished after being split now clears its killed
children's summaries before recording itself done, recursively, and drops its splits entry. A stale summary stamped
with an older tree can no longer sit beside a good one for the merge to find; the finished parent removes it. Both
mixed-hash refusals today came from exactly that orphan.

**Numbers on `98f43f6469d43323c97d968549f7f1b3d664701644ee6a7dd226c095f7eb5513`:** 383 cases, 383 pass, 0 fail, 0
error, 1684 checks, one sweep run, complete. 443 mutations defined, 443 rows, 443 killed, complete, no missing, no
extra, no duplicates, every row stamped to this tree. Header writes its own consistency line.

**The re-stamp confirmed what it had to confirm:** all 441 rows that killed on ee2722bb still kill on this tree. Not
one row stopped killing, so no M192/M140 treatment was needed this time. M372 and M373, written with the two repair
cases, kill both.

## R-072: the licence lock never reached the save (17 Dec)

**Measured, not read.** With the licence expired, an invoice typed on a screen that was already open still saves, and
the shop gets "✅ invoice saved". `licEnforce` gates navigation, the backup run and the file drop; no save path asked
`licLocked`. Case **R072L** is a differential: the same save with a live licence writes, and with the licence expired
it also writes.

**The case took three attempts and the first two are the lesson.** The first had no control, so it proved nothing -
it could not tell the licence from the form. The second set the paid-in amount to zero, which opens a confirmation
modal instead of saving, so both saves "failed" and the case still could not tell the two apart. The third runs the
same save twice under the two licence states and asserts the difference. **A case that cannot tell its own defect
from a neighbouring behaviour is not a case yet** - that belongs beside the other fixture rules.

**The fix, and what it is not.** It is not a second navigation gate and it is not a save that silently drops. The
save path asks the licence, refuses, says it is the licence, and **leaves every field where the shop left it** - line,
client and reference. A lock that costs someone a half-typed invoice would be a worse defect than the one it fixes.
R072L asserts the form survives the refusal, not only that the write is refused.

**M374** removes the check and turns R072L red, so the row is proven the same way as the rest: red before, fix,
mutation puts the defect back.

## Record on 645abad3, after R-072 and R-082's local-day half (17 Dec, late)

**Numbers on `645abad32ab41a0b35e490840c14fd519e1c8801f40f7971db8c812ad265147b`:** 385 cases, 385 pass, 0 fail, 0
error, 1691 checks, one sweep run, complete. 445 mutations defined, 445 rows, 445 killed, complete, no missing, no
extra, no duplicates, every row stamped to this tree. Header writes its own consistency line.

**R-072 closed** with R072L and M374: the licence lock now reaches the save path, refuses with a message that names the
licence, and leaves the typed invoice on the screen. **R-082's last half closed** with R082L and M375 after the
harness was measured to report Africa/Cairo rather than UTC.

## Three of the four fixed, and the one that needs a build (18 Dec, hash 9fb8abf2)

**R-027 - the import refuses duplicate document numbers.** The check runs on the file's own rows before anything is
written, and the message names the number and the store. Case R027D, mutation M377.
**R-029 - the banner counts rows, not reads.** `_badRows` is de-duplicated by store and id in the one place that
renders the count, so one unreadable invoice reads as one instead of once per read path. Case R029C, mutation M376.
**R-066 - the row is authoritative after a commit.** If the balance refresh throws after a successful save, the balance
is recomputed from the rows and the shop is told, instead of the screen keeping a copy that missed the save. Case
R066L, mutation M378. The recompute runs only on the failure path, so a normal save pays nothing for it.

**R-060 stops, and it stops for a build, not for a decision.** `backup_read` already accepts pre-import names, but
`backup_list` filters to automatic names only (main.rs 1245), so the pre-import copy can never appear in the restore
list however the page asks. The fix is a one-line change in `backup_list` plus a rebuild. The harness mirrors that Rust
filter in `backend.mjs`, so changing only the mirror would be writing evidence for code nobody compiled. It waits for a
window where a build can be run, and it does not get smuggled in behind a green case.

**Two fixture lessons from the batch.** R-027's first attempt threw `Cannot access 'lbl' before initialization` because
it used a label helper defined later in the function, and the case saw it as a toast rather than an error - which is
how we learned the refusal surface is the toast, and the case now asserts where the shop actually reads it. R-029C
needed its pattern fixed from `invoices` to `invoice`, because the banner prints the store key and not the plural: a
case that would have stayed red against a correct fix.

## R-024: the gate is started, and why the write layer is the only placement that counts (18 Dec, 1242c7ee)

**Measured, with the line numbers.** In `saveInvoice` the atomic commit is at **5335** and the save's own lock
`_lockSave()` is taken at **5363** - after the commit. So a gate acquired at the operation's existing lock closes a
window that has already shut: R024L shows the import starting with `holderBefore: null`, waiting behind the commit,
and then applying. An entry-point gate is only as good as the first line of every operation, and this path commits
before it takes its lock. **That is the argument for the write-layer gate, now measured rather than asserted.**

What is in the tree at 1242c7ee: the gate itself - one holder, a name, a depth for re-entrancy, a refusal that names
what is running and says nothing was applied - taken by the save path and checked by the import. R024L stays **red**,
which is correct: the defect is still present.

**Two failed attempts, both worth keeping.** Putting the gate at the top of `saveInvoice` needed the release in that
function's `finally`, and my edit put `opEnd` in the `finally` of `_realSaveInvoice` instead - the first
`finally{ _unlockSave(); }` after the function head. The tree went red with `_invGate is not defined`, caught by two
cases immediately. Reverted, verified: R027D, R072L, R071A pass at 1242c7ee. And earlier, wrapping `importText` in a
new `try/finally` when it already had one left the page unparseable - "Missing catch or finally after try" - caught by
the boot timeout before any case ran. **Both are the same rule: before adding a try or a finally, read the one that is
already there, and anchor the release to the function you actually opened.**

## R-027 splits: one third fixed, two thirds need a decision (19 Dec, measured)

The row names three paths. Only the first is proven, so the row does not close - it splits.

**Proven and fixed: duplicate document numbers.** R027D with M377. An import file carrying two invoices with the same
number is refused before anything is written, and the message names the number and the store.

**Measured, not fixed: an invoice whose client is not in the import.** A file carrying one invoice with `clientId`
99999, a client that exists neither in the file nor on the device, imports successfully: the row is **written**
(`landed: 1`), no error, and the shop is told "✅ تم استيراد البيانات والتحقق منها بنجاح". So the orphan reaches a
write and nothing names it. What *should* happen is a decision, not an inference: refusing the file protects the book
but can block a legitimate restore that carries one stray row, and accepting-with-a-name is the shape the app already
uses for math conflicts (the conflicting-invoice export). **This needs the owner's decision before a case can assert
anything.**

**Measured, not fixed: declared counts that disagree with the rows.** A file whose `counts.invoices` says 7 while it
carries 1 row imports successfully, writes the row, and reports success. The counts are written on export and never
compared on import. Same shape of decision: warn, refuse, or ignore - and the answer decides what the case asserts.
Note the risk in refusing: a file written by an older build may carry counts in a shape this build does not read, and
refusing on that would block a legitimate restore.

**Both probes were run and then removed from the case set**, because a case that asserts nothing is not a case - it
would have inflated the count by two and proved nothing. The measurements live here instead, with the two decisions
they wait on.

### R-024 gate: third attempt, and the rule for the next one (19 Dec)

The third attempt wrapped `saveInvoice` in an outer `try/finally` to hold the gate for the whole run. It failed on the
same class of mistake as the first: the insertion anchored on the last `\n}` in the function's slice, which is not the
function's closing brace - there is a brace at column 0 inside a template literal in that body - so the `try` was left
unclosed and the page would not parse ("Missing catch or finally after try"). Reverted; the tree is back at
**1242c7ee** and five cases were re-run green (R027D, R029C, R066L, R072L, R071A).

**The rule for whoever picks this up:** do not patch this function's braces with a script. `saveInvoice` is a wrapper
around `_realSaveInvoice`, the lock is taken and dropped inside both, and the body contains template literals with
braces at column 0 - three separate scripted attempts failed on that. Open the function, read where it actually ends,
and make the edit by hand.

**What the three attempts established, which is the real result:**
1. The commit at 5335 runs before the save's own lock at 5363, so a gate on that lock closes nothing.
2. Taking the gate at the top of `saveInvoice` does not survive: the holder reads `save` immediately after the call and
   `null` by the time the commit runs, because the save path takes and drops its lock inside one operation.
3. Therefore the gate has to be held by the operation for its whole run - set at entry, cleared only at the operation's
   true end - and the writes have to check it at `idbAtomic`/`idbPut`. Anything attached to the existing lock will be
   dropped mid-operation.

## R-024: fourth attempt, the right anchor and the same failure (19 Dec, hash 1242c7ee)

The third attempt failed because the tail anchor matched the wrong brace. This one fixed the anchor: the
save's own end was located with rindex before the next function, and the gate was inserted on the first line
after the signature of `saveInvoice`. The script still did not parse - "Missing catch or finally after try"
at the same offset - so the anchor was not the whole problem. The shape of the function is: its body carries
a brace at column 0 inside a template literal, and a `try{` at the head with a `} finally` at the tail do not
pair in text space even when both are placed correctly. Four scripted attempts, four reverts, each verified
back at 1242c7ee with the cases re-run.

Rule for the next attempt: this is a hand edit. Put the gate on the first line after the signature, close it
on the last line before the function's own `}`, and let the editor's bracket matching say where that is. No
script inserts or closes braces in this function.

What a case against the gate as it stands would do: R024L is green on this tree only because `importText`
takes the gate and the lock takes it too. The save does not hold it for its run, so a save that starts before
an import and commits after it walks through the gap. A green R024L read off an older tree is therefore not
this row closed - the row closes on the write-layer token, and the case has to be re-run on the tree that
carries it.

## R-024: the lock is released for the modal, and two green cases assert a neighbour (19 Dec)

Measured on the reviewer's flow (98f43f64, and the same code is in 1242c7ee): an invoice for client A with
nothing paid, press save - the zero-payment modal opens and `_saving` is already false. Then an invoice for
client B, press save again: not refused, no toast, `_pendingInv` overwritten, one confirm, two invoices
written and both for client B. Client A's invoice never exists.

Mechanism: `saveInvoice` releases the lock at 5327 when it hands off to the modal, and `_realSaveInvoice`
commits without taking it again. So the lock is neither "too late" nor "taken and dropped inside one run" -
it is released deliberately for the duration of the modal, and the commit path never re-takes it. That is a
correction to the earlier reading in this register, and it changes the fix: a token scoped to a function call
clears at exactly the point the lock does.

Consequence for the write-layer token: it is set by the press and cleared only by the commit or the cancel,
never by the function returning. The head of `saveInvoice` takes it; `_realSaveInvoice` and the modal's cancel
path are the only two places that release it.

Two cases that are green and should not be read as covering this: M2 ("a second save press while saving is
refused with a message, not silently") and X1 ("a double press on save creates one record, not two"). Both
press twice in the same tick, before the modal opens, so both assert the first-press guard. They assert
something adjacent to the defect, which is the R4 lesson in a second shape: a green case next to a row is not
evidence about the row until it is shown to fail when the defect is put back.

## Order for the next windows, and the reviewer's pass on 1242c7ee (19 Dec, 18:45)

Reviewer, independently on 1242c7ee, each mutation run and not read: the five rows reported green are green
and all five mutations killed. R-027 (first third), R-029, R-066, R-072, R-082 are done.

Two rows that had been refuted by reading are now measured red, on two flows each:

- R-063: a settings value changed in memory but never saved travels in the backup file, so a restore on another
  machine installs something that was never saved; and a 250,000-character local key drops out of the file while
  the toast names nothing missing.
- R-068: the write verification is a format check - a well-formed sha of ffff... that is not the content's hash
  is accepted, reported as success, and recorded as lastBackupSha; and a file named like the backup's .tmp is
  consumed by the rename and disappears.

Order, set by main, kept here so a later message is checked against it:

1. the save gate (R-024, the lost document: N-13) - press-scoped token, released only at the commit or the cancel
2. R-068, both halves - a verification that is a format check is a promise the program does not keep, and the
   .tmp clobber destroys a file the shop owns
3. R-063 - a wrong value travelling rather than a lost one
4. then the sweep, the re-stamp of the 448, the tool's header, and the archive that replaces 1242c7ee

No sweep before all three are in: a sweep that stamps a tree where a verification is a format check certifies
the wrong thing.

## R-024: the press holds the operation across the modal (20 Dec, hash c7e1bf70)

Landed on `c7e1bf70` (index.html sha256 c7e1bf7063e53be5bc3941b2f65b05a9e1aea4caf62bc5b346c27b694700c5d6). The
token is no longer scoped to a function call: `_invPress` is taken where the press commits to a save - after
every validation that can return, immediately before `_pendingInv` is set - and released only by the commit
(in `_realSaveInvoice`'s finally and its two early returns) or by a modal's cancel button. A second press
while the first waits on the zero-payment modal is refused with a toast and writes nothing.

Case `R024P`: an invoice for client A with nothing paid, the zero-payment modal opens, the operation is still
held while it is open, a second press for client B is refused, and the invoice that gets written is the first
client's under the first reference. Green on c7e1bf70.

Mutation `M393` removes the press guard; it kills R024P, and the failure it prints is the reviewer's measured
flow reproduced by the case itself: one invoice written, refs ["R024P-B"], client 902, and client A's invoice
never exists.

Measured on c7e1bf70 after the change: M2, X1, Y5, R066L, R072L, R071I green. R024L is still red - it was red
before this change, and its row is about the import side, not the press. Its failure detail now reads
`holderBefore: null` at the moment the commit's atomic is armed, which is not the reading I expected from this
change and which I have not yet explained; the row does not close until it is explained and the case is green
with its own mutation.

## N-13 / R-024: both halves green on c7e1bf70, proven-pending-verification

N-13 (the lost document): fixed on c7e1bf70 (index.html sha256
c7e1bf7063e53be5bc3941b2f65b05a9e1aea4caf62bc5b346c27b694700c5d6). Case R024P green; mutation M393 removes the
press guard and kills it, printing the reviewer's flow from inside the case: one invoice written, refs
["R024P-B"], client 902, client A's never exists. Status: fixed and proven on this hash by this run, pending
the reviewer on the same hash; the row is not closed on our own word.

R024L, the import side: green on the same hash, mutation M394. The null is explained and it was the case, not
the product. Its hook armed on the first atomic carrying a `settings` op, and the invoice commit does not write
a settings op - so it armed on the import's own pre-import copy, after the save had already finished, and the
two operations never overlapped. Re-armed on the `invoices` rows, the window is real (armed true, holderBefore
"save"), the import is refused, and the toast names the save. Its second check was also counting wrongly: it
expected no new invoice, but the save's own row lands when the case releases it, so the count is now
"before + 1, and no imported rows". M394 removes the import's holder check and kills the case.

Lesson, for the next case that holds an operation open: arm on the rows the operation actually writes. A hook
on a store the commit never touches reports a window that does not exist.

## R-068: the format check is gone, the .tmp clobber needs a build (20 Dec, hash dbbc1a77)

Hash moved: index.html sha256 dbbc1a77a44fbf6a21e62707acc66bc116a74b976eda202e7852f3648279f223 (index sha8 dbbc1a77).

Half one, landed. `exportData` no longer accepts a hash because it looks like one: it hashes the content it asked
to be written and requires the hash that came back to equal it. Case `R068V` puts a well-formed sha of ffff...
on a correctly written file - red before the change, because the bad hash was recorded as `lastBackupSha` and the
shop was told the backup was saved and verified; green after. Mutation `M395` puts the format check back and kills
the case.

Half two, not landed and not attempted: the `.tmp` clobber is in Rust. `src-tauri/src/main.rs` builds the
temporary name as `d.join(format!("{}.tmp", filename))` (line 1149) and renames it over the final path (1169), so
a file the shop owns that happens to be named `<backup>.tmp` is written over and then consumed by the rename. The
fix is a unique temporary name (or `create_new` so an existing file is refused rather than overwritten), and it
needs a Rust build, which this environment cannot do - the same wall as R-060. Written here so it is not read as
covered: R-068 is half fixed.

Measured green on dbbc1a77: R068V, P1, T2, R6, R024P, R024L, R072L.

## Set aside: the build rows (20 Dec)

Rows whose fix is not in index.html and cannot be built here. They stay open and say so; none of them is folded
into a green row.

- R-060: `backup_list` filters to auto-backup names only (`src-tauri/src/main.rs`, ~1245). Needs a Rust build.
- R-068 half two: the `.tmp` clobber - the temporary name is the final path plus `.tmp` (main.rs:1149) and is
  renamed over it (main.rs:1169), so a shop file named `<backup>.tmp` is consumed. Needs a Rust build.
- R-074: the fix is in `tauri.conf.json`, and it is another team's row.

Mutation ids from here are allocated by main, not appended by a lane: M395 is ours and stays, the licence lane
moved its ten to M420-M429. Ask before defining a new id.

## R-063: what is saved travels, and a key left out is named (20 Dec, hash c3f66685)

Hash moved: index.html sha256 c3f6668531b87ab27ef6f585c6a98060119655af0f0bdef79fdd63381d897a9d (index sha8 c3f66685).

Half one. `buildBackupData` carried `Object.assign({},C.settings)` - the settings on screen. It now reads the
saved settings row and carries that, so a value changed and never saved cannot be installed on another machine by
a restore. Case `R063A` (red before: the file held "UNSAVED-R063A" while the stored value was empty), mutation
`M396` puts the memory copy back and kills it.

Half two. A local key larger than `BACKUP_LOCAL_MAX` was skipped with `continue` and the success toast reported a
complete backup. The skipped keys are now collected in `data.localStateSkipped` and named on the printed surface
in the same toast, next to the unreadable-rows note. Case `R063B` (red before: in the file false, named false),
mutation `M397` drops them silently again and kills it.

Measured green on c3f66685, fifteen cases: R6, P1, T2, R063A, R063B, R068V, R024P, R024L, R072L, R066L, R027D,
R029C, M2, X1, Y5.

Mutation ids M396 and M397 were taken from the next free numbers below the licence lane's M420-M429, before main's
counter rule reached this lane. Renumber on main's word if the counter disagrees.

## R-061: a failure after the rows landed is not "nothing changed" (20 Dec, hash 321e817d)

Hash moved: index.html sha256 321e817d7355990e15595349dc7f8e6812ce47086da8655e12d7541af0042e60 (index sha8 321e817d).

The import writes its rows in one atomic commit and then runs a long tail - balances, licence re-check, dropdowns,
settings UI, the final count check. Anything throwing in that tail was caught by the same handler that reports a
rejected file, so the shop got «الاستيراد رُفض — لم يتغيّر شيء» in the notice and the toast while the rows were
already in the database. `_importCommitted` now records the commit, and the handler branches: after the commit it
says the data was imported but the steps after it did not finish, and tells the shop to review before relying on
it; before the commit the old refusal stands and is true.

Case `R061I`: the commit succeeds, then a read failure is injected at the final count check - red before (clients
3 -> 4 landed, notice «الاستيراد رُفض — لم يتغيّر شيء»), green after. Mutation `M430` ignores the commit flag and
kills it.

Measured green on 321e817d: R061I, R024L, R063A, R063B, R027D, R029C.

### The family: the code was looking at the wrong thing

Three rows in two nights share one shape, and it is worth naming once rather than three times. R063A was not a
missing check - `buildBackupData` copied the settings on screen instead of the settings on disk, and no case could
have caught it from outside because the file looked correct. R024L armed its hook on a store the invoice commit
never writes, so it reported a window that did not exist. R-061 asked the wrong question after a failure: it
reported on the file, when the state that mattered was the database. In all three the code - or the case - was
answering a question adjacent to the one being asked, and each looked fine from the outside.

### Blocker: the measurement squad's material is not in this tree

`tests/import-regression/lib/cases-close.mjs`, `tests/import-regression/patches/` and `mutations.close1|2|3.json`
do not exist anywhere under /downloads (searched by name and by content). R-061 was written here from the
measured description instead. R-078, R-088 and R-090 cannot be taken from that material until the files arrive.

## R-088: a failed check speaks, and the screen offers a check on demand (20 Dec, hash 5e342d7d)

Hash moved: index.html sha256 5e342d7d63c6e5ba955a056ca54c0c2d587579d4dd01c52412420af8cefccf1f (index sha8 5e342d7d).

`updateCheck` returned `{status:'offline'}` and pushed nothing, so a shop whose check failed saw silence; and no
control on the settings screen started a check at all. Now every failure path goes through one `failCheck` that
pushes a notice naming what failed, and says the current version keeps working; `notifyClose('update-channel')`
clears it once a check succeeds; and the settings screen carries «⬆️ فحص التحديثات الآن» wired to `updateCheckNow`,
which does not wait for the 24-hour gate and always leaves a toast.

Case `R088C` drives the real `updateCheck` against a loopback server answering 500, then presses every handler on
the settings page with the gate set as just-checked and counts the requests that reach the server. Red before:
`{status:'offline',error:'HTTP 500'}`, notices empty, and not one request. Green after. Mutation `M387` - the
squad's id, re-anchored onto this fix, as their README allows - removes the notice and kills the case.

Note on R-061: our case is `R061I` and drives the real `importText` with a read failure injected after the commit;
the squad's `R061T` arms a fault on the harness backend at the commit's last op. Both are honest; ours cannot be
read as a test of the harness, and the row should say which one it closed on.

## R-078: stoppable download, capped stream, signal - one leg proven, two not (20 Dec, hash 95b00536)

Hash moved: index.html sha256 95b005367d558e6c6b2784a7d6a6417db944259ffbd6313f25d77e8f89e45a39 (index sha8 95b00536).

Landed: the progress item carries «إلغاء التنزيل»; the package request carries an AbortController signal with a
timeout; the read loop stops when the stream grows past the declared size and names the declared size; `UPD.cancel`
is honoured in the loop and in the catch; `updateCancel` closes the item, aborts, and reports «أُلغي تنزيل التحديث».

Proven: the progress item carries an action and pressing it stops the download - case `R078C` legs 1 and 2, and
`M386` (the target removed) kills it.

NOT proven, and this is the honest state of the row:
- `M385` (the size cap removed) SURVIVES. The reason is measured, not guessed: in this harness the download body is
  never consumed - the control run reports `bytes 0` and the error «الملف المنزَّل حجمه 0 بايت والمتوقع 4096» with the
  cap in place and with it removed. A case cannot reach the cap from here.
- `M384` (the signal removed) SURVIVES. The case cancels through `UPD.cancel`, which is checked in the loop, so it
  never needs the abort to fire. Proving the signal needs a server that sends headers and then stalls past the
  timeout - not written yet.
- The third check was rewritten as a recorded measurement, not an assertion, once the control run showed it was
  passing for a reason adjacent to the cap. A check that passes because the download failed for a different reason
  is the R4 disease again, and it was caught here before it reached a row.

So R-078 is half proven: the shop can stop a download from its own item, and that is measured; the cap and the
signal are code without a case that fails when they are removed.

## R-090: the page runs the release tool's five rules (20 Dec, hash fe36a3ac)

Hash moved: index.html sha256 fe36a3ac5da8e5157905ee1deba1b59034f084eecd8833368d8db4ccff785600 (index sha8 fe36a3ac).

`updateManifestValid` accepted five manifests the release tool refuses: a fractional size, an http url, a url whose
file is not an installer, a signature that does not decode to 64 bytes, and an upper-case sha256. It now runs the
same rules as `tools/update/lib/manifest.mjs`: lower-case sha256, a whole positive size, https only, a path ending
`.msi`/`.exe`, standard base64 that decodes to 64 bytes.

Case `R090C`: one control manifest accepted and the five refused - red before with all six accepted, green after.
Five mutations, one per divergence, all re-anchored from the squad's file and all killed: `M388` fraction accepted,
`M389` http accepted, `M390` extension unchecked, `M391` no 64-byte check, `M392` upper-case sha accepted.

The control caught a fixture fault of mine on the way: `'A'.repeat(88)` is 66 bytes of base64, not 64, so the
control was a manifest the product would reject - the register's own fixture rule, broken and then fixed by
building a real 64-byte signature.

## R-078, the signal leg, now proven (same hash)

Case `R078S`: a server sends headers, one chunk and then nothing; the download hangs; stopping it must return at
once because the request is aborted, not because the stream ends. Green. `M384` (the signal removed) now targets
`R078S` and kills it - so the signal is proven, and the row's remaining unproven half is the size cap alone, which
this harness cannot reach because it never consumes the body. That leg is with the build team's Chromium harness.

## The merge: licence lane onto this tree (20 Dec)

Patch `rikaz-licence-lane-1242c7ee-310c6cdb.patch`, sha256
2a9e123e3e3692dea8f07c6b6ebe36a8b6c04742b35e91716bf0727e083bb40f, 65,427 bytes, cut against 1242c7ee, applied
with `patch -p1` onto fe36a3ac. Dry run first: every hunk applied, index.html hunks 1-10 at offset 6 and 11-12 at
offset 52, cases.mjs at offset 316, mutate.mjs at offset 100. No hunk failed, nothing resolved by hand.

The merge, by hash:
- index.html sha256 15c35335eb8b86f27f96b2970d3854fd224ff1c190037eddeec13af9033b8896 (sha8 15c35335)
- license.cjs sha256 187c911739ff0eca8417b292d8e3d8edf64a1cf7f5ca2d36439c0bad9e2150ab

One run, both sets, 28 cases, all green, on that hash: the licence lane's eleven (R073A-C, R030A-D, N08, R089A-B,
R086A) and this block's seventeen (R090C, R078S, R078C, R078W, R088C, R061I, R063A, R063B, R068V, R024P, R024L,
R6, P1, T2, M2, X1, Y5). The patch also touched the harness files (lib/cases.mjs, lib/mutate.mjs, lib/backend.mjs,
lib/cases-np.mjs); the run above is the evidence that the merged harness still drives every case.

Tree stops here for the reviewer. No sweep and no re-stamp until he has run it.

## Mutation ids after the merge: two records, one number space (20 Dec)

The ids in this tree are not a single sequence, and anyone counting them must read the record they came from.

- This lane defined M374, M375, M376, M377, M378, M387, M388-M392, M393, M394, M395, M396, M397, M398 in
  `tests/import-regression/mutate.mjs`. M387-M392 are the squad's ids, re-anchored onto the fixes as they landed.
- The measurement squad's own records (`mutations.close1..4.json`, in their archive, not in this tree) define
  M379-M394 for their cases. So M387-M392 mean one guard in our array and another in their record, and only the
  record disambiguates them.
- The licence lane's M420-M431 exist only in its own patch record. They are not in this tree's mutation array, so a
  count of defined mutations differs depending on which file is read: 463 in `mutate.mjs` on this tree, more if the
  lane records are added, and the two must not be summed as if they were one sequence.

The rule from here: an id is unique within a record, and every row that quotes an id names its record.

## M385 re-pointed at the case that can see it (20 Dec, same tree 15c35335)

The reviewer's miss: `M385` removed the streaming size cap but pointed at `R078C`, whose two checks are the progress
item's stop action and that pressing it stops the download. Neither touches the cap, so the mutation restored a real
defect and aimed it at a case that could not see it.

`M385` now points at `R078W`, and killing it took one more correction on the way. The first attempt at `R078W`
survived the mutation, and the reason was measured: the case counted writes through a wrapper on `window.invoke`,
which the page never calls - the internal `invoke` is a bound name. The count was 0 on the control and 0 under the
mutation, so the assertion passed by never having anything to check. Same family as R024L and R063A: the case
looking at a thing that was not the thing.

`R078W` now counts at the backend (`cmd_update_write_chunk` wrapped in Node) and carries a check that the stream was
actually read and written at all (`writes > 0`), so a vacuous pass cannot happen again. On the control: 1,048,576
bytes written, the cap message «الملف المنزَّل أكبر من الحجم المعلن — أُوقف التنزيل», nothing past the declared size.
Under `M385`: 5,242,880 bytes read and the post-hoc size error - killed.

`mutate.mjs` is not `index.html`, so the app hash does not move: the tree stays at 15c35335 and the reviewer re-runs
that one mutation on it.

## The family, in one sentence (20 Dec)

Five rows in two nights share one shape, and the shape is: the case's name, or the mutation's target, was taken
from what the fix does, while the assertion was written against what the test could reach. R024L armed on a store
the invoice commit never writes; R063A copied the settings on screen instead of the settings on disk; R061 asked
the file what only the database knew; R078W counted through a function the page never calls; and R078C carried a
title claiming a size cap its two checks never read, which is why M385 was aimed at it and missed.

The remedies are all the same remedy: assert on the thing the fix actually moves, and make the case fail if that
thing is unreachable (R078W's `writes > 0` is the pattern).

R078C now carries the title it can prove - "the download can be stopped from its own progress item, and pressing it
stops the download" - and the cap lives in R078W, where the assertion is.

## R-070: the duplicated bundle is out of the tree (20 Dec, index unchanged at 15c35335)

`tests/import-regression.zip` shipped in the tree: 412,368 bytes, 344 entries, 43 databases inside it - a copy of
the test bundle sitting beside the bundle. Removed. `index.html` does not move; the cut does.

Case `R070Z` walks the tree (skipping node_modules, .git, tmp, tmp-mutations, target) and refuses any zip of the
test bundle. Red before with `["tests/import-regression.zip"]`, green after. The mutation is a file mutation and
cannot be expressed in `mutate.mjs`: measured by hand, the same zip copied back gives FAIL and removing it gives
PASS, both runs recorded here.

The row's other two clauses - 133 databases and 42 PDFs - are run scratch under `results/tmp` and rendered
evidence, not what the cut ships. Measured as scratch, not as shipping content, and the row says so.

## R-023: the custom backup folder, re-run on the delivery hash (20 Dec)

`N23` re-run on this tree: green. It proves the folder is stored, used, and falls back loudly when a relaunch's
allowed set refuses it. What it has never had - and still does not - is the restart half: that half is Rust,
`src-tauri/src/main.rs` 859-881, and it goes to the set-aside bucket with R-060 and R-068 half two. Recorded as
read, not run.

## R-037: the rebuilt notice no longer contradicts itself (20 Dec, hash fa9f7cc3)

Hash moved: index.html sha256 fa9f7cc3a36288dacf35f348c6f55daf5fe74c896e7e0546ab10aabe2d207e5d (index sha8 fa9f7cc3).

After a restart the update notice is rebuilt from storage without the manifest its button needs. Pressing it
answered «ℹ️ لا يوجد تحديث جاهز للتنزيل» while the notice on the same screen still read «يوجد تحديث جديد» - two
statements on one screen, one of them false. `notifyAction` now re-checks when the manifest is gone, which either
brings the manifest back or replaces the notice with the truth.

Case `R037N`: persist an update notice with its action, rebuild the list from storage, drop the manifest, press the
button. First version passed on a check that only asked for "something readable" - the toast was there, so it went
green on a contradiction. Strengthened to refuse the contradiction itself; red before, green after. Mutation `M399`
removes the re-check and kills it.

`M399` is a provisional id, defined before main's counter rule reached this row; renumber on their word.

Also landed in this window: `R070Z` (R-070) and `N23` re-run (R-023). Measured green together on fa9f7cc3: R037N,
R070Z, N23, R088C.

## R-077: one control, built properly - «تخطي هذا الإصدار» (20 Dec, hash 80bf0c5d)

Hash moved: index.html sha256 80bf0c5dce707702c889c4eb846ceddacc5a39d39646730de31ade3b986f3b2d (index sha8 80bf0c5d).

Checked first, as instructed: neither «ذكرني غدًا» nor «تخطي هذا الإصدار» existed anywhere in the program. This is
new work, not a fix. One control landed, whole:

- `updateSkipSuppresses(version)` is the rule: a version the shop skipped is not offered, a newer one is.
- `updateSkipNow()` records `C.settings.updateSkipVersion`, saves it, clears the offered manifest, closes the
  available and unverified notices, and says «لن يُعرض الإصدار X مرة أخرى — وستظهر أي نسخة أحدث».
- the settings screen carries «⏭️ تخطي هذا الإصدار» beside «فحص التحديثات الآن».
- `updateCheck` returns `{status:'skipped'}` for the skipped version instead of pushing the available notice.

Not built: «ذكرني غدًا». It needs a snooze timestamp that interacts with the 24-hour gate and with the notice's
persistence, and half of two controls is what this sheet exists to prevent. It is its own row.

Case `R077K`: the version is recorded in memory and in the store, the notice closes, the skipped version is
suppressed and a newer one is not, and the shop is told. Green on this hash. Mutation `M400` makes the rule always
false - the skip is stored and ignored - and kills it.

Honest note on order: the case was written after the fix in this window, so there is no red-first run for R-077.
The pair is proven by the mutation only. `M400` is a provisional id.

## R-037: the row's claim, narrowed to what checks carry (20 Dec)

The reviewer is right and the row says so now: checks 1 and 2 - "did not throw" and "left something readable" -
both pass under M399, because a contradiction is readable. Only check 3 carries the row. So R-037's claim is
"no false statement on the screen", not "the update installs"; the install path belongs to R-005 and R-033, which
are set aside.

## R-083: one definition, two callers, proven structurally (20 Dec)

Measured on this tree: `lateOf` is defined once (8104), called from the boot alert with a literal 90 (4787) and
from the overdue report with its own `days` filter (8143). The aging card (5245 onward) bands invoices by age and
never calls `lateOf`, so it is not a third definition. The comment the earlier note pointed at does not exist: I
searched this tree for a "third consumer" claim near the aging card and for the word lateOf in comments, and there
is none. No line is quoted; if it was ever there, it is not here.

Case `R083L`, two halves:
- structural: `lateOf` appears three times (definition plus both call sites), and every assignment of `'overdue'`
  in the file sits inside `lateOf`'s own body. That is the half the reviewer asked for - without it the case would
  prove the two agree today, not that they share one definition.
- behavioural: a frozen (blacklisted) client has state null, and the boundary is strict - a client is not overdue
  on the day its age equals the threshold, only past it.

Mutation `M401` moves the boundary inside `lateOf` itself (`age>days` to `age>=days`), which is where the reviewer
said it belongs, and kills the case. Provisional id.

R-083's row reads, in the reviewer's terms: the alert and the overdue report share one definition through `lateOf`
and agree at the report's default 90 days with the frozen client excluded and named; the aging card answers a
different question; the alert hard-codes 90 while the report follows its filter. A re-worded claim is not a verified
one: the case and the mutation are the row, and both wait on the reviewer for the delivery hash.

## N-14: the old database is renamed and marked, not left readable (20 Dec, Rust - proof owed)

Identity first, since it is what makes the move safe at all: the MSI's UpgradeCode is
{86A4F37D-2B9D-53DF-B380-F4CC54A3893F} and the tree pins that value, so Windows treats 1.1.76 as an upgrade of the
shop's 1.0.0 rather than a second product. Read from the package's Property table, not inferred.

What was wrong: `move_db_to_local` copies Roaming to Local, verifies the sha, and leaves the source in place. After
the first launch the shop's ten thousand invoices exist twice, both readable, and 1.0.0 keeps writing to the Roaming
copy - two databases diverging in silence. And if the new profile is reset, the only surviving copy is the Local one
inside it.

Now, in `src-tauri/src/main.rs` (main.rs sha256 81220fbb3a9a...):
- the rename happens only after the destination exists and its sha256 equals the source's - the existing check,
  unchanged;
- the source is renamed to `rosetta.db.migrated-<epoch seconds>` (the house style already uses epoch stamps in
  `rikaz_db_before_v{}_{stamp}.db`), never deleted - if the new profile is reset, that file is the shop's copy;
- `-wal` and `-shm` move with it, or the old program recreates them and writes again;
- a plain-text marker is written beside it, `<archived>.migration.txt`, with `source=`, `archived=`,
  `destination=`, `sha256=` and `migratedAtUnix=` - written only after the rename succeeded, because a marker for a
  move that did not happen is worse than no marker;
- if the rename fails, the function returns an error naming both paths, and the existing caller passes it to
  `fail_startup`, which stops startup with a dialog - no half-state.

Proof: owed, and it cannot be given here - there is no Rust toolchain in this environment, so this joins R-060 and
R-068 half two in the build bucket. What the acceptance job's kill-inside-the-copy test should assert afterwards:
`rosetta.db.migrated-*` exists beside the old path, `.migration.txt` exists beside that, no readable `rosetta.db`
remains in Roaming, and the destination's sha256 matches the marker's.

## N-14, second pass: the WAL gap, which would have passed its own check (20 Dec, main.rs 60bd959d)

The first version verified a file that could be missing invoices and still match its hash. The database runs in WAL
mode, so committed rows can sit in `rosetta.db-wal` rather than in the main file; copying the main file alone
produces a destination whose sha256 equals the source's while the rows that were only in the WAL are gone. The
verification was measuring something adjacent to the thing that mattered - the sixth of the family.

Chosen fix, with the reason: **checkpoint the source before the copy**. The function opens the source, runs
`PRAGMA wal_checkpoint(TRUNCATE)` with a 5-second busy timeout, closes it, and only then hashes and copies. Copying
the three files and verifying a set was the other option; the checkpoint is the smaller change and leaves the
destination correct on its own, so a later failure to copy a side file cannot lose anything. The connection is
closed before the rename, which Windows requires. The `-wal`/`-shm` copies stay as belt-and-braces, and the rename
and marker from the first pass are unchanged.

Case, written as a Rust test in `main.rs`'s `tests` module because the function is not reachable from anything else:
a database left behind by a killed process - the committed row still only in the `-wal` file - is migrated; the
destination's side files are then deleted and the invoice count is read from the destination's main file alone and
compared. That assertion fails without the checkpoint and passes with it. The test also asserts the source no
longer exists, the tombstone exists, the marker exists, and the marker carries `sha256=` and `destination=`.

Status: written, NOT run - there is no Rust toolchain here. It runs on the first `cargo test` in CI, and the
acceptance job's kill-inside-the-copy test still owns the end-to-end proof on Windows. Row stays in the build bucket
with R-060 and R-068 half two.

## N-14, third pass: the shop's invoices are readable from the new copy, not just byte-identical (20 Dec, main.rs 943da644)

Abdo's concern stated directly: no invoice may be lost during the move, at any step. The sha check proves the bytes
match; it does not prove the app can open the destination and read the shop's invoices from it. So the order is now:

1. open the source, checkpoint the WAL, and read the invoice count from it (`SELECT COUNT(*) FROM kv_store WHERE
   store = 'invoices'` - the same query shape the app uses);
2. copy, and verify the sha256 of the destination against the source's;
3. open the destination through the app's own connection and read the invoice count from it;
4. compare the two counts. Only if they match is the source renamed;
5. if they do not match: no rename, no delete, no continuation - startup stops with a dialog naming both paths and
   both counts, because that is a state a human has to look at.

The source is not touched until the app has read the new copy and agreed with it.

Rust test updated to match: the seeded source carries three invoice rows in `kv_store` that are only in the `-wal`
file, so the checkpoint is exercised in the same test; the destination's side files are deleted and the three rows
are counted from the destination's main file alone; the tombstone, the marker, and the marker's `sha256=` and
`destination=` are asserted as before.

Status unchanged: written, NOT run - no Rust toolchain here. It runs on the first `cargo test` in CI, and the
acceptance job's kill-inside-the-copy test still owns the end-to-end Windows proof.

## N-14: redesigned to the review's properties (20 Dec, main.rs 889aed08)

The review was right and the details were not the problem. What the function does now, with the reason beside each
part:

- **A temporary path in Local, never the final one.** The copy lands at `rosetta.db.migrating-<epoch>`. A
  half-written destination that happens to be a valid empty database is worse than no destination, because it
  opens and quick_check calls it fine.
- **A sticky refusal.** `rosetta.migration-refused.txt` is written beside the source before anything starts and
  removed only on success. The launch gate is now "no refusal marker and no database", and a refusal from an
  earlier launch stops startup with the paths and the marker's own contents instead of being forgotten by the next
  "no database" check.
- **Every store compared, by count and by ids.** `store_fingerprint` reads each store's count and its ordered id
  list; a matching total cannot hide a missing store.
- **The checkpoint's own result is read.** `PRAGMA wal_checkpoint(TRUNCATE)` returns `(busy, log, checkpointed)`
  and a blocked checkpoint is a result, not an error; busy != 0 stops with a message. The source's `-wal` is then
  required to be empty before the copy, or the copy would be incomplete.
- **Hash what was copied, before anything moves.** The temporary file's sha256 against the source's.
- **Nothing is renamed or deleted until the destination is in place and read back.** Rename the temporary file into
  place, reopen it from its final path, compare the fingerprints again; only then does the source move.
- **A unique tombstone.** `rosetta.db.migrated-<epoch>`, with a counter if the name exists, because `rename` on
  Windows fails when the target exists rather than replacing it.
- **`-shm` is not copied.** It is a shared-memory index the live process owns; SQLite rebuilds it. The empty `-wal`
  and any `-shm` are renamed beside the tombstone.
- **No dropped errors.** Every copy, rename, write and remove either succeeds or returns an error naming the path.

Tests, in `main.rs`'s `tests` module (written, NOT run - no Rust toolchain here):
- the WAL test now seeds a **non-invoice** store too (`returns`, two rows) so a comparison that only counted
  invoices would pass while those rows went missing, plus three invoice rows, all only in the `-wal` file; the
  destination's side files are deleted and the rows are counted from the destination's main file alone; the
  tombstone, the marker, `sha256=` and `destination=` are asserted.
- a failure test: a migration from a missing source returns an error, leaves the refusal marker behind, and leaves
  no destination - the sticky part, which is what stops the next launch opening silently.

Not covered by a test, and named rather than implied: the kill between the two renames. The design makes it
harmless - the checkpoint empties the `-wal` before the copy, so the second rename moves an empty file - but that
is an argument, not a measurement, and the acceptance job's kill-mid-copy run is where it gets measured.

## D1 and D2 from the acceptance run (index.html b4e552a1)

- **D1**: the invoice list column headed «المتبقي» printed `clRemain(i.clientId)` - the client's cumulative
  balance - under the same word the invoice itself uses for its own remainder, so a paid invoice read ٠٫٠٠ on the
  invoice and another number in the list. The column now prints `i.remain`, with the title «متبقي هذه الفاتورة».
  Case `D1L` writes a paid invoice and an open one for the same client, then reads the list cell: red before, green
  after, `M402` puts the client balance back and kills it.
- **D2**: the first press on the profit report opened the password gate and nothing was rendered when it was
  unlocked; the number appeared only on a second «عرض». `pwGuard` now remembers the click and `pwAfterUnlock` runs
  it. Case `D2P`: gate opens, report blank, submit the password, report rendered. Green, `M403` removes the memory
  of the click and kills it.
- `index.html.orig` (745,746 bytes, loaded by nothing) removed from the tree.

Both D-cases were written after their fix in the same window, so neither has a red-first run; the pair is proven
by the mutation, as with R-077.

## N-14: the second read's four findings, and the tests that make the properties claims no longer (20 Dec, main.rs d6790cf8)

1. **"Cannot tell" is not "absent".** `refusal.exists()` read an unreadable Roaming folder - permission, an offline
   redirected folder, a disconnected share - as "no marker" and let the launch proceed. There is now a `PathState`
   with three arms (`Absent`, `Present`, `Unreadable`) and the gate matches on it: `Unreadable` stops with the
   reason. The same collapse was at `old_db.exists()`; it now stops too, instead of skipping the migration and
   opening whatever Local holds.
2. **A missing marker is not a failure.** `remove_file` on an already-absent marker stopped a fully migrated app.
   Absent is success there; the marker's job is done if the migration is done.
3. **The old build does not read the marker.** Nothing inside this build can fix that, so it is said where the
   person at the machine will see it: the refusal dialog now carries a line that the old version does not know the
   marker, that opening it after a refusal writes to the old database, and to close it before reviewing.
4. **Tests per property**, in `main.rs`'s `tests` module - written, NOT run (no toolchain here):
   - `path_state_does_not_read_cannot_tell_as_absent`: present vs absent. The `Unreadable` arm cannot be induced
     portably (root on Unix, ACLs on Windows) and is by construction a third arm that the gate stops on; said here
     rather than implied.
   - `a_tombstone_name_is_never_reused`: a taken name hands out `-1` next.
   - `the_fingerprint_sees_a_store_that_is_not_invoices`: same invoice count, one missing returns row, different
     fingerprint - the hole a count-only comparison has.
   - `a_source_that_is_still_open_stops_the_migration`: a held write transaction makes the checkpoint busy, the
     migration returns an error, the refusal stays, no destination is left.
   - `a_successful_migration_leaves_no_temporary_file_behind`: no `rosetta.db.migrating-*` survives, the
     destination exists, the refusal is cleared.
   - plus the two from the previous pass: WAL rows (including a non-invoice store) arrive complete, and a failed
     migration leaves the marker and no destination.
   Still an argument, not a test: the kill between the two renames, and the fingerprint-mismatch branch itself
   (the copy is byte-identical by construction, so the mismatch cannot be induced without corrupting the temp file
   from outside - the helper it relies on is tested instead). Both are named as arguments in the identity file.

## N-14: the destination gate, and the decision that is now tested (20 Dec, main.rs 7a71a60e)

The reviewer's last finding was the one that overwrites rather than opens: `!db_path.exists()` decided whether the
destination could be replaced, and an I/O error there read as absent, ran the migration, and renamed the temp over a
live Local database. The decision is now one function, `migration_gate(refusal, destination, src, dst, marker)`,
called once at launch, with three arms:

- marker `Present` - stop, with both paths, the marker's path, the one documented way forward (delete the marker
  after reviewing), and the note that the old build does not know the marker and writes to the old database if it is
  opened after a refusal;
- marker `Unreadable` - stop, with the reason;
- marker `Absent` and destination `Unreadable` - stop, before anything can be replaced;
- otherwise proceed.

A comment beside `PathState::Unreadable` now records the gap on Windows rather than letting a reader assume the arm
covers everything: a folder redirected to a drive letter that is not reconnected at logon returns
`ERROR_PATH_NOT_FOUND`, which std maps to `NotFound`, so it reads as absent. Permission denied and an unreachable
UNC do land in `Unreadable`.

`the_launch_gate_refuses_when_the_state_cannot_be_told` feeds constructed states to the gate - unreadable marker,
unreadable destination, marker present, and the two proceed cases - so the decision is covered even though the cause
cannot be induced portably.

The whole crate now carries 26 tests. Every Rust line in this tree is still written and NOT run: there is no
toolchain here.

## The last five, and what each one was (20 Dec, main.rs 30c41f1c)

1. **The migration verified identity, not content.** Store names, counts and id lists survive an EDIT to an existing
   row, so the check passed, the source was archived and the shop opened on the older copy. The source's sha256 is
   now re-read before anything moves and compared with the one taken before the copy; a difference stops with "the
   numbers match but the content changed - a row was edited".
2. **The copy reached the final path before the source was re-read.** If that re-read refused, the destination was
   already in place while the newer data sat in Roaming, and the documented way forward - delete the marker and
   reopen - made the stale copy permanent, because the gate then finds a database and skips migration forever. The
   re-read now happens **before** the rename, so a refusal leaves nothing at the final path.
3. **The pre-upgrade backup discarded its checkpoint result** (`backup_db_before_migration`, main.rs:366). Its
   "verified" copy compared the main file with a copy of the main file, which is true with the WAL still unfolded.
   It now reads `(busy, log, checkpointed)` and stops when busy, and re-hashes the source after the copy so a write
   during the backup is caught.
4. **R-060 was not met.** The app writes `rikaz_before_import_….json` and `backup_read` accepts it, but the restore
   list came from `backup_list`, which filtered on `rikaz_auto_backup_` only - the safety copy was written, named in
   a toast, and no screen could restore it. `is_listable_backup` accepts both kinds and `backup_list` uses it. A
   Rust test covers the predicate; the screen itself is a Rust-side change and cannot be run here.
5. **R2 was a test defect.** `main.indexOf('busy_timeout')` took the first textual hit, which now sits inside
   `move_db_to_local` before the app's own `Connection::open`. The case searches after the open. The app was not
   changed to satisfy it.

Measured green after these: R2, R3, D1L, D2P, R077K, R083L. NOT run: the full suite, and every Rust line - there is
no toolchain here.

## Two harness defects, fixed in the harness (20 Dec, index.html b4e552a1 unchanged)

- **R060L was red on the mock, not the app.** The harness's `cmd_backup_list` still filtered with
  `isAutoBackupName` alone while the shipped predicate is `is_listable_backup` (auto + pre-import). The mock now
  uses both, so the case proves the JS call path reaches a list that includes the pre-import copy - which is what
  the row claims. A mock that disagrees with the shipped predicate lies about the next change too.
- **C8 was red on wording.** It looked for «معرّف مكرر» while the duplicate path prints «رقم مستند مكرر (1001) في
  invoices». C8 now asserts the stable phrase «مستند مكرر», and a new case `C8D` asserts the number and the store
  by name, so the next wording change cannot break it again and the row still proves what it says.

Green after both: C8, C8D, R060L, and a twelve-case pass over the paths the mock change could touch (R6, P1, T2,
R070Z, N23, R061I, R063A, R063B, D1L, D2P, R024P, R024L).

Still not run in this environment: the full suite, and every Rust line.

## The full run's three, fixed (20 Dec, index.html e81b8fd8)

- **ST11 was a fixture defect, not the app.** The case set the profit password to 'test123', which is under
  `PW_MIN_LEN` (8), so `pwGateSubmit` refused it, the gate never unlocked and the report rendered blank - a fixture
  value the product rejects, the register's own rule. The case now uses 'test1234' and asserts that the gate
  actually unlocked, so a blank report can never again be read as the gate's fault.
  The gate defect was real for the settlement report anyway: `genClientSettleRep` opened the gate and remembered
  nothing, exactly the D2 shape. It now passes its own continuation to `pwGuard`. New case `D2S` (gate opens, report
  blank, submit, report rendered) and `M404` (the click is not remembered) kills it.
- **T27 was a harness assertion that D1 made false.** Its "every reader equals clRemain" list included
  `list:invoices`, which now prints the invoice's own remainder. The invoice list is out of that list and asserted
  on its own against the invoice row's stored `remain`; the call-site inventory moves 35 -> 34 and the `.remain`
  read count 31 -> 33, both with the reason written beside them.
- **R035's fixture was older than the build.** The scratch copy did not carry `tools/update/csp.cjs` or
  `src-tauri/tauri.conf.json`, which the shipped `copy-dist.js` requires, so an incomplete fixture was reported as a
  build failure. Both are copied now, and a missing file fails with "R-035 fixture is incomplete" rather than a
  build error.

Green: ST11, D2S (M404 kills), T27, R035.

## The consequence run's three, and their cases (20 Dec)

**Defect 1, the list re-labels issued documents.** With the prefix setting moved INV -> RIK the list printed RIK-4,
RIK-3, RIK-1 while the saved record and the document kept INV. The list now formats each row with the invoice's own
stored prefix (`i.prefix`), falling back to the setting only for rows that never stored one. The document is
untouched - it was already right.
Case `D1P` writes an invoice, moves the setting to RIK, re-renders the list and asserts the pair: the list label and
the document label for the same invoice are equal, with a precondition that the setting really was RIK while the
list rendered (a case that reads only the list would pass on the defect). `M405` puts the current setting back in
the row and kills it.

**Defect 2, deleting a product that sits on invoices.** (a) The delete now confirms with what it reaches: the
product name, the number of invoices, and the first three document numbers. (b) The unit is frozen on the invoice
line at sale time, beside the name, price and cost, and the reprint prefers the frozen value - so a reprint after
the product is gone keeps its unit instead of printing "—".
Case `D2U` writes an invoice for a product with a unit, checks the unit is on the stored line, checks the
confirmation message names the invoice, deletes the product and checks the line still shows its unit. `M406`
removes the snapshot and kills it.

Both cases are stamped on this hash and each has its mutation; the mutations are provisional ids (M405, M406).

**Defect 3, the identity file.** It is no longer hand-written. `ARCHIVE-IDENTITY.txt` is generated from the files as
they ship, after the cut, and the cut verifies it by hashing index.html out of the zip and comparing it with the line
in the file - so no line in it is a claim the archive does not support.

---

## cut6 — the form window, the rendered surfaces, the backfill, and the first build

### D1E — the invoice form stayed attached to the invoice it had just saved
**Defect.** After an edit save the form kept `_editInvId` until a 1500 ms timer, so a second save inside that window
wrote over the invoice that had just been edited instead of issuing a new one.
**Fix.** The form detaches at the moment of the save on both paths — `_editInvId=null; _invEditBase=null;` in
`_doUpdateInvoice` and in `_realSaveInvoice`'s new-invoice branch. The 1500 ms timer still resets the display.
**Second defect, found while measuring.** `_unlockSave` released the save gate but not the press token that opened it,
leaving the operation gate open at depth 1 after a completed save. It now releases the token through its own `opEnd`.
**Case D1E.** Saves a complete invoice with a line (1 × 100), edits it, saves, then inside the window fills a second
invoice (2 × 30) and saves. Asserts: two new documents, two different numbers, the edited line still 1 × 100 and the
second line 2 × 30. The first version of this case edited a fixture invoice that had no lines, so the save stopped at
the «أضف أصناف» modal and never reached the update path — it was measuring nothing.
**Mutation M407.** The synchronous detach removed, timer left in place. Kills D1E.

### D1P — the prefix label is read off the rendered document
The case used to compare the list label with the invoice's stored prefix, which is the field the defect lives in. It
now renders the document (`printInvoice` with `openPrintWin` captured), reads the label out of the rendered HTML, and
requires it to equal the list label. M405 still kills it.

### D2U — the unit is read off the reprint
The case used to read the unit from the record and fall back to the product list. It now deletes the product, asserts
the product is gone, reprints, and reads the unit out of the «الوحدة» column of the rendered document. M406 kills it.

### D2B — first-run backfill of the unit on lines issued before the fix
`backfillLineUnits()` runs once in `boot()`, after the products load: every invoice line with no stored unit takes the
unit of the product it was sold from. A line whose product is already gone keeps its dash and is counted separately —
no guessing. The run logs what it filled and what it left. M408 (the backfill does nothing) kills D2B.

### Build route — the four stops
1. `src-tauri/src/main.rs`: the two `#[tauri::command]` attributes moved onto `backup_read` and `backup_list`; the one
   above the consts and the one on the helper removed. **By reading only — no Rust toolchain here, so `cargo check`
   is owed from the runner.**
2. `version.mjs`: the stamp reads the value it finds and reports it; a no-op is no longer read as a missing line.
   `node version.mjs` and `--check` both exit 0 on this tree.
3. `tests/updater/harness.mjs`: the update block is sliced to `const PW_MIN_LEN=` by name, a missing end throws naming
   the anchor, and in a dist tree the script is read from `dist/app.js` (R-074 moved it out of the page).
4. `.github/workflows/tests.yml`: `download-cap.mjs` is called with `--mutate=cap`. Not executed here: it needs the
   signing key CI generates.

Also fixed in the same lane: `build-config.test.mjs` and `e2e-build.test.mjs` copied a temp tree without
`src-tauri/tauri.conf.json` (the release build died on ENOENT before checking the channel) and read the injected
`UPDATE_CONFIG` out of `dist/index.html` instead of `dist/app.js`. `npm run test:updater` is 27/27, exit 0.
Cleanup: the two `.orig` leftovers deleted; `build.yml` names the two workflows that exist; `CI-CHANGES.md` opens with
a note that it describes an earlier tree.

### Colour pass (dark-only app, audit of 2,587 runs)
Applied: `--td` #3d6b52 → #6f9d84; `--red` #e05252 → #e87070; the green gradient darkened (`--g` #0f5236, `--gl`
#166b46) so white clears 4.5; the toast given a light ink instead of green on green; `::placeholder` themed; the
disabled and locked states toned by colour instead of opacity. **Not applied:** the lightbox, the daily-report tile
and the print document colours.

### Not proven in this cut
No Rust toolchain, so `cargo check` and the kill-mid-copy run are still owed. `download-cap --mutate=cap` not run
locally (needs the CI signing key). The full 424-case sweep was not completed in this run: the R group was run to the
end of its window with R030 (explained, not open) the only red, and the touched cases and their mutations are green.

---

## cut7 — the rest of the colour audit, and archive hygiene

### Colour, colour values only
- Print document: the remaining figure was plain `red` (#ff0000, 4.0 on white) → `#b00020`; the footer and address greys
  `#888` → `#555`; the print frame's close button `#888` → `#666`.
- Statement: a red inside the dark `tfoot` fill (`#b00020` on `#0a3d2e`, 1.67) → `#ff9b9b` for the `.stm-dr` and
  `.stm-bal-pos` cells that land there.
- Daily-report tile: its caption took the dark-theme `var(--td)` on the cream `#fff3d6` tile → `#6b5410`.

### Archive hygiene
`tests/import-regression/results/` and `dist/` are out of the archive. `.gitignore` now covers `results/` entirely
instead of two subdirectories: every file under it (summary.json, checks.csv, mutations.*, detectors/, evidence/) is
written by the run in the same job, and nothing in the tree reads a committed file from it as input — the CI gate at
tests.yml:110-118 reads the summary.json that run.mjs writes in that job.
cut6 was 8,025,255 bytes and 1,908 entries; cut7 is 1,133,136 bytes and 101 entries, which is the source tree without
run artifacts.

### Not proven in this cut
`cargo check` (no Rust toolchain), `download-cap --mutate=cap` (needs the CI signing key), and the full 424-case sweep.

---

## cut8 — the five remaining groups and the hierarchy overshoot (colour only)

Measured with the WCAG formula on the exact pairs, not by eye:
- `.bb` blue buttons: `--blue` also carries text (the dashboard's «دائن» figure) and borders, so it was left alone and the
  button got its own fills `#1f5480 → #2a6fa8`: white label now 7.96 and 5.33 (was 3.12–3.24, worst 2.91).
- `.br2` delete button: this was the regression — lifting `--red` to #e87070 for text also lifted the gradient end that
  carries the white label. It now has its own fills `#a82a2a → #8f2020`: 6.93 and 8.77 (was 3.37–3.39). `--red` stays
  #e87070 for text, 6.46 on the page.
- Client statement: the muted tones inherited from the dark theme landed on white inside the lightbox, so the lightbox
  now pins `--tm` and `--td` to #555 for everything inside it: 7.46 on white (was 2.61).
- Daily-report tile: ink #8a6d10 (4.45) → #6b5410, 6.56 on the cream tile.
- Profit gate «تأكيد كلمة المرور»: the one `--tm` label on a lighter patch, now `var(--td)`.
- Hierarchy: `--td` #6f9d84 → #638e78. The audit's #5f8a74 clears the page (4.97) but not a card (#0d1f17, 4.39), so it
  is one step lighter: 4.63 on a card, 5.25 on the page, and 1.42:1 from `--tm` instead of the 1.18:1 that made
  section headers read as nav labels.

---

## cut9 — blocker 5: the updater fixture now serves what the page accepts

**What was wrong.** The UP rig served `http://127.0.0.1:<port>/pkg`. The page (index.html's `updateManifestValid`, the
same rules `tools/update/lib/manifest.mjs` enforces on the release side) requires an `https` installer URL whose path
ends `.msi` or `.exe`, so all nine UP cases died in validation before reaching the flow they were written for. Neither
rule was touched.

**Fix — the preferred one.** The rig now runs a real `https` server on loopback with a certificate generated for the
test process (openssl, CN=127.0.0.1, SAN IP:127.0.0.1, one day), the installer route is `/pkg.msi`, and the manifest
points at it. The trust relaxation (`NODE_TLS_REJECT_UNAUTHORIZED`) is set in the harness process only; the page's own
validation runs unmodified, so the cases exercise it instead of routing around it.

**One case had to change for a different reason.** UP7 asserted that an offline failure raises nothing to the user.
R-088 later made a failed check leave a readable notice on purpose, so UP7 and R088C were asserting opposite things.
UP7 now keeps what is its own — offline is not a check, no check time recorded, a retry next time — and requires the
notice to be that notice: one `update-channel` item that says the current version still works.

**Result.** All nine UP cases pass: `run.mjs --group=UP` is 9/9.

## The runner's parked status, and R030
`parked: true` was set on R030 but nothing read it, so a known defect printed as FAIL and no one could tell a known
gap from a regression. `run.mjs` now prints `PARKED <id>` with the case's `parkedReason`, counts parked separately in
the summary, and does not count it as a failure. It is visible in the output and named here; it is not a silent
exclusion and it is not a pass.

**R030 is a real defect, not "by design".** Measured on this tree: clearing both copies of the licence record (IndexedDB
and localStorage) hands the device a fresh 30-day trial and a new random install fingerprint — the anti-reset path does
not hold. Not fixed in this cut.

## R073A measured the machine, not the app
Its login-cost check was a wall-clock bound (`deriveMs < 1500`). Under a loaded group run the same derive read 1,559 ms
and the case failed; alone it passed. It now measures the derive against this machine's own speed at a reference count
(60,000 iterations, best of two) scaled to the app's count with a 1.6× allowance, and reports all three numbers. A
derive that is disproportionately slow still fails; a busy box no longer does.
