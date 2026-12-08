## 0.9.4 (2026-12-08)

### 🩹 Fixes

- Read XLSX workbooks that use an explicit namespace prefix for SpreadsheetML elements. ([e1300d36](https://github.com/xarleyn/dsh-plugins/commit/e1300d36))
- Accelerate paragraph matching in document comparison with an in-process Rust WebAssembly kernel. Preserve comparison scores and the original fallback on runtimes without WebAssembly code generation. ([f2a5ccda](https://github.com/xarleyn/dsh-plugins/commit/f2a5ccda))
- Rebuild converted documents on their first request after the configured cache age expires. ([0f45a05b](https://github.com/xarleyn/dsh-plugins/commit/0f45a05b))
- Support DeepSeek Harness 0.2.2-rc.5 and resolve the host release consistently across plugins. ([cac570d7](https://github.com/xarleyn/dsh-plugins/commit/cac570d7))
- Read Word 97–2003 attachments directly in the chat and convert them to downloadable DOCX documents on request. ([be12188d](https://github.com/xarleyn/dsh-plugins/commit/be12188d))
- Read DOC, DOCX and PDF fragments from the selected source with references to the original text block, section, table row or page. Keep repeated extraction results briefly in the isolated reader's memory. ([f55b7d11](https://github.com/xarleyn/dsh-plugins/commit/f55b7d11))

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-kit to 0.9.0

### ❤️ Thank You

- xarleyn @xarleyn

## 0.9.3 (2026-11-17)

### 🩹 Fixes

- Require structured document comparison witnesses and repair reviewer protocol failures against the unchanged candidate within the existing activation and deadline budgets. Preserve exact file fingerprints and independent read checks. Restore compound DOCX attachments after a saved session resumes and report exact artifact byte sizes. ([4d31b01e](https://github.com/xarleyn/dsh-plugins/commit/4d31b01e))

### ❤️ Thank You

- xarleyn @xarleyn

## 0.9.2 (2026-11-17)

### 🩹 Fixes

- Capture document comparison witnesses in native structured reviewer output and verify the exact source and deliverable passages against the reviewer's own reads. Report complete SHA-256 values on document producer receipts. Restore existing DOCX attachments in compound redelivery requests while preserving every other requested action and any newly created artifacts. ([4123dbda](https://github.com/xarleyn/dsh-plugins/commit/4123dbda))

### ❤️ Thank You

- xarleyn @xarleyn

## 0.9.1 (2026-11-16)

### 🩹 Fixes

- Support DeepSeek Harness 0.2.2-rc.3 and Cordis 4.1. Plugins that use the new session, delegation or provider error APIs require this Host line. ([7e758d8a](https://github.com/xarleyn/dsh-plugins/commit/7e758d8a))

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-kit to 0.8.1

### ❤️ Thank You

- xarleyn @xarleyn

## 0.9.0 (2026-11-13)

### 🚀 Features

- Edit existing XLSX, CSV and TSV attachments into new artifacts with source-version ([8a157918](https://github.com/xarleyn/dsh-plugins/commit/8a157918))
  checks and bounded cell patches. Preserve unrelated XLSX package parts and expose
  edited workbooks as downloadable chat attachments.

  Add literal multi-sheet search and deterministic cell/sheet comparisons, with
  source-bound pagination, optional cell formatting and XLSX package-part hashes.

- Prevent accidental repeat edits from the same input within a turn. Group previous ([383c8271](https://github.com/xarleyn/dsh-plugins/commit/383c8271))
  outputs while keeping them downloadable, and support a byte-identical Save As.
  Defer answer review while native child runs are active.

### ❤️ Thank You

- xarleyn @xarleyn

## 0.8.3 (2026-11-12)

### 🩹 Fixes

- Preserve embedded fonts from registered Word references when a renderer omits the font parts, keeping generated documents readable by Word and office converters. ([4c40a2fc](https://github.com/xarleyn/dsh-plugins/commit/4c40a2fc))
- Request the independent reviewer's native structured result consistently instead of asking for a text-only JSON fence that cannot complete the review. ([7b1c00b7](https://github.com/xarleyn/dsh-plugins/commit/7b1c00b7))
- Expose template preview completeness and continuation offsets so long registered templates can be read without losing their remaining content. ([48acb337](https://github.com/xarleyn/dsh-plugins/commit/48acb337))

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-kit to 0.8.0

### ❤️ Thank You

- xarleyn @xarleyn

## 0.8.2 (2026-11-09)

### 🩹 Fixes

- Retain queued writes when acknowledgement is uncertain and give every replay claim ([821a710c](https://github.com/xarleyn/dsh-plugins/commit/821a710c))
  its own lease. Restore complete cached document bundles, combine cancellation and
  request deadlines, bound response bytes and release unused response bodies.
  Apply the same authentication rules to redirects and direct requests. Preserve
  repository-relative path and literal search semantics in Git tools.

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-log to 0.4.3
- Updated @yadsh/dsh-plugin-kit to 0.7.0

### ❤️ Thank You

- xarleyn @xarleyn

## 0.8.1 (2026-10-27)

### 🩹 Fixes

- Build the workspace against DeepSeek Harness 0.2.1-rc.3 and widen the published Host support to the whole 0.1.7-to-0.3.0 line. ([2a16d478](https://github.com/xarleyn/dsh-plugins/commit/2a16d478))

  The dependency graph is made homogeneous rather than re-typed: the workspace root declares the 26 Host packages that peer resolution pulls in on its own as development roots through `catalog:dsh-dev`, that catalog gains the ten keys the set was missing, and every development pin moves to `0.2.1-rc.3`. Without those roots the same install keeps 26 packages at 0.1.7-rc.2 and reports conflicting peers, because a catalog entry only reaches a package some dependency edge actually names.

  Each package now declares `>=0.1.7-rc.2 <0.3.0-0` as its supported Host range. The ceiling is written as `-0` so that the host's `includePrerelease` comparison cannot let a release candidate of the next minor line inside it. `compatibility.json` keeps `testedReleases` at `0.1.7-rc.2`: the range says what is supported, the list says what was verified, and acceptance against a real 0.2.1-rc.3 host has not run yet.

  The lockfile is deduplicated as part of the same change, which the workspace dependency rules require.

### ❤️ Thank You

- xarleyn

## 0.8.0 (2026-10-24)

### 🚀 Features

- Add tools for inspecting and reading XLSX, CSV, TSV, ODS and FODS tables and creating spreadsheet attachments with multiple sheets, typed data, bounded paging and explicit text encoding options. ([4a10808f](https://github.com/xarleyn/dsh-plugins/commit/4a10808f))

  Preview spreadsheets in the files and sources panels with sheet selection and bounded row and column navigation.


### 🩹 Fixes

- Share readable operator settings controls and responsive form layouts across nine plugin configuration pages. Allow authenticated web fetch rules to save a zero redirect limit. ([a3e2badb](https://github.com/xarleyn/dsh-plugins/commit/a3e2badb))

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-kit to 0.6.0

### ❤️ Thank You

- xarleyn @xarleyn

## 0.7.0 (2026-10-11)

### 🚀 Features

- Prepare grounded proposals and specifications through a persistent Markdown workflow with accumulated requirements, independent document review, revision-specific human approval and managed DOCX/PDF export. Download complete files independently of preview limits and preserve document comparison metadata and formatting spans. ([997b1c69](https://github.com/xarleyn/dsh-plugins/commit/997b1c69))

  Add a warned Fast composer switch for turn-scoped automatic answer-review waivers, preserving mandatory document verification and revision-specific approval.

  Keep draft filenames and approval actions readable on narrow screens and distinguish unknown artifact sizes from empty files.


### 🩹 Fixes

- Collect source evidence from current tool messages, documentation and document inputs, and structured integration results. Recover completed-turn evidence from journals, aggregate chat sources, resolve equivalent references consistently, and preview evidence documents through the native PDF viewer and document pipeline. ([92b29d42](https://github.com/xarleyn/dsh-plugins/commit/92b29d42))

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-log to 0.4.2
- Updated @yadsh/dsh-plugin-kit to 0.5.1

### ❤️ Thank You

- xarleyn @xarleyn

## 0.6.3 (2026-10-08)

### 🩹 Fixes

- The documents row names the programs it checks, and the Typst mode says whether ([#742](https://github.com/xarleyn/dsh-plugins/issues/742))
  the engine is there.

  The parsers section of the card sends an operator to the journal when a parse
  comes back empty, but the only startup entry the package wrote —
  `documents.installed` — named the tools, the storage root, the templates and the
  Docling address, and said nothing about pandoc, LibreOffice, markitdown or
  Typst. A boot on a machine without one of them logged no warning at all, so the
  sentence pointed at a check nobody ran. The entry now carries the outcome of a
  startup probe over those four programs and repeats the absent ones as
  `documents.programs.missing`, which an ERROR-and-WARN pass over the container's
  log answers. The card names the entry by the very key the Host writes, and a
  test pins the sentence to the list the probe reports, so the promise and the log
  cannot come apart again.

  Choosing the Typst PDF mode was a guess: the label warned that the route needs
  an engine, and nothing on the page or in the log said whether this deployment
  has one. The pipeline section now reads the field the runtime itself refuses on
  and states the engine's presence, so the outcome of the choice is known before
  a document errors out. Where the browser cannot read the row at all, the notice
  says it does not know and names the same entry, rather than passing the package
  default off as this deployment.

### ❤️ Thank You

- qoder-bot

## 0.6.2 (2026-10-08)

### 🩹 Fixes

- A generated DOCX opens with a title made of replacement characters no more. ([#738](https://github.com/xarleyn/dsh-plugins/issues/738))

  `document_create` handed the document title and its metadata to Pandoc as
  `--metadata=key=value` arguments, while the Markdown body went to the same run as a
  file. A backend decodes the files it is given as UTF-8 and its own command line in
  the locale the process runs under, so where no UTF-8 locale is set every byte above
  0x7F of an argument arrives as U+FFFD. `«Отчёт по работе»` is fifteen characters,
  twenty-eight UTF-8 bytes, twenty-six of them above 0x7F — which is exactly the
  paragraph the stand produced: twenty-six replacement characters with the two spaces
  left standing, while the section heading, the two paragraphs and the table, all read
  out of `source.md`, came through intact.

  Document text no longer rides the command line. The provider writes the title and the
  metadata as a UTF-8 YAML file in the job's work directory and passes
  `--metadata-file`, the channel the body already proved, for the DOCX renderer and the
  Typst renderer alike; an explicit title still wins over the front-matter one. The work
  directory is removed with the rest of the intermediates, so nothing of it survives
  into the artifact bundle.

  The regression test runs the provider against a stub that decodes its argv the way a
  backend without a UTF-8 locale does, builds a real `word/document.xml` from the
  metadata it received, and asserts that the Cyrillic title is in it and that no U+FFFD
  is — so the class fails the test, not only the one string.

- A refusal block reads as a refusal again, and a token the Host never declares ([#717](https://github.com/xarleyn/dsh-plugins/issues/717))
  cannot be written down unnoticed.

  Unknown `var(--dsw-…)` is not a missing colour: the substitution yields the
  guaranteed-invalid value, so the browser drops the whole declaration at
  computed-value time and says nothing. `--dsw-alias-bg-error` and
  `--dsw-alias-label-error` are named by no theme sheet — the error ramp is
  `--dsw-alias-state-error-primary` — so every block of refusal text written with
  them lost its fill and its ink together and rendered as ordinary small text,
  which is how issue #717 looked on the Memory tab of a stand with no access to
  the service. The same mechanic had already cost `dsh-sleev` its focus and
  invalid borders (`--dsw-alias-border-brand`, `--dsw-alias-border-error`) and
  `dsh-session-scope` its chip fill (`--dsw-alias-fill-tsp-secondary`).

  Text and borders now take `--dsw-alias-state-error-primary` with a `#b3261e`
  fallback. The theme declares no error *surface* alias — `state-success` and
  `state-warn` have a tint, `state-error` does not — so a block mixes the state
  token the way the Host's own danger control does,
  `color-mix(in srgb, … 8%, transparent)`, and keeps its soft red in both themes.
  Three names that only ever survived behind a fallback are retired where a live
  token exists (`--dsw-alias-bg-elevated` → `--dsw-alias-button-elevated-fill`,
  `--dsw-alias-label-inverse` → `--dsw-alias-label-primary-foreground`), and
  `--dsw-font-family-mono`, for which the theme offers no alias at all, becomes
  the `ui-monospace` stack the other bundles already write. No computed value
  changes except where a dead name had been silently winning.

  `pnpm verify:tokens` (`scripts/verify-design-tokens.mjs`) is the class turned
  into a gate: it collects every `--dsw-*` name substituted under any package's
  `src/` and refuses one the installed `@deepseek-ai/dsh-client-ui-theme` does not
  declare — a dead name behind a fallback included, because the fallback paints a
  colour the Host never chose. The vocabulary comes from the pinned package rather
  than a hand-kept list, so the check needs no harness checkout and reads the same
  version the plugins build against; where the theme cannot be found the gate
  reports that instead of passing. `dsh-plugin-log-ui`'s own bundle pin flips from
  requiring `--dsw-alias-bg-error` to forbidding the dead error names.

- A document the chat made arrives as a file, not as a path. ([#739](https://github.com/xarleyn/dsh-plugins/issues/739))

  A stand that was asked to build a Word document built it and then said nothing
  about it: the answer was a paragraph, the files tab said the chat had no
  attachments, and the only trace of the artifact was a line of text the model had
  copied out of a tool result — `/workspace/work/.qa-users/<account>/.qa/artifacts/…`,
  which is the container's own layout and the account directory inside it. A chat
  whose dialogs are readable by other accounts of the same server has no business
  printing that.

  The producing tools now report each file by its path inside the session
  workspace — the same spelling their own input parameters accept, so a document
  reported by one call is read back by the next — and the pipeline's absolute
  paths stay where containment is checked, inside the runtime. The chat reads
  those names out of the turn's tool results and cards the file under the answer
  that made it: badge, name, size, `Открыть` into the workspace viewer with its
  Word preview, `Скачать` for the bytes. The card is on the roster of the files tab
  too, so the answer's document is listed with what the chat sent. It appears
  whatever the tool-activity switch hides, because a file the reader asked for is
  not tool noise, and where the Host refuses workspace reads the card still names
  the file without offering a control that would be refused. An answer that quotes
  an absolute path anyway — one written before this change, replayed from durable
  history, or rebuilt by a model from the working directory it was given — is
  projected with the workspace directory and the account partition masked out.

### ❤️ Thank You

- qoder-bot

## 0.6.1 (2026-10-04)

### 🩹 Fixes

- The Plugins row of this bundle now reads in the language the host is set to. ([e68cf7d4](https://github.com/xarleyn/dsh-plugins/commit/e68cf7d4))

  A row on the Plugins panel takes its title and description from the package's
  exported display metadata at `./locale/en.json`, not from a label the card
  supplies — that is what lets the same row speak the host's language without the
  card knowing which language it is drawn in. This bundle's English file carried
  its Russian text instead, so an operator on an English host saw the row named in
  a language none of its neighbours used, and a Russian reader had no separate
  string to fall back to.

  The English strings are the ones the plugin has always meant: the pipeline that
  converts Markdown to DOCX and PDF, extracts text, and reaches online sources.
  Nothing moved, nothing was renamed, and the settings namespace the row resolves
  its form under is untouched, so a saved value stays readable.

### ❤️ Thank You

- xarleyn @xarleyn

## 0.6.0 (2026-10-04)

### 🚀 Features

- The documents card opens from the Plugins page now, inside that page's own card ([#656](https://github.com/xarleyn/dsh-plugins/issues/656), [#618](https://github.com/xarleyn/dsh-plugins/issues/618), [#646](https://github.com/xarleyn/dsh-plugins/issues/646))
  rather than in a frame of its own.

  The card sat as a tab of *Settings → Plugins* (`settings.plugins.tab`), the seat
  a plugin takes for a page the Host does not own. This card is not such a page: it
  edits exactly one thing — this bundle's own Config — and `0.1.7` grew a surface
  for that. The Plugins page declares `plugins.row.config`, a keyed seat whose
  entry opens as the configuration of one row, reached by that row's own configure
  control. Registering there is the difference between a settings tab whose name a
  operator has to remember, and a configure control on the row they were already
  looking at.

  The key is `@yadsh/dsh-documents#documents` — the package name joined to the row
  id `cordis.patch.yml` declares. That join is what makes the move cheap and what
  makes it safe: the row id is the same `documents` the Host has resolved this
  plugin's volatile Config under since the `0.1.7` cutover, so the namespace the
  page takes its form from and the namespace this plugin reads are one namespace.
  **Nothing about where values are stored changed**, and a root, a mode or an
  address saved by an older build is read back by this one. The tab's own seat id —
  also `documents` — was the only name left behind, and it named nothing but the
  seat.

  What the card edits did not change: the same sections, the same path-addressed
  writes that let a cleared field re-inherit the composition default. What it draws
  did. The page renders the card surface, the row title, the row id and the
  description line, and mounts the registrant's `page` view under them, so the
  shell this card used to bring — `CardShell`, the canonical CSS, the
  `dsh-plugin-card*` classes, the badge, the chevron and the `<li>` in a
  plugin-owned `<ul>` — left the bundle: beside a first-party row it was a second
  card inside the Host's one, and a heading that repeated the page's own. The
  card-contract gate agrees, and now enforces it from the seat: decision D1 of the
  cutover was reversed on 01.10 to "as the host does", the gate reads the seat off
  the built bundle rather than trusting a declaration, and on a panel seat it
  *rejects* the classes it once required. So the seat is named by a literal at the
  registration, and each control the body still draws for itself — a field, a
  switch, a button — takes its ring from the Host's `--dsw-focus-ring-width` and
  `--dsw-focus-ring-color`, each with its fallback: where a token is undeclared the
  whole `outline` shorthand would be dropped, and a hard-coded outline of ours loses
  to the Host's `focus.css` under pointer modality.

  Three details follow from the new
  seat rather than from a redesign. The page hands its registrant a `ConfigPageForm`,
  which is `{ state, mutate }` — no subscription, no single-field write — so the
  card keeps resolving its own `ConfigForm` for the namespace and that form now
  arrives through the injected face under the name `settingsForm`, where the owner
  prop called `form` cannot shadow it. The page also draws the row's title and
  one-liner itself, from the display metadata the Host reads at
  `@yadsh/dsh-documents/locale/en.json` without activating the plugin, so the
  package ships that file: the row is titled «Документы» — the word the tab's own
  `label` used to carry — and its description is the sentence this entry answers the
  seat's `summary` view with. Without the file the Plugins page names the row by its
  full module name and the surface loses the only wording of its own it ever had. And
  the entry answers two views: `page` is the body, `summary` is the one-liner the
  page falls back to only for a row with no display description — a guard, so a row
  that loses its metadata gets text inside the page's own paragraph rather than a
  whole card.

  The manifest followed the surface: the client half type-imports the Plugins
  page's slot contract, so `@deepseek-ai/dsh-client-ui-plugin-manager` — new to
  both catalogs — replaces `@deepseek-ai/dsh-client-ui-settings-plugins` as peer,
  dev and `dsh.client.inject` entry, and `locale/en.json` is exported and published
  so the Host can read it without activating the plugin. This is `minor` rather
  than `patch` for two reasons. A browser running a host without the Plugins page
  loses the card; and the card is now reached *from that page*, which reads its
  inventory through `api-remotes` and reports itself unavailable on a Host without
  a managed profile — a condition the Settings → Plugins tab never imposed. The
  page is not the loopback-gated settings directory, so a browser on the LAN still
  reaches the card. `compatibility.json` names the first: its required client
  features say `plugins.row.config` where they named the tab, and its range already
  starts at the release that grew the seat. The second is a consequence of the seat,
  not of a version a consumer can fence on.
  `scripts/verify-package.mjs` asserts the new pair (the slot literal and the
  `@yadsh/dsh-documents#` key prefix in the shipped bundle, the tab seat banned so
  the card cannot start rendering twice, the new package in the
  inject list and on the peer list, `plugins.row.config` among the declared client
  features) and that the published package carries display metadata with both fields
  filled, and a new client test drives the real `apply()` against a bare context:
  the keyed registration, the key built from the row `cordis.patch.yml` declares
  rather than from the constant that names the namespace, the form arriving under a
  name the slot cannot overwrite, the summary view staying text, and the row's
  description being the sentence the entry answers with.


### 🩹 Fixes

- Every plugin declares the `0.1.7-rc.2` host — the metadata wave of the cutover. ([#511](https://github.com/xarleyn/dsh-plugins/issues/511), [#509](https://github.com/xarleyn/dsh-plugins/issues/509))

  `compatibility.json` carries `>=0.1.7-rc.2 <0.2.0` and `0.1.7-rc.2` as its tested
  release, and the Requirements/Compatibility lines of the README and SPEC that
  restate that pair moved with it, so a package page and its manifest agree. The
  checks that hard-code the pair moved in the same change: two `deepEqual`
  assertions in the package verifiers, one bundle test, the plugin generator's
  scaffold defaults with its test, and the fixtures of the repository gates that
  read them.

  Dated records keep the version they were written against. Phase 0 and spike
  findings documents, `SPEC` baseline tags and permalinks into the harness tree,
  and a released QA changelog entry still name `0.1.5-rc.2`, because each reports
  what was observed on that host rather than what the package supports now.

- The plugin's backend suite stops losing to Vitest's default timeout on a loaded ([#290](https://github.com/xarleyn/dsh-plugins/issues/290))
  Windows run.

  Rendering goes through a configured executable, so each render costs a real
  child process and its cold start. Vitest gives a test five seconds and this
  package re-exported the shared preset with no override; a full
  `nx run-many -t test` runs eight projects at once, and the test that renders
  twice through a failing backend was observed hitting that cap at 5036ms while
  its neighbours cost up to four seconds. The cap, not the renderer, is what
  failed it. The package now budgets 30 seconds per test, the allowance the
  browser plugin already gives its I/O-bound suites.

  No runtime behavior changed: the fix is test configuration.

- The documents settings card is now addressable by a stable hook. ([#471](https://github.com/xarleyn/dsh-plugins/issues/471), [#422](https://github.com/xarleyn/dsh-plugins/issues/422))

  Every section of the card the operator edits — the pipeline, extraction, the
  parsers, artifacts and the template/limit budgets — carries a `data-testid`, and
  so does each control inside it and each section's reset button. The ids are ASCII
  kebab-case under the `docs-` zone (`docs-pipeline`, `docs-extraction-ocr`,
  `docs-artifacts-retain-source`, …), so a browser test reaches a knob without
  reading the Russian caption or the BEM class that used to identify it, and no two
  ids in the package collide.

  Only an attribute was added: the markup, the shell contract and the rendered text
  are unchanged. The comparison section is left untouched (its configuration is led
  by #422), and the tools inventory keeps being asserted by the text it shows — the
  tool names are the thing under test there, not a label to hang a hook on.

  The card test that clicked the pipeline switch through its Russian caption now
  reaches it through `docs-pipeline-enabled`: what that test asserts is the revision
  each write is fenced with, not the wording of the label. The comparison assertions
  stay as they were, since #422 owns that section.

- The document pipeline runs live on a 0.1.7-rc.2 host, and its card moves to the surface that host still serves. ([#519](https://github.com/xarleyn/dsh-plugins/issues/519))

  The pipeline configured itself through an installed settings section, which the
  `0.1.7` settings rewrite deleted: a field is now editable without a remount
  exactly when its schema node is marked volatile, and the namespace an operator
  edits is the profile entry id rather than a section a plugin installs. Every
  section of this plugin's `Config` is therefore volatile now, which is what keeps
  all fifteen of them in the form the Host serves; the loader hands each as a
  stable reference, so the entry reads one plain snapshot per operation instead of
  copying the configuration at startup, and rebuilds the subsystem when a committed
  write moves the resolved values. An operator turning the pipeline off stops the
  five tools at once, as the card's own hint promises.

  The card was registered into `settings.plugin.item`, and that slot no longer
  exists. It is a tab of the Plugins settings page now — the surface the README
  already described — where it keeps the shared card shell and edits the same
  namespace through the Host's configuration form, writing with the revision it
  just read so a stale view cannot overwrite a newer one. Clearing a field still
  re-inherits the composition default rather than freezing today's value, and a
  browser the Host serves read-only still gets disabled controls plus the notice
  that says why.

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-log to 0.4.1
- Updated @yadsh/dsh-plugin-kit to 0.5.0

### ❤️ Thank You

- qoder-bot

## 0.5.1 (2026-09-22)

### 🩹 Fixes

- Five client bundles stop letting a literal decide a surface, a status or an ([54c2bcc](https://github.com/xarleyn/dsh-plugins/commit/54c2bcc))
  elevation (#254).

  The audited rule is the one the guidelines state: UI is built from
  `--dsw-alias-*` tokens, and a literal may only carry a narrow semantic accent.
  Outside `dsh-qa-surface` (excluded by the card), the sweep found two statuses
  and two elevations that broke it:

  - `dsh-domain-experts` defined its own `--dx-ok/--dx-warn/--dx-danger` with hex
    literals, so enforced, advisory and error text kept a fixed green, amber and
    red in every theme. They now resolve to the host's
    `--dsw-alias-state-{success,warn,error}-primary`, which the rest of the
    repository already uses; the local names stay, so no rule changed shape.
  - `dsh-qa-browser`'s canvas and its tab menu carried literal `box-shadow`
    values. They now ask for `--dsw-shadow-lv2`/`--dsw-shadow-lv3` - the tokens
    `dsh-qa-surface` and `dsh-draft-sessions` already use - and keep the previous
    value as the fallback, so an older host renders exactly as before.
  - `dsh-draft-sessions` wrote the same idea as `--dsw-shadow-l2`, a name no host
    defines; the literal fallback hid it, which is why it survived. Corrected to
    `--dsw-shadow-lv2`.
  - `dsh-documents` asked for `--dsw-label-tertiary` first and only fell back to
    the token that exists; the dead first name is gone.
  - `dsh-doc-impact`'s transparent button border was spelled `#0000`; the keyword
    `transparent` says the same thing without a color literal.

  What stayed is what the rule allows: the remaining literals in these bundles are
  all fallbacks inside `var(<token>, <literal>)`, never the value a themed host
  would resolve. Typography literals were deliberately not touched - the canonical
  card shell in AGENTS.md hardcodes its own 15/13/11px sizes, so font sizes are
  the repository's convention rather than a token-governed surface.

- Two more package gates become manifests for the shared runner instead of copies ([c3ea6d9](https://github.com/xarleyn/dsh-plugins/commit/c3ea6d9))
  of it (#231).

  `packages/plugin-scripts` has carried `runVerifyPackage` since the generator was
  folded in, and 20 of the 26 `plugins/*/scripts/verify-package.mjs` already pass
  their identity and expectations to it. The two largest scripts that still
  hand-rolled the same manifest, patch, file, export and bundle-registration
  checks - `dsh-qa-browser` and `dsh-documents` - now declare that contract as
  options and keep only what their own package can promise in the `extra` hook:
  the tool inventory and the defaults the browser runtime reads, and for the
  document pipeline the installed subsystem, the in-process `documents` face, the
  comparison tools, the skills that ship with it and the source scan that keeps
  `comparison/` away from a process or a socket.

  The runner gained the check those scripts kept re-writing: `exportsBuilt` makes
  every export subpath point at a file that exists, so a declaration the build
  never wrote fails here rather than only in a packing run. It also covers the
  export `types`/`default` conditions, which is what the hand-rolled loops in
  `dsh-documents`, `dsh-qa-integrations` and `dsh-qa-surface` did one by one.

  Because a manifest now satisfies the card contract through
  `clientBundle.cardContract` rather than by importing the module by path,
  `verify-package-hygiene`'s client-contract gate learns that form too - it
  accepts a script that reaches the runner with the option, and still refuses one
  that only mentions the word.

### ❤️ Thank You

- xarleyn @xarleyn

## 0.5.0 (2026-09-22)

### 🚀 Features

- An attached document becomes readable input for the document pipeline (#174). ([e86ee49](https://github.com/xarleyn/dsh-plugins/commit/e86ee49))

  The QA read fence has exactly one deliberate exemption: a single-file read of
  the mounted attachment store, which sits outside every workspace by design and
  whose stored path the prompt hands the model. The document pipeline keeps its
  own read scope — session workspace, artifact root, and the roots configuration
  names — and knew nothing about that store, so `document_inspect`,
  `document_to_markdown` and `document_convert` refused the very file the model
  had just been allowed to read, and the files panel's Word preview hit the same
  wall. Naming the store in `documents.storage.allowedInputRoots` would have
  closed the gap by configuration alone, at the price of two settings that must
  stay in sync and a fence nobody owns.

  The scope now carries the roots a *caller* grants for one call:
  `DocumentScope.extraInputRoots` is canonicalized like every other root and
  appended to `allowedInputRoots`, so it adds readable roots without touching the
  artifact root writes go through. The published `documents` face gains
  `registerInputRoots(sessionId, roots)` for the plugin that owns a session's read
  fence, and qa-surface uses it: the admission that installs the per-user
  workspace fence grants the attachment root for the session it just attested, a
  delegated child inherits the grant the way it inherits the fence, and
  `agent/disposed` plus `dispose()` revoke it. The files panel passes the same
  root inline on the conversion it starts, because its own read policy is what
  accepted the file.

  A grant stays as narrow as the exemption it mirrors: resolution still reads
  exactly one named file, so a shared store can never be walked, and symlinks that
  leave a granted root, directories, and paths outside every root are refused
  exactly as before.

- Repeat conversions reuse the recorded result instead of running the backend again. ([56d2532](https://github.com/xarleyn/dsh-plugins/commit/56d2532))

  The pipeline kept no memory of what it had already converted: every
  `document_convert` and `document_to_markdown` call allocated a fresh artifact and
  ran Docling or LibreOffice from scratch, even when the same file had just been
  processed with the same options. Extraction is the slowest step in the pipeline,
  so the repeat was pure waiting.

  Conversions now record what they produced under `<artifact root>/.cache/`, keyed
  by the input's SHA-256, the options that shape the request, a fingerprint of the
  pipeline settings, and the identity and version of the backend that would run.
  A hit copies the recorded file into a fresh bundle — verified against the hash
  the entry stored — and writes an ordinary manifest that names the bundle the
  bytes came from in a new `cache` record, so a caller cannot tell a hit from a run
  except by the provenance line. A missing artifact, a tampered file or an
  unreadable entry is a miss, and the backend runs again.

  The new `documents.cache` settings section turns the cache off, bounds it by
  entries, bytes and age, and defaults to on with a one-gigabyte budget.

### ❤️ Thank You

- Codebuff
- xarleyn @xarleyn

## 0.4.0 (2026-09-21)

### 🚀 Features

- Sibling host plugins can convert and extract through this plugin's pipeline. ([c316658](https://github.com/xarleyn/dsh-plugins/commit/c316658))

  The tools were the only surface: a plugin that needed a document rendered had
  to stand up a second runtime with its own provider registry, semaphores and
  limits, or shell out to the same binaries behind the pipeline's back. `apply()`
  now publishes the installed subsystem as the `documents` service
  (`toMarkdown`, `convert`, `inspect`), and each callback reads the live runtime
  at call time, so a configuration reload that rebuilds the subsystem cannot
  leave a caller holding a disposed one. Nothing new is reachable from a browser —
  the service lives in the host process, and the package still ships no Typert
  face — and a deployment that disabled the pipeline publishes nothing at all, so
  the absence stays a refusal rather than a silent second converter.

### ❤️ Thank You

- xarleyn @xarleyn

## 0.3.0 (2026-09-18)

### 🚀 Features

- Compare two revisions of a document without leaving the plugin. ([38d5f8e](https://github.com/xarleyn/dsh-plugins/commit/38d5f8e))

  `document_compare` reads both sides itself — DOCX through its own OOXML reader,
  Markdown and plain text natively, PDF through the deployment's extraction
  backend — and answers with a comparison artifact, a change summary, the
  extraction quality and a short preview. `document_diff_read` pages through the
  change set with filters by section, kind and signal, so a hundred-page contract
  never arrives as one tool result.

  The diff, not the model, decides what changed: structural alignment (patience
  anchors, then similarity pairing) followed by a token diff over the exact text,
  with moves, table cells and tracked revisions handled as themselves. Every
  change carries a stable id, a location, the text before and after, and the
  deterministic signals the text supports — numbers, amounts, percentages, dates,
  durations, negations, party references, and obligation/permission/prohibition
  vocabulary. Risk is not reported: interpreting the change set is the model's
  half of the split, and the shipped `contract-review` skill states the rule that
  a difference without a `changeId` does not exist.

  A comparison is an artifact like any other (`cmp_<ULID>`, same root, same
  retention) holding the inputs, the canonical IR of each side, `changes.jsonl`,
  a model-free `report.md` and a manifest that makes the run reproducible.
  Comparison runs in-process: no shell, no sockets, no converter between two
  revisions, and its budgets (input bytes, nodes, uncompressed container bytes,
  changes, wall-clock time) are configuration. `documents.comparison.enabled:
  false` leaves both tools unregistered and the skill unmounted.

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-kit to 0.3.0

### ❤️ Thank You

- xarleyn @xarleyn

## 0.2.0 (2026-09-17)

### 🚀 Features

- Name the document retention effect after the plugin that owns it. ([7d008a1](https://github.com/xarleyn/dsh-plugins/commit/7d008a1))

  The document pipeline began life inside QA Surface, and one leftover from that
  move survived in the logs: the retention sweep's Cordis effect was registered
  as `dsh-qa-surface.documents-retention`, so a Host operator reading the log
  saw the document retention teardown attributed to a plugin that no longer owns
  it. The effect id is now `dsh-documents.documents-retention`, matching the
  plugin's other effect ids and its settings namespace. Nothing changes at
  runtime — the id is a log/teardown label, and the sweep itself is untouched.


### 🩹 Fixes

- Refresh document-pipeline examples to follow the repository's public ([dc105c7](https://github.com/xarleyn/dsh-plugins/commit/dc105c7))
  documentation conventions. No runtime behavior changes.

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-log to 0.4.0
- Updated @yadsh/dsh-plugin-kit to 0.2.0

### ❤️ Thank You

- xarleyn @xarleyn

## 0.1.0 (2026-09-16)

### 🚀 Features

- Initial release: the document pipeline as its own plugin. ([e10d8fe](https://github.com/xarleyn/dsh-plugins/commit/e10d8fe))

  `document_create`, `document_to_markdown`, `document_from_url`,
  `document_convert` and `document_inspect` move out of `dsh-qa-surface` into a
  service plugin that owns the `documents` settings namespace, the backends, the
  artifact store, the template registry and the retention sweep. The pipeline was
  never QA-specific — it resolves the calling session's working directory and
  registers plain agent tools — so it is now installable and configurable on its
  own, with an operator card of its own and no Remote service.

  Tool names and the artifact layout (`<session workspace>/.qa/artifacts/documents/<id>`)
  are deliberately unchanged, so an existing allow-list and existing artifacts keep
  working. Configuration does move: the section leaves the `qa-surface` namespace
  for this plugin's `documents` namespace, edited in its own card, and the
  `QA_DOCUMENTS_*`, `QA_DOCLING_*`, `QA_PANDOC_*`, `QA_LIBREOFFICE_*` and
  `QA_MARKITDOWN_*` environment variables become `DSH_DOCUMENTS_*`. A leftover
  `documents:` section under `qa-surface` is ignored, and that plugin logs
  `documents.moved` on each configuration change so the leftover cannot silently
  take the Docling endpoint with it.

  `document_from_url` keeps its behaviour from the previous release, including the
  rule that it opens no socket of its own: retrieval goes through the harness web
  seam, so the deployment's fetch rules, credentials, address policy and byte caps
  decide what may be read. The bundle's manifest names the operation and the
  source file; `documents.limits.maxMarkdownChars` bounds what is stored and
  `documents.extraction.maxInlineChars` what is returned inline.

### ❤️ Thank You

- xarleyn @xarleyn
