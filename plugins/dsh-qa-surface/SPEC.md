# SPEC / Implementation Plan: `dsh-qa-surface`

**Status:** Draft / implementation-ready  
**Date:** 2026-09-05  
**Last updated:** 2026-09-08 — added locked-down / read-only QA execution policy  
**Target:** DeepSeek Harness Web  
**Artifact type:** external DSH UI plugin with a dedicated `/qa` browser surface

---

## 1. Goal

Create a DeepSeek Harness plugin named **`dsh-qa-surface`** that exposes a minimal, embeddable QA/chat interface at:

```text
/qa
```

The page must look like a standalone assistant rather than the standard DSH developer UI:

- one conversation;
- user and assistant messages;
- text input;
- Send / Stop;
- optional reset/new chat;
- optional welcome text and suggested questions;
- no workspace tree;
- no settings;
- no model picker by default;
- no tool-call tree;
- no reasoning/trajectory UI;
- no developer-oriented DSH controls.

At the same time, the assistant must continue to run through the **real DSH runtime** and retain DSH capabilities such as:

- Sessions;
- Agent / Agent Loop;
- model providers and routing;
- system prompt and agent preset;
- tools;
- skills;
- MCP;
- memory/knowledge plugins;
- subagents;
- persistence;
- telemetry;
- permission policy;
- other Host-side plugins composed into the selected agent/session.

The plugin must **not** create a second agent runtime or proxy prompts to an LLM directly.

---

## 2. Primary design decision

### 2.1 MVP implementation

Implement `/qa` as a **full-screen browser UI plugin occupying the additive `shell.overlay` slot** when `window.location.pathname` matches the configured QA route.

The normal DSH Web application continues to boot underneath it.

```text
GET /qa
   │
   ▼
DSH frontend-static SPA fallback
   │
   ▼
standard DSH index.html + window.__DSH_BOOT__
   │
   ▼
normal browser plugin graph
   │
   ├── ui-layout
   ├── ui-conversation
   ├── client-runtime
   ├── connection
   └── dsh-qa-surface
          │
          └── shell.overlay → fullscreen QA surface
```

This is intentionally preferred over replacing DSH's entire `root`, `sidebar`, or `conversation` slots.

### Why

Current DSH layout exposes the frame-level seats:

- `sidebar` — `single`, root scope;
- `conversation` — `single`, session-maybe scope;
- `details` — `single`, session scope;
- `shell.overlay` — additive `list`, root scope.

There is currently no first-class generic "global page" route/slot for third-party plugins. Replacing `sidebar`, `conversation`, or the entire root would make the plugin compete with first-party occupants and is more likely to break on DSH updates.

`conversation.session` is useful for replacing the body of a selected session, but by itself it does not provide a top-level page and does not remove the surrounding frame.

Therefore MVP should use the additive full-frame overlay and keep all host/runtime services native.

### 2.2 Future implementation

Once the plugin stabilizes, optionally add a second delivery mode:

```text
qa profile / bundle
  ├── dsh-base
  ├── web transport
  ├── client runtime
  └── qa-only browser roster
```

That profile can remove unused first-party UI plugins entirely. It is **not required for MVP**.

---

## 3. Verified DSH architecture assumptions

The implementation plan below relies on the following current DSH behavior as of 2026-09-05.

### 3.1 DSH client UI is plugin-based

A browser UI plugin is a dual-face package:

```text
src/index.ts          Host / Node half
src/client/index.ts   Browser half
```

The package declares a `dsh.client` manifest and exports `./client`.

The Host-side client module registry discovers enabled Loader entries with `dsh.client`, serves their bundles under `/plugins/...`, and injects the client module graph into `window.__DSH_BOOT__`.

### 3.2 `/qa` does not need a separate static server

The shipped `dsh-host-frontend-static` owns the webserver fallback seat.

For GET/HEAD requests, a missing static path falls back to `index.html` with HTTP 200. Therefore:

```text
GET /qa
```

can already boot the same DSH SPA shell without adding a new Vite server or replacing the fallback handler.

### 3.3 Session Controller remains authoritative

Session lifecycle, prompt execution, history and live events remain Host-owned. The client runtime mirrors them and exposes session objects/snapshots.

The QA surface must use this existing object/API layer instead of inventing a second transcript state machine.

### 3.4 Do not import private first-party React components

Cross-plugin cooperation should happen through:

- Cordis services;
- typed slots;
- public client/runtime contracts;
- public Session/Conversation faces.

Do **not** deep-import internal DSH components such as private `MessageItem`, private composer internals, or AppFrame implementation files.

### 3.5 DSH is still developer-preview software

Compatibility-breaking changes are expected upstream.

All DSH-specific calls must therefore be isolated behind small adapter/controller modules inside this plugin.

---

## 4. User-facing behavior

### 4.1 `/`

Normal DSH Web remains untouched.

```text
https://dsh.example.com/
```

shows the standard DSH developer UI.

### 4.2 `/qa`

```text
https://dsh.example.com/qa
```

shows only the QA assistant surface.

Example:

```text
┌───────────────────────────────────────────────┐
│ Acme Assistant                               │
│ Ask a question about the internal platform.  │
├───────────────────────────────────────────────┤
│                                               │
│  Assistant                                    │
│  Hi. How can I help?                          │
│                                               │
│                         User                  │
│                         How do I reset...?    │
│                                               │
│  Assistant                                    │
│  To reset...                                  │
│                                               │
├───────────────────────────────────────────────┤
│ Ask a question...                      Send   │
└───────────────────────────────────────────────┘
```

No first-party DSH navigation or admin controls should be visible through the QA surface.

A question asked while the agent is answering is not refused: it is admitted as
the next turn, and the queue strip above the composer lists what waits. Each row
carries the three operations the Host's queue offers — rewrite it, send it into
the running turn, drop it — addressed by the occurrence id the Host's queue
frame carried, so the strip never claims a row the server does not have. The
queue is Host state read through the session snapshot: the stand keeps no queue
of its own, and a message waiting in the queue is absent from the transcript
until the agent claims it. The one thing the stand keeps about the queue is the
list of sends the Host has already named — in its Inbox or as a durable
transcript row — held for the bound chat and dropped by the unbinding that
leaving a chat, a subagent view, a policy re-bind or entering a draft runs. That
record hides nothing the session library would still draw: the removal is latched
the moment the Inbox lists the echo, so what differs is the frame the library
waits on, not the row that ends up on screen. What it keeps from the visitor is
the ghost this plugin measured — a claimed question staying above the composer as
an unsent one.

---

## 5. Scope

### MVP must include

- `/qa` route recognition;
- full-screen QA overlay;
- responsive layout;
- automatic creation/restoration of one DSH Session;
- text prompts;
- streamed assistant text;
- persisted transcript through DSH Session persistence;
- loading/running state;
- Stop/Cancel;
- New Chat / Reset;
- Markdown rendering;
- basic errors and reconnect states;
- configurable title/welcome/placeholder;
- configurable fixed workspace/session target policy;
- configurable agent preset;
- configurable model override if explicitly set;
- **locked-down QA mode enabled by default**;
- fixed agent preset with no QA-user agent switching;
- `read-only` by default, with an opt-in fenced per-account
  `workspace-write` mode;
- forced `approval=never` / no permission escalation;
- optional operator-answered approvals for tool calls a composed gate parks;
- optional operator-answered `ask_user_question` requests;
- allow-list based tool exposure for QA sessions;
- no model/workspace/permission/mode/settings switching from the QA surface;
- safe handling of unsupported interactive states;
- no leakage of tool calls/reasoning into the QA transcript by default;
- image attachments inline and text-file attachments staged by receipt, with
  the paste-to-file threshold;
- same-origin use of the normal DSH connection/API stack;
- desktop and mobile layout;
- package build/install instructions;
- tests.

### Post-MVP candidates

- suggested-question chips;
- source/citation cards;
- compact tool-status indicators;
- conversation rating/feedback;
- custom branding/logo;
- iframe embedding helper;
- embeddable JS launcher/widget;
- richer per-user session hierarchy;
- anonymous guest sessions behind a dedicated auth gateway;
- dedicated `qa` DSH profile/bundle;
- multiple assistant presets selected by URL;
- public conversation links.

---

## 6. Non-goals

The MVP must **not**:

- fork DeepSeek Harness;
- modify DSH built frontend files after every update;
- start a second Vite/React server for production;
- implement its own LLM provider calls;
- duplicate DSH Agent Loop;
- duplicate DSH Session persistence;
- bypass DSH browser trust/auth mechanisms;
- enable unrestricted CORS;
- automatically approve permission requests;
- automatically answer agent questions;
- expose admin/settings APIs to unauthenticated users;
- rely on hidden/disabled UI controls as the only security boundary;
- allow the QA user to switch agent preset, workspace, model, sandbox mode, approval policy, or permission preset;
- expose a general-purpose shell/terminal/code-execution tool in the default locked-down preset;
- expose mutable external-service tools by default;
- expose raw reasoning by default;
- expose raw tool arguments/results by default;
- depend on private DSH component implementation details;
- take over first-party `sidebar`, `conversation`, `details`, or `root` seats globally.

---

## 7. Package name

Preferred npm/package name:

```text
dsh-qa-surface
```

If using an npm scope:

```text
@<scope>/dsh-qa-surface
```

Repository topic:

```text
dsh-plugin
```

---

## 8. Proposed repository structure

```text
dsh-qa-surface/
├── package.json
├── README.md
├── LICENSE
├── CHANGELOG.md
├── tsconfig.json
├── tsconfig.host.json
├── tsconfig.client.json
├── tsdown.config.ts
├── cordis.patch.yml              # example install/composition patch
├── docs/
│   ├── ARCHITECTURE.md
│   ├── CONFIGURATION.md
│   ├── EMBEDDING.md
│   └── COMPATIBILITY.md
├── src/
│   ├── index.ts                   # Host half
│   ├── config.ts
│   ├── settings.ts
│   ├── invariant.ts
│   └── client/
│       ├── index.ts               # browser apply()/inject
│       ├── QaSurface.tsx
│       ├── QaSessionController.ts
│       ├── QaRouteController.ts
│       ├── QaConfigController.ts
│       ├── QaTranscriptAdapter.ts
│       ├── components/
│       │   ├── QaHeader.tsx
│       │   ├── QaTranscript.tsx
│       │   ├── QaMessage.tsx
│       │   ├── QaComposer.tsx
│       │   ├── QaStatus.tsx
│       │   ├── QaError.tsx
│       │   └── SuggestedQuestions.tsx
│       ├── stores/
│       │   ├── qa-route-store.ts
│       │   ├── qa-session-store.ts
│       │   └── qa-config-store.ts
│       ├── styles/
│       │   └── qa-surface.module.css
│       └── types.ts
└── test/
    ├── config.test.ts
    ├── route.test.ts
    ├── session-controller.test.ts
    ├── transcript-adapter.test.ts
    ├── client-smoke.test.tsx
    └── e2e/
        ├── qa-route.spec.ts
        ├── qa-stream.spec.ts
        ├── qa-reload.spec.ts
        └── qa-error.spec.ts
```

The exact external-build tsdown setup may need to mirror DSH's lazy-CJS client bundle format because DSH does not currently publish a general external client build preset.

---

## 9. `package.json` requirements

The package must expose both halves.

Conceptual shape:

```json
{
  "name": "dsh-qa-surface",
  "type": "module",
  "exports": {
    ".": {
      "types": "./lib/types/index.d.ts",
      "default": "./lib/index.js"
    },
    "./client": {
      "types": "./lib/types/client/index.d.ts",
      "default": "./lib/client.js"
    },
    "./package.json": "./package.json"
  },
  "dsh": {
    "client": {
      "platform": "web",
      "inject": [
        "@deepseek-ai/dsh-client-runtime",
        "@deepseek-ai/dsh-client-ui-layout",
        "@deepseek-ai/dsh-client-ui-theme"
      ]
    }
  }
}
```

The exact dependency edge list must be verified against the installed DSH version during implementation.

Do not add dependencies merely to obtain private UI components.

---

## 10. Host half

The Host half should be intentionally small.

Responsibilities:

1. declare and validate plugin config;
2. register a DSH settings namespace for user-configurable values;
3. expose only the sanitized config required by the browser through supported DSH settings/client mechanisms;
4. optionally register plugin diagnostics/invariant information;
5. do not create sessions at startup;
6. do not create another HTTP server;
7. do not register a second SPA fallback;
8. do not change `/api` transport security.

### 10.1 Config source

Use standard DSH/Cordis composition config as defaults and integrate with the DSH settings subsystem where practical.

Preferred namespace:

```text
qa-surface
```

The browser boot graph itself contains package ids/URLs/dependency edges, not arbitrary plugin config. Therefore do **not** assume Host Cordis config magically arrives as arguments to the browser half.

Preferred config transport:

- Host registers a normal settings namespace;
- Browser reads it through the supported DSH settings/client service;
- settings writes remain subject to normal DSH permissions/trust.

Avoid creating an unauthenticated `/qa-config.json` endpoint.

### 10.2 LAN config channel

DSH pins settings RPCs to loopback (`settings.*` sits in the gateway's
privileged method set), so a browser served from a non-loopback bind always
sees the namespace as `unavailable`. The Host half therefore exposes one
additional read-only Remote, `qaSurface/describe`, returning the effective
resolved configuration — the same projection `secureSession` attests against.
It is the network-neutral answer to responsibility 3: still plugin-scoped,
still no arbitrary Host config, no secrets, no file paths beyond the
configured ids, and no admission authority (enforcement stays in
`secureSession`).

Client contract: when the settings namespace is `unavailable` — and only
then — the browser calls `describe` once per controller lifetime, waits in
`loading`, and adopts the returned configuration as `ready`; a rejected or
invalid answer falls back to the client defaults under `unavailable`. A
readable namespace always wins and keeps delivering live updates.

The shipped `deploy/qa-lan.patch.yml` overlay binds the webserver to the
local interface selected with `--host` and defaults to loopback. The DSH
gateway accepts the listener's IP authority. See “Serving the QA rig over the
LAN” in the README for the launch and browser authentication flow.

---

## 11. Configuration model

Proposed initial schema:

```yaml
enabled: true

route:
  path: /qa
  matchChildren: true

branding:
  title: Помощник
  subtitle: ""
  welcomeMessage: "Чем могу помочь?"
  placeholder: "Задайте вопрос…"
  logoUrl: null

session:
  policy: browser-persistent
  storageKey: dsh-qa-surface.session
  workspaceId: null
  fixedSessionId: null
  agentPreset: null
  provider: null
  model: null
  reasoningEffort: null

ui:
  showHeader: true
  showReset: false
  showStop: true
  showTimestamps: false
  showToolActivity: false
  showReasoning: false
  renderMarkdown: true
  minContentWidth: 650

suggestedQuestions:
  - "Что ты умеешь?"
  - "С чего начать?"
  - "Помоги разобраться с ошибкой"

# Optional. Defaults to the built-in phrase list (src/thinking-phrases.ts);
# blank and duplicate entries are dropped, and an empty list restores the
# built-in phrases because the running indicator always needs a label.
thinkingPhrases:
  - "Шлифую мысли…"
  - "Сверяю с ГОСТом…"

# Optional. What a QA visitor may attach. Images ride the prompt inline; a
# text file is staged on the Host first and cited by receipt, so the model
# receives the stored copy's path and `read` must stay in
# lockdown.toolPolicy.allow.
attachments:
  textFiles: true
  pastedTextLines: 200
  maxFileBytes: 10485760
  maxPending: 8
  extensions: [md, txt, log, json, yaml, csv, sql]

interaction:
  # blocked: refuse a composed gate's `ask` with the QA reason.
  # interactive: park it in the QA view for the operator to answer.
  approvals: blocked
  # unsupported: refuse ask_user_question with a reason the model can act on.
  # interactive: park the request in the QA view as an answerable form.
  questions: unsupported

lockdown:
  enabled: true
  enforceFixedAgentPreset: true
  enforceFixedWorkspace: true
  enforceFixedModel: true
  sandboxMode: read-only
  approvalPolicy: never
  permissionPreset: qa-read-only
  allowPermissionChanges: false
  allowSlashCommands: false
  allowSettingsMutation: false
  allowSessionReset: false
  allowSessionRename: false
  allowSessionDelete: false
  allowArbitrarySessionOpen: false
  toolPolicy:
    mode: allow-list
    allow: []

embedding:
  frameAncestors: null
```

### 11.1 `route.path`

Default:

```text
/qa
```

Normalize:

- must start with `/`;
- remove trailing slash except root;
- reject `/api` and `/plugins` prefixes;
- reject empty strings.

### 11.2 Session policies

Support three policy names in schema, but MVP only needs to fully implement the first two.

#### `browser-persistent` — default

- first visit creates a DSH Session;
- store its id in browser storage;
- reload/revisit restores it if the Host still knows the Session;
- invalid/missing session id creates a replacement;
- Reset creates a new Session and replaces the stored id.

#### `new-on-load`

- every fresh page load creates a new Session;
- SPA navigation within the same page may keep it until leaving `/qa`;
- suitable for kiosk/demo use.

#### `fixed`

- use `fixedSessionId`;
- intended only for controlled internal deployments;
- must never silently create that id if access policy refuses it;
- not recommended for multiple independent users.

### 11.3 Workspace binding

For a deterministic QA assistant, a configured workspace is preferred.

MVP config:

```yaml
session:
  workspaceId: <configured DSH workspace id>
```

If `workspaceId` is absent, implementation may fall back to DSH's normal recent/current workspace logic only when that behavior is explicitly documented in the README.

Do not silently bind to an arbitrary workspace if multiple are present.

### 11.4 Agent preset

If configured:

```yaml
session:
  agentPreset: qa-assistant
```

new QA sessions must use that preset.

This is the preferred place to encode:

- QA system prompt;
- skills;
- tools;
- knowledge integrations;
- permission policy;
- model policy.

Do not stuff all assistant behavior into the UI plugin.

### 11.5 Model selection

Default:

```yaml
provider: null
model: null
```

means use DSH deployment/session defaults.

If both are configured, apply the model selection to the QA session through the public session model-selection path.

In locked-down mode, never render a model picker and do not expose a controller action for model switching. If provider/model are left `null`, operator deployment defaults may still determine the model for newly created sessions; that is an operator-side policy change, not a QA-user choice.

### 11.6 Locked-down execution policy

`/qa` must default to a **capability-reduced execution profile**, not merely a visually simplified UI.

The desired invariant is:

```text
QA user can:
  - submit text questions;
  - receive assistant answers;
  - stop the current turn;
  - optionally start a fresh QA session;
  - invoke the skills and commands the deployment admits, when
    `lockdown.allowSlashCommands` is on (§17.1) — with nothing added to any
    other line of this list by doing so.

QA user cannot:
  - change the agent preset;
  - change workspace/cwd;
  - change model/provider/reasoning mode;
  - change permissions/sandbox/approval policy;
  - invoke a DSH slash command the deployment did not admit by name;
  - mutate settings;
  - open arbitrary existing sessions;
  - rename/delete sessions;
  - gain a shell/terminal merely because it exists globally;
  - trigger write-capable Jira/GitHub/Confluence/Slack/email/etc. actions;
  - escalate from the configured sandbox mode to a wider mode.
```

This must be enforced in layers. Hiding selectors is only the presentation layer.

#### Layer 1 — fixed session composition

For every newly created QA session:

- use exactly the configured `session.agentPreset`;
- use exactly the configured `session.workspaceId`; in per-user mode resolve
  its path and use only `.qa-users/<account UUID>` below it as cwd;
- if model/provider are configured, use exactly those values;
- refuse to silently fall back to another agent/workspace when the configured value is missing;
- persist the selected QA session id, but do not persist user-selectable composition overrides.

DSH currently treats the agent preset as a per-session composition fact. Existing upstream behavior already prevents changing the preset after a session has produced history; blank sessions may still have a preset choice before the first turn. Therefore the QA controller must create/bind the session with the configured preset and never expose the blank-session preset selector.

Reference:

- https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-agent-preset/README.md
- https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/architecture/2026-08-03-per-session-agent-presets.md

#### Layer 2 — force `read-only` + `approval=never`

The locked-down QA policy must pin both independent DSH permission knobs:

```yaml
sandbox: read-only
approval: never
```

Prefer defining a named deployment preset:

```yaml
permissionPresets:
  presets:
    qa-read-only:
      sandbox: read-only
      approval: never
      name: QA Read Only
      description: No filesystem mutations and no permission escalation.
```

On a **shared operator + QA DSH instance**, do not make `qa-read-only` the process-wide `defaultPreset` merely for this plugin, because that would also change the default permissions of ordinary operator-created sessions. Instead, the QA bootstrap path must select/pin `qa-read-only` on the freshly created blank QA session **before the first prompt is accepted**, then verify the effective sandbox/approval facts.

On a **dedicated QA DSH instance**, setting `defaultPreset: qa-read-only` is recommended as an additional fail-safe.

The exact surrounding Cordis row/config syntax must be adapted to the target deployment.

The only wider supported policy is `workspace-write`, and only when
`accounts.perUserWorkspace` is enabled. That mode requires accounts, a
registered `workspaceId`, fixed-workspace enforcement, Host-owned session
creation, canonical read/write path checks, subagent root propagation, and
fixed storage quotas. Child account directories are not registered as DSH
Workspaces.

The grouping consequence is accepted, not worked around. DSH grants Workspace
membership only to a session whose stored cwd IS the Workspace path
(`Workspace.attachSession` compares the two after `realpath`, and the browser
derives its groups from `workspace.sessionIds` alone), so a per-account child
directory can never be a member: the chats appear under `Ungrouped` in the
host's workspace browser. Nothing can move them afterwards either - the
contract has no attach or membership RPC for an existing session,
`insertSessionBefore` reorders only sessions a Workspace already accounts, and
a session drag never crosses groups. Registering one Workspace per account
directory is the one mechanism that would group them, and this design rejects
it: every visitor's scratch root would enter the operator's global workspace
registry. `scripts/attach-workspace-sessions.mjs` repairs the sessions that are
legitimately adoptable - those whose cwd is the Workspace path itself, left
over from a `cwd` pin, or from a `workspaceId` pin whose caller spelled the
path differently - and refuses anything below the Workspace path, because the
Host re-applies the same comparison on every read.

Important: DSH's shipped permission preset table normally contains `workspace-write` and `danger-full-access`; `qa-read-only` is an explicit custom table entry for this deployment. The underlying knobs are the authoritative enforcement facts.

`approval=never` is required because it deterministically rejects operations that request approval instead of presenting the harness approval UI. The QA surface must never implement an auto-approve path.

`approval=never` also decides what happens to a tool call a composed plugin gate
answers with `ask` (a content classifier, a hook rule). Resolving that ask
through the approval service would return `rejected` without a person ever
seeing it, and the model would read it as a user refusal. The surface therefore
answers `ask` itself, in one of two modes:

- `interaction.approvals: blocked` (default) — the call is refused with the
  surface's own reason ("approval interactions are unavailable in QA"). Nothing
  is approved, and the pinned policy stays the fail-closed backstop for every
  ask that reaches the service directly.
- `interaction.approvals: interactive` — a call from the chat's own agent is
  parked and listed in the QA view; the operator's answer becomes the decision.
  An unanswered request does not own the turn indefinitely: it expires after
  `QA_APPROVAL_PARK_TIMEOUT_MS` and is refused, and the turn's own cancellation
  settles it sooner. A call from a delegated child is refused immediately in
  either mode — parking it would hold the parent turn for an answer a child
  cannot be given. No path approves without a person.

References:

- https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/permission-presets.md
- https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/approval.md
- https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sandbox/sandbox-policy/README.md

#### Layer 3 — tool allow-list, not a deny-list

`read-only` is **not equivalent to “no side effects.”** It governs file effects enforced by the DSH file sandbox; network and process visibility are outside that sandbox vocabulary. A shell command can still make network requests or trigger external side effects even when filesystem writes are denied.

Therefore the default QA preset must use an explicit **allow-list of reviewed tools**.
The writable per-user mode may add `write`/`edit`; process, LSP, and
unrestricted downloader tools remain denied. Reviewed shared roots may be
opened for filesystem reads. Repository selection for `dsh_git_*` belongs to
the separately configured read-only Git plugin; writes remain fenced to the
user's cwd.

Conceptual policy:

```yaml
lockdown:
  toolPolicy:
    mode: allow-list
    allow:
      - knowledge.search
      - knowledge.read
      - web.search
      - web.fetch
```

The actual names must come from the composed DSH deployment. Do not copy these illustrative names blindly.

Prefer allow-list semantics because newly installed global tools are then excluded automatically. DSH has a scoped `ToolRestriction.allow` mechanism for inherited global tools. Note that tools registered directly inside the agent's own scope are intentionally exempt from inherited restrictions, so **the QA agent preset itself must also be reviewed and must not register write-capable tools**.

References:

- https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/tools.md
- https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/tools/src/index.ts

Default deny category examples:

| Capability                             | Default QA policy                                   | Reason                                                                  |
| -------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------- |
| generic shell / bash / terminal        | deny                                                | can create non-filesystem side effects and broad host visibility        |
| generic code runtime                   | deny                                                | same reason unless a separately constrained pure-compute runtime exists |
| fs write/edit                          | deny by default; allow only in fenced per-user mode | direct mutation                                                         |
| git commit/push/checkout/reset         | deny                                                | repository mutation / remote side effects                               |
| Jira create/update/comment/transition  | deny                                                | external mutation                                                       |
| Confluence create/update/delete        | deny                                                | external mutation                                                       |
| Slack/email send                       | deny                                                | external mutation                                                       |
| browser/computer-use click/type/submit | deny                                                | arbitrary external side effects                                         |
| settings/plugin management             | deny                                                | can expand capabilities                                                 |
| permission/preset management           | deny                                                | can expand capabilities                                                 |
| agent-preset management                | deny                                                | can change composition                                                  |
| read-only KB/search/fetch tools        | allow only after review                             | intended QA capability                                                  |

For MCP, allow-list at the **tool level**, not merely at the server name. A server may expose both read and write actions.

#### Layer 4 — no mutation commands or alternate control paths

The QA composer must call the plain public prompt path directly and must not expose the general DSH command dispatcher.

Default:

```yaml
lockdown:
  allowSlashCommands: false
```

At minimum prevent QA-side use of control paths equivalent to:

```text
/permission ...
/permissionPresets ...
agent/preset selectors
model selectors
workspace selectors
settings mutation
plugin management
```

Do not rely only on filtering strings that start with `/` if the DSH prompt API already provides a command-free prompt submission method. Prefer bypassing command adjudication entirely.

#### Layer 5 — controller-side invariant checks

`QaSessionController` must verify its effective session state before enabling Send.

Conceptual check:

```ts
interface QaLockdownInvariant {
  agentPresetMatches: boolean;
  workspaceMatches: boolean;
  modelMatches: boolean;
  sandboxModeMatches: boolean;
  approvalIsNever: boolean;
  toolPolicyLoaded: boolean;
}
```

If a required invariant cannot be proven, fail closed:

```text
Assistant configuration is unavailable.
```

and disable the composer. Do not continue under a wider or unknown policy.

A mismatch should be operator-visible in logs with the expected and actual policy identifiers, but the QA page should not expose sensitive details.

#### Layer 6 — host-side guard where public DSH seams allow it

UI/controller checks protect normal use but are not enough against another client using the same authenticated DSH APIs. During implementation, use public Host-side DSH enforcement seams where available to bind QA-marked sessions to the locked policy.

Preferred mechanisms, in order:

1. compose the QA preset so forbidden tools are not mounted at all;
2. apply scoped tool restrictions to inherited tools;
3. pin sandbox and approval facts before the first QA prompt;
4. prefer a Host-side QA session bootstrap operation that creates/binds the session and pins the QA permission facts in one controlled flow, if DSH exposes a clean public seam;
5. otherwise create a blank session, immediately select `qa-read-only`, verify it, and keep Send disabled until verification succeeds;
6. add a monotonic `tools/pre-execute` / execution guard for QA sessions if a second server-side side-effect check is needed;
7. never implement capability expansion through the QA plugin.

Do not monkey-patch private RPC handlers merely to create a guard. If DSH has no public seam for a particular mutation path, document that limitation and move the boundary to deployment isolation rather than pretending the browser UI makes it secure.

#### Layer 7 — deployment isolation for strong guarantees

A `/qa` overlay on the same fully privileged DSH Host is **not a security boundary by itself**. If the same authenticated user can navigate to normal `/`, call privileged DSH APIs, or use another DSH client, hiding controls on `/qa` does not revoke those Host capabilities.

For an internal convenience UI, the layered session/tool policy above may be enough.

For untrusted or semi-trusted QA users, prefer one of:

```text
Best isolation:
  dedicated QA DSH instance/container
  + only QA preset/tools mounted
  + read-only corpus mounts
  + no developer credentials
  + restricted network egress

Good isolation:
  separate QA auth role/gateway
  + Host-side API authorization for mutable capabilities
  + locked QA preset/tool registry

Weakest:
  same privileged DSH Host/browser identity
  + UI controls merely hidden
```

DSH upstream explicitly warns that it is developer-preview software and sandbox/approval controls are risk reducers, not a complete isolation boundary.

Reference:

- https://github.com/deepseek-ai/deepseek-harness/blob/master/SAFETY.md

#### Read isolation caveat

Current `read-only` means “no filesystem mutation,” not “the agent can only read its workspace.” Upstream discussion notes that read isolation outside the workspace is not currently guaranteed. Therefore a high-assurance QA deployment should avoid exposing generic shell/fs inspection tools and should mount only the data the QA runtime is intended to read.

Reference:

- https://github.com/deepseek-ai/deepseek-harness/discussions/492

---

## 12. Browser-side plugin activation

### 12.1 Dependencies

The browser half should depend only on public DSH services required for:

- slots;
- client runtime/sessions;
- connection state;
- theme tokens;
- settings/config projection;
- optionally locale.

Conceptual Cordis inject list:

```ts
export const inject = [
  "slots",
  "sessions",
  "connection",
  "theme",
  // settings service used for qa-surface config
];
```

Exact service names must be resolved against the target DSH release.

### 12.2 Slot registration

Register one root-scoped entry into:

```text
shell.overlay
```

Conceptually:

```ts
ctx.slots.inject("shell.overlay", () =>
  ctx.slots.register(
    {
      name: "shell.overlay",
      key: "dsh-qa-surface",
    },
    QaSurfaceEntry,
  ),
);
```

The entry remains mounted but returns `null` whenever the route is not active.

Do not register into `root`, `sidebar`, or `conversation` as the default implementation.

### 12.3 Settings card

The same namespace the page reads is editable in place from the plugin's own row
on the Host's Plugins panel. Register the card into that row's keyed seat:

```text
plugins.row.config    (key = `<package name>#<row id>`, here `@yadsh/dsh-qa-surface#dsh-qa-surface`)
```

The row id is the profile entry `cordis.patch.yml` declares, which is also the
settings namespace the Host serves the volatile `Config` under: seat and
namespace are the same name, so a value saved before this card moved onto the
row still reads back. The seat hands its registrant a `form` of its own —
`{ state, mutate }`, unsubscribable and unable to write a single field — after
the injected face, so the card resolves the full `ConfigForm` through
`ctx.configForms` and passes it in its face under another name.

The row's page owns the chrome: it paints the card surface, the heading, the row
id and the expand control, so the bundle renders the configuration body and
nothing around it (the AGENTS.md card-shell contract — no `dsh-plugin-card*`
class, no `<li>` root, no chevron of ours, and a focus ring built from the
Host's `--dsw-focus-ring-*` tokens rather than a hard-coded outline). When the
namespace answers `unavailable` it says so in one sentence rather than mounting
nothing: the page has already drawn the row's heading and its configure
control, so an empty column would carry no reason. Where the page seats the
same entry as the row's one-liner (`view: 'summary'`), it answers with that
sentence rather than with a card — and with the manifest's `description`
verbatim: the page fills the row's paragraph from that field and asks this seat
only for a row that declares none, so two different sentences would make one row
read two ways (pinned by the seat's test and by the package gate).

Responsibilities:

- write the user layer of the namespace through path-addressed mutations, so
  every field stays revertible;
- report the configuration the running Host resolved, read through
  `qaSurface/describe` while the card is visible, and say so when the Host has
  not answered;
- respect the Host's own cross-checks: fields the resolver refuses in
  isolation are written together in one mutation (a provider with its model;
  `accounts.perUserWorkspace` with the `workspace-write` sandbox, which is also
  refused alone), and controls the resolver would reject are disabled with the
  reason stated rather than offered;
- state the security-relevant consequences of a choice (lockdown off, hidden
  data-usage notice, visible reasoning/tool activity, iframe embedding,
  cross-user chat visibility) next to the control that causes them;
- keep the values that cannot be configured (`approvalPolicy`, the white-list
  mode, the forbidden capability flags) visible as facts, so an operator does
  not go looking for them.

---

## 13. Route handling

Create a small `QaRouteController`.

Responsibilities:

- read `window.location.pathname`;
- normalize route prefix;
- publish `active: boolean`;
- react to browser history changes;
- react to `popstate`;
- optionally wrap `pushState`/`replaceState` only if DSH provides no public navigation event;
- restore patches on disposal.

Matching rules for default `/qa`:

```text
/qa       → active
/qa/      → active
/qa/foo   → active when matchChildren=true
/qabc     → inactive
/         → inactive
/api/...  → never intercepted
```

### 13.1 Important routing property

Do not register a Host exact `/qa` route just to return HTML.

DSH frontend-static already performs SPA fallback to `index.html` for unknown GET paths.

A dedicated Host route is only justified later if `/qa` needs special HTTP headers or a different document.

---

## 14. Full-screen overlay behavior

When QA route becomes active:

1. render a fixed full-viewport surface above AppFrame;
2. assign a high but locally-scoped z-index compatible with DSH overlays;
3. cover the full viewport including the native sidebar rail;
4. prevent background pointer interaction;
5. lock background scrolling;
6. ensure focus starts in the QA composer when appropriate;
7. restore all modified document state when route deactivates or plugin disposes.

Recommended DOM marker:

```text
body[data-dsh-qa-surface="active"]
```

Use this marker for route-scoped global corrections only.

Do not permanently patch DSH CSS.

### 14.1 Accessibility

The hidden native UI below the overlay must not remain meaningfully keyboard-accessible.

Preferred order:

1. if a stable AppFrame root can be addressed through a public contract, set it inert while QA is active;
2. otherwise implement focus containment inside the QA surface and prevent background pointer events;
3. document any remaining limitation.

Do not depend on brittle generated CSS class names to find native UI.

---

## 15. Session controller abstraction

Create a plugin-owned adapter:

```text
QaSessionController
```

This is the only module allowed to know detailed DSH Session/Runtime method names.

UI components consume a plugin-owned interface such as:

```ts
interface QaSessionState {
  phase:
    | "idle"
    | "creating"
    | "ready"
    | "running"
    | "reconnecting"
    | "blocked"
    | "error";

  sessionId: string | null;
  messages: readonly QaMessage[];
  error: string | null;
  canSend: boolean;
  canStop: boolean;
}

interface QaSessionActions {
  ensureSession(): Promise<void>;
  send(text: string): Promise<void>;
  stop(): Promise<void>;
  reset(): Promise<void>;
  retryConnection(): void;
}
```

Benefits:

- isolates upstream DSH API changes;
- keeps React components DSH-version-agnostic;
- easy unit testing;
- avoids private component imports.

---

### 15.1 Optional chat-history sidebar

`ui.showSessionList` (default `false`) renders a minimal sidebar beside the
conversation. Contract:

- the index is per browser: localStorage `<storageKey>:v1:<route>:chats`,
  session ids only, most recently used first, capped at 50;
- rows are the index intersected with the Host session list, so shared-host
  users never see each other's chats;
- switching goes through the same bind + `secureSession` attestation path as
  restore; a missing id is pruned and reported; an attestation failure keeps
  the index entry and surfaces the generic configuration error;
- `New chat` in the sidebar follows the same `allowSessionReset` gate as the
  header control; the previous chat stays in the index;
- each row carries a two-click delete control: the first click arms it, the
  second removes the chat from this browser's index (the Host session stays —
  DSH 0.1.x has no session-deletion seam); deleting the open chat continues
  in a fresh attested session when resets are allowed;
- the sidebar hides below 600px viewports and under `fixed` policy it renders
  without the new-chat control and never switches.

## 16. Session creation / restore algorithm

### 16.1 `browser-persistent`

Pseudo-flow:

```text
activate /qa
   │
   ▼
load stored session id
   │
   ├── exists ──► resolve/open through DSH runtime
   │                │
   │                ├── valid ─► use it
   │                └── gone/forbidden ─► clear local id
   │
   └───────────────────────────────────────┐
                                           ▼
                                   create DSH Session
                                           │
                                           ▼
                                  apply preset/model
                                           │
                                           ▼
                                 persist session id
                                           │
                                           ▼
                                        ready
```

### 16.2 Storage

Use a versioned key:

```text
dsh-qa-surface:v1:<route>:session
```

Do not persist:

- prompt text after send;
- raw credentials;
- provider secrets;
- tool results;
- transcript copies.

The DSH Session is the authoritative transcript store.

### 16.3 Reset

In default locked-down mode:

```yaml
lockdown:
  allowSessionReset: false
ui:
  showReset: false
```

so the QA user gets one persistent conversation and cannot create arbitrary additional sessions from the surface.

If an operator explicitly enables Reset, it means:

- stop active generation if needed;
- create a fresh DSH Session using the configured workspace/preset;
- apply and verify the locked QA permission policy before enabling Send;
- switch controller binding to it;
- replace stored session id;
- do not delete the old DSH Session automatically.

Old sessions can remain available to operators in normal DSH Web.

---

## 17. Prompt sending

The QA surface needs **plain text prompt submission**, not the full DSH developer composer.

Preferred implementation:

- use the public Session/client runtime prompt method;
- use Host-authoritative acceptance;
- disable duplicate sends while the submit request is unresolved;
- rely on DSH session events/snapshots for resulting user/assistant messages;
- do not optimistically fabricate an assistant message.

Conceptual flow:

```text
QaComposer
   │ send(text)
   ▼
QaSessionController
   │
   ▼
public DSH Session.prompt(...)
   │
   ▼
Host Session Controller
   │
   ▼
Agent Loop
   │
   ├── LLM
   ├── tools
   ├── MCP
   └── subagents
   │
   ▼
Session events
   │
   ▼
Client Session snapshot
   │
   ▼
QaTranscriptAdapter
   │
   ▼
QaTranscript
```

### 17.1 Slash commands

MVP QA input must treat normal text as text.

The slash interface is opt-in and off by default. Without
`lockdown.allowSlashCommands: true` a `/`-leading line is refused with a
message and never reaches the model, which is the behaviour every existing
deployment keeps.

When it is on, QA is a presentation and admission layer over the native DSH
mechanisms and nothing more:

- a **skill** is invoked by the ordinary `Session.prompt()` path carrying the
  `/name` gesture; the native skill consumer injects the instructions, so QA
  never reads a `SKILL.md` and never injects one itself;
- a **human command** is answered by the native command runtime through
  `slashExecute`; it never becomes a model message, and its life cycle
  (`command/run` / `command/done`) is projected from the session log as a
  control row rather than a bubble.

Admission belongs to the Host, twice over: the catalog it hands the browser is
already cut down by `slashCommands.skills` / `slashCommands.commands` and by the
chat's role, and `slashExecute` re-derives the command name from the line it is
given and re-checks the policy against the deployment's own config. Client-side
filtering is never authorization.

Skills are admitted at `all` only in the legacy compatibility case (the switch
on, no `slashCommands` section); commands are never part of that fallback, so
an upgrade cannot hand a user a control-plane command nobody named.

The slash interface widens nothing: sandbox mode, tool allow-list, permission
preset and approval policy are untouched by it, and a skill invoked by hand
carries exactly the permissions the same skill has when the model loads it.

---

## 18. Transcript projection

Create:

```text
QaTranscriptAdapter
```

Input:

- public DSH Session conversation snapshot/event projection.

Output:

```ts
type QaMessage =
  | {
      id: string;
      role: "user";
      text: string;
      status: "committed";
    }
  | {
      id: string;
      role: "assistant";
      text: string;
      status: "streaming" | "committed" | "failed";
    }
  | {
      id: string;
      role: "system";
      text: string;
      status: "info" | "error";
    };
```

### 18.1 Visible by default

Render:

- user text;
- assistant visible text;
- generation failure summary;
- plugin-owned status notices.

### 18.2 Hidden by default

Unless the corresponding operator-controlled work-detail option is enabled, do
not render:

- reasoning chunks;
- tool call arguments;
- tool results;
- execution trajectory;
- subagent internals;
- system prompt;
- hidden metadata;
- raw event JSON;
- token usage.

The events may still exist in the Session and normal DSH operator UI.

### 18.3 Tool activity

Optional config:

```yaml
ui:
  showToolActivity: true
  showReasoning: true
```

projects one work disclosure for each DSH turn. While the turn is running the
disclosure is expanded and streams available reasoning/tool state; its label
and the composer hint show the same `thinkingPhrases` entry and advance it
together every four seconds, so a long turn never looks stalled. Once the
turn completes it collapses before the final answer to a duration summary such
as:

```text
Worked for 1m 24s
```

Expanding it shows reasoning, intermediate assistant progress, and tool rows.
Tool rows may independently reveal their formatted arguments and results.
These flags are presentation-only: they must not add tools, weaken
`lockdown.toolPolicy`, or expose system/context events and raw Host failures.

---

## 19. Streaming

Assistant text should update from the same Session client snapshot used by normal DSH.

Requirements:

- do not create a second SSE/WebSocket connection;
- do not parse provider streams directly;
- use existing DSH connection generation/reconnect path;
- preserve partial assistant text while running;
- on reconnect, converge to Host/session history;
- no duplicated chunks after reconnect;
- scrolling should follow the latest assistant output only while the user remains near the bottom.

---

## 20. Composer behavior

### Default UX

- multiline textarea;
- Enter → send;
- Shift+Enter → newline;
- disable Send for empty/whitespace-only draft;
- while running, show Stop;
- optionally allow another prompt only after current turn finishes in MVP;
- restore draft on transport error when submission was not accepted;
- clear draft only after Host accepts the prompt.

### Attachments

One picker, one drop zone and one paste path serve two kinds of attachment:

- **image** — PNG/JPEG/WebP/GIF, sent inline as base64 and promoted by the
  Host to a durable reference; rendered as a thumbnail on the message;
- **file** — text files by extension (`attachments.extensions`, plus anything
  the browser reports as `text/*`), staged through the browser upload service
  and cited by receipt.

The two are deliberately different on the wire. An image's bytes are small,
bounded and validated by the Host's image admission; a file is stored verbatim
and never reaches a provider natively — prompt assembly replaces it with handle
text naming the file, its size and the read-only path of the stored copy. That
projection is the reason `read` has to stay in the lockdown allow-list: without
it the model is told a file exists and cannot open it.

Pasted plain text longer than `attachments.pastedTextLines` (default 200,
`0` disables) becomes a file attachment named after its line count, so a
paste of a log or a stack trace does not fill the input field. Shorter pastes
and every paste while `textFiles` is false stay ordinary field text.

The client enforces `maxFileBytes` and `maxPending` (the two kinds together)
before uploading, and refuses a rejected file with a message instead of
losing the draft; a failed send keeps every attachment in the composer. The
Host remains authoritative at admission.

### Accessibility

- textarea has explicit label/aria-label;
- Send and Stop are real buttons;
- busy status uses `aria-live` where appropriate;
- keyboard behavior documented;
- focus returns to composer after assistant completion unless the user moved focus intentionally.

---

## 21. Interactive tools, approvals and user questions

This is a critical safety/UX area.

DSH agents can enter states that require human interaction, for example:

- permission approval;
- plan review;
- `ask_user_question` / interactive question.

The QA surface must **not silently auto-approve** these states.

### Approval policy

Default config:

```yaml
interaction:
  # blocked: refuse a composed gate's `ask` with the QA reason.
  # interactive: park it in the QA view for the operator to answer.
  approvals: blocked
  # unsupported: refuse ask_user_question with a reason the model can act on.
  # interactive: park the request in the QA view as an answerable form.
  questions: unsupported
```

Recommended deployment architecture:

- force the QA session to the dedicated `qa-read-only` permission bundle;
- force `approval=never`;
- remove tools that require escalation rather than allowing an approval flow;
- use an allow-list of reviewed read-only tools;
- grant no mutable external-service permissions to the QA agent.

The attested policy installs an outer `tools/pre-execute` listener owned by the
plugin context, so it wraps every composed gate — the session's own agent and
each delegated child alike. It acts only on sessions this deployment attested;
any other session's `ask` is handed back to the chain untouched.

- `interaction.approvals: blocked` — a downstream `ask` becomes a deny result
  stating that approval interactions are unavailable in QA, before the approval
  service records or routes a request.
- `interaction.approvals: interactive` — a downstream `ask` from the chat's own
  agent is parked until the operator answers in the QA view: the same two
  outcomes stock DSH offers (`rejected`, `allowed-once`), recorded under the chat
  the request belongs to. The pending request is Host state, so it survives a
  page reload and is polled while a turn runs. An unanswered request does not own
  the turn forever: after `QA_APPROVAL_PARK_TIMEOUT_MS` it expires and is refused
  like a rejection.
- A `ask` from a delegated child is refused on the spot and never parked, in
  either mode. A child has no one to answer it — the harness refuses a question
  from an agent owned by another live agent (`DELEGATED_CALLER`) — and a parked
  approval of a child sits over the *parent's* composer, so the parent turn
  waits for a reply that cannot arrive. This is the seam an answer reviewer hung
  on: `approval.pending … delegated=true` for minutes at a stretch, one call
  settled by an operator who was never told, and a stand that looked like it was
  thinking for an hour.

Either way the pinned `approval=never` policy remains the independent
fail-closed backstop for every ask that reaches the approval service directly.

### Question policy

The model asks the user through `ask_user_question`, which resolves against the
harness answerer waterfall `user-questions/request`. That waterfall has no
policy knob — only answerers — and the stock DSH web bundle mounts its own
answerer in every page, unreachable behind the QA overlay. The attested policy
therefore claims the request for QA chats, with `prepend`, before the generic
browser bridge sees it:

- `interaction.questions: unsupported` (default) — the request is refused with a
  reason the model can act on ("ask the user in plain text instead"), instead of
  leaving the turn waiting on a card no one can see.
- `interaction.questions: interactive` — the request is parked and rendered in
  the QA view as a form: one question at a time with a pager, single-select as
  radio buttons, multi-select as checkboxes, a free-text answer beside them, and
  explicit skip and cancel actions. Every question of the request is answered,
  the skipped ones as skips; nothing is answered on the operator's behalf. The
  parked form is Host state, so it survives a page reload.
  `enabled` is accepted as the same value.

While a request is parked the form takes the composer's place: the operator is
answering a tool call that is already open, and text sent beside it would open a
second turn instead. The composer is hidden rather than unmounted (its draft is
chat-local component state) and a send attempted through any other path is
refused. The run's own Stop moves into the form's header, so an operator who does
not want to answer can still end the turn; a form cancelled on its own settles
the request as an explicit cancel.

A parked request is live only while the agent that asked is running:

- the asking tool's own `AbortSignal` settles it when the turn is stopped;
- the asking agent going idle settles it, which covers a request that arrived
  with no signal and a turn that ended by a path that never aborted one;
- the agent being disposed, or the plugin unloading, settles everything it
  parked.

A settled request never stays on screen: the page keeps reading the Host's list
while a form is visible, and reads it once per chat binding and per reconnect, so
a request that was parked before a reload comes back and one the turn can no
longer answer goes away. An answer that arrives for a request the Host no longer
holds is refused rather than silently resolved.

Enabling this needs the tool, not just the toggle: the deployment's agent preset
must mount `@deepseek-ai/dsh-tool-ask-user` and the tool allow-list must name
`ask_user_question`, or the name fails attestation with `unknown-tools`. The
plugin never adds the name to a tool policy on its own. Two mismatches are
diagnosed per attested session with one `question.config-incomplete` warning on
the operator's log: questions interactive while the tool is not in the effective
policy (`not-allowed`), and the tool allowed while questions are refused
(`unsupported`). Neither refuses the chat — the refusal the model reads is
actionable, so no turn hangs on it. The settings card's status view reports the
seam's mode and raises the same warning in the page, where the operator can see
it without reading a log.

A delegated child can never ask: the harness itself refuses a request from an
agent owned by another live agent (`DELEGATED_CALLER`). A request that reaches
the gate from a child session is still listed under the chat that owns it.

If the Session enters an unsupported pending interaction state (a plan review,
or any future interaction):

1. stop accepting new text prompts;
2. display a generic message such as:

```text
This request requires an interaction that is not available in this assistant view.
```

3. provide Reset or Retry where sensible;
4. keep the detailed interaction visible to an operator in normal DSH Web;
5. never resolve the interaction automatically.

### Post-MVP

Add dedicated compact UI for:

- plan review (an `intent: plan-review` question currently renders as the
  generic option list, which answers it correctly but less expressively).

These should use the public DSH interaction APIs, not DOM automation against native dialogs.

---

## 22. Connection and reconnect states

Use DSH's existing browser-host connection.

QA UI states:

### Initial connecting

```text
Connecting…
```

### Reconnecting

Keep transcript on screen and show a non-blocking banner:

```text
Connection lost. Reconnecting…
```

### Restored

Remove banner after Host state converges.

### Fatal connection error

Show:

- concise error;
- Retry button if the DSH connection layer supports it;
- no raw stack trace to QA user.

Raw errors should still be logged for operators/development.

---

## 23. Error handling

Map internal failures to QA-safe UI errors.

Examples:

| Internal class                 | QA message                                    |
| ------------------------------ | --------------------------------------------- |
| session creation rejected      | "Unable to start a chat."                     |
| prompt rejected                | "Your message could not be sent."             |
| model route unavailable        | "The assistant is temporarily unavailable."   |
| connection lost                | "Connection lost. Reconnecting…"              |
| unsupported approval           | "This request requires operator interaction." |
| malformed persisted session id | silently clear and create a new session       |

Never render:

- local filesystem paths;
- credentials;
- stack traces;
- raw model/provider payloads;
- internal tool arguments.

Add structured client logging behind a debug flag.

---

## 24. Styling

Follow DSH Web styling conventions where practical:

- CSS Modules;
- reuse DSH semantic theme variables/tokens;
- no Tailwind dependency;
- no global CSS framework;
- no hardcoded assumption that DSH runs dark-only or light-only.

QA surface may define local layout variables such as:

```css
.qaSurface {
  --qa-max-content-width: 900px;
}
```

Shared color/typography values should derive from DSH theme tokens when available.

### 24.1 Responsive requirements

Desktop:

- centered content column;
- configurable max width;
- sticky composer bottom.

Mobile:

- full width;
- safe-area padding;
- textarea remains visible above virtual keyboard as far as browser allows;
- buttons remain touch-sized;
- no horizontal scroll.

---

## 25. Theme behavior

The plugin should automatically follow DSH's resolved theme.

Do not independently implement another dark/light preference system in MVP.

Optional future config may force a branded theme, but normal DSH semantic
variables should remain the base.

Amendment (`/qa`): the surface carries the Host's three preferences (light,
dark, system) under General in personal settings. Without accounts, the header
settings button opens appearance directly. The choice is browser-local — this deployment's
localStorage namespace, never the Host user-settings document — and a browser
that never picked one makes the surface write nothing at all. What a pick
writes is the Host's own two fields (`color-scheme` on the root, the dark
palette attribute on the body), and they are handed back to the document when
the surface stops being what the visitor sees; the font-size axis and a theme's
token overrides stay the Host's. This is the Host's vocabulary on the Host's
selectors, not a second palette: see `src/client/theme-preference.ts`.

---

## 26. Security model

### 26.1 Same-origin only by default

Preferred deployment:

```text
https://assistant.example.com/qa
https://assistant.example.com/api/...
```

or a reverse proxy exposing DSH under the same public origin.

Do not implement cross-origin API calls merely for the QA page.

### 26.2 Preserve DSH trust fence

Do not:

- forge Host/Origin;
- disable browser trust globally;
- add permissive CORS;
- bypass signed browser-session/auth checks.

### 26.3 Authentication is deployment-owned

`dsh-qa-surface` is primarily a **surface plugin**, not a full identity provider.

For remote/public deployment, place it behind the deployment's intended auth layer, for example:

- an existing DSH Web auth plugin;
- reverse-proxy SSO/OIDC;
- another explicitly configured access gateway.

The plugin must document that the DSH Host webserver itself is not a complete internet-facing authentication boundary.

### 26.4 Embedding

If iframe embedding is later enabled:

- require explicit operator opt-in;
- use CSP `frame-ancestors` at the reverse proxy or supported Host layer;
- do not blindly set `*`;
- preserve same-site/session-cookie requirements.

---

### 26.5 Capability-change endpoints

The QA browser bundle must not intentionally call mutable control-plane APIs for:

- settings writes;
- plugin enable/disable/config changes;
- agent preset authoring/deletion/default changes;
- permission preset switching;
- sandbox mode changes;
- approval policy changes;
- workspace rebinding;
- model/provider switching;
- arbitrary session deletion/rename/import.

If a public read API is needed to verify the effective state, use it read-only and project only the minimum information required by the QA controller.

### 26.6 UI disabled state is defense-in-depth only

For every forbidden control that might accidentally appear because of future DSH composition changes:

- do not render it in the QA component;
- if inherited UI becomes reachable, make it inaccessible/inert;
- keep controller actions absent, not merely disabled;
- add E2E tests proving no selector/menu/command can alter the locked policy.

The absence of a button is not considered enforcement.

---

## 27. Operator vs QA-user separation

Desired deployment:

```text
/       → operator/developer DSH Web
/qa     → end-user QA surface
```

Both may use the same Host/runtime and the same persisted Sessions.

A QA-created session should remain inspectable by an authorized operator in normal DSH Web.

The plugin must not try to hide the Session from the Host/operator data model.

---

## 28. Session naming / discoverability

QA sessions should be recognizable in normal DSH Web.

Options, in preference order:

1. use an agent preset dedicated to QA;
2. set a title prefix when the public Session rename/title API makes this safe;
3. add plugin metadata only if DSH offers a public extension point.

Suggested title:

```text
QA: <auto-generated title>
```

Do not mutate raw Session log files directly.

---

## 29. Configuration UI

MVP does not require a custom rich settings page.

Preferred progression:

### Phase A

Config through `cordis.patch.yml` / plugin config.

### Phase B

Register the `qa-surface` settings namespace so values are manageable through normal DSH settings mechanisms.

### Phase C

Optionally contribute a settings card, seated in the plugin's own row on the
Host's Plugins panel.

Fields suitable for UI editing:

- enabled;
- route path;
- title;
- subtitle;
- welcome message;
- placeholder;
- workspace;
- agent preset;
- provider/model;
- reset visibility;
- suggested questions;
- interaction policy.

Do not expose secrets in this settings namespace.

---

## 30. Example composition

Illustrative only; exact Loader syntax must match the deployment.

```yaml
- insert:
    - id: qa-surface
      name: dsh-qa-surface
      config:
        enabled: true
        route:
          path: /qa
          matchChildren: true
        branding:
          title: Internal Assistant
          welcomeMessage: Ask a question about the platform.
          placeholder: Ask a question...
        session:
          policy: browser-persistent
          workspaceId: company-knowledge
          agentPreset: qa-assistant
          provider: null
          model: null
        lockdown:
          enabled: true
          enforceFixedAgentPreset: true
          enforceFixedWorkspace: true
          enforceFixedModel: true
          sandboxMode: read-only
          approvalPolicy: never
          permissionPreset: qa-read-only
          allowPermissionChanges: false
          allowSlashCommands: false
          allowSettingsMutation: false
          allowSessionReset: false
          allowArbitrarySessionOpen: false
          toolPolicy:
            mode: allow-list
            allow:
              - <reviewed-read-only-tool>
        ui:
          showReset: false
          showStop: true
          showToolActivity: false
          showReasoning: false
```

If DSH patch semantics replace a row's entire config rather than merge fields, example docs must explicitly warn users to provide the complete config object required by that row.

---

## 31. Agent preset example

The UI plugin should not own the assistant's domain prompt.

Prefer a DSH agent preset conceptually like:

```text
qa-assistant
├── system prompt / persona
├── reviewed read-only knowledge/search tools only
├── read-only Jira/Confluence MCP actions only, if needed
├── selected skills
├── no shell / terminal / generic code runtime by default
├── no mutating external-service actions
├── qa-read-only permission policy
└── fixed model policy, if deployment requires it
```

This makes the same assistant reusable from:

- `/qa`;
- normal DSH Web;
- automation;
- future APIs.

---

## 32. Browser route lifecycle

Expected transitions:

### `/` → `/qa`

1. route store becomes active;
2. QA overlay mounts;
3. background interaction is disabled;
4. config loads;
5. session is restored/created;
6. transcript loads;
7. composer becomes available.

### `/qa` → `/`

1. QA overlay unmounts/returns null;
2. document scroll/focus modifications are restored;
3. background DSH UI becomes interactive again;
4. do not destroy the DSH Session;
5. do not dispose global DSH runtime services.

### Browser reload on `/qa`

1. frontend-static returns index;
2. normal DSH boot occurs;
3. plugin activates;
4. persisted QA Session is restored.

---

## 33. Native DSH UI interaction underneath overlay

Because the normal DSH app remains mounted, the plugin must avoid accidental duplicate user interaction.

Required:

- overlay captures pointer events;
- native UI not visible;
- focus cannot casually tab into background;
- document shortcuts from native DSH should not unexpectedly trigger while typing in QA.

If DSH exposes no public API to suspend global keyboard handlers, investigate whether:

- stopping propagation from the QA surface is sufficient;
- AppFrame can be made `inert` through a stable public/semantic selector;
- a minimal route-scoped document guard is needed.

Do not bind to minified/generated class names.

---

## 34. Observability

The plugin should remain observable through the existing DSH/OTel stack where possible.

Add lightweight plugin metrics/events only if DSH exposes a suitable seam.

Useful dimensions:

- QA surface opened;
- session created/restored;
- prompt accepted/rejected;
- turn completed/failed;
- reconnect;
- unsupported interaction encountered.

Do not record prompt/message content in telemetry by default.

Do not duplicate token/model telemetry already emitted by DSH.

---

## 35. Compatibility strategy

DSH currently warns that it is in developer preview and may make breaking changes.

The plugin must isolate DSH coupling.

### Adapter boundaries

Keep these modules small:

```text
QaSessionController.ts     DSH session runtime coupling
QaTranscriptAdapter.ts     DSH conversation projection coupling
QaConfigController.ts      DSH settings coupling
QaRouteController.ts       browser navigation coupling
```

UI components should depend on plugin-local types only.

### Version support

In README maintain a matrix:

```text
Plugin version   Tested DSH versions
0.1.x            ...
0.2.x            ...
```

At startup, fail gracefully when a required client service/slot is absent.

Do not silently mutate DSH internals to "repair" an unsupported version.

---

## 36. External client bundle compatibility

An external DSH browser plugin must produce the module format expected by the DSH Web client module loader.

The implementation agent must verify the current DSH external plugin build pattern before finalizing `tsdown.config.ts`.

Requirements:

- `./client` export resolves;
- package declares `dsh.client`;
- React/ReactDOM use DSH's shared runtime instances rather than bundling incompatible duplicates;
- client plugin bundle passes DSH's module/bundle purity expectations;
- CSS Modules are included correctly;
- source map optional but recommended;
- installation does not require rebuilding DSH's main frontend.

Use an existing external browser UI plugin as a packaging reference if necessary, but keep runtime integration based on official DSH contracts.

---

## 37. Testing plan

### 37.1 Unit tests

#### Config

- default config validates;
- route normalization;
- invalid `/api` route rejected;
- invalid session policy rejected;
- fixed policy requires session id;
- empty title/placeholder behavior defined;
- lockdown defaults to enabled;
- locked-down default disables session reset;
- `qa-read-only` selection is required before first prompt when lockdown is enabled.

#### Route controller

- `/qa` activates;
- `/qa/` activates;
- `/qa/foo` activates when configured;
- `/qabc` does not activate;
- popstate updates state;
- disposal restores any wrapped history functions/listeners.

#### Session controller

- restore valid session;
- missing session creates new;
- forbidden/stale stored id clears storage;
- reset creates new id;
- send rejects empty string;
- accepted send clears draft at correct time;
- rejected send preserves draft;
- stop calls public DSH cancellation path;
- unsupported pending interaction blocks composer;
- agent/workspace/model mismatch blocks composer;
- non-`read-only` sandbox state blocks composer;
- approval policy other than `never` blocks composer;
- lockdown config cannot be weakened through browser-local state.

#### Transcript adapter

- user event → user QA message;
- assistant chunks coalesce correctly;
- reconnect replay does not duplicate text;
- tool calls excluded;
- reasoning excluded;
- assistant failure projected safely.

### 37.2 Component tests

- composer keyboard rules;
- Stop replaces Send while running;
- reset confirmation if desired;
- reconnect banner;
- Markdown rendering;
- scroll-follow behavior;
- accessibility labels.

### 37.3 DSH integration tests

Boot actual DSH Web with plugin mounted.

Verify:

1. `/` still shows normal DSH UI;
2. `/qa` returns 200 through SPA fallback;
3. plugin client bundle appears in DSH client module graph;
4. `/qa` renders full-screen QA UI;
5. sending text creates/uses a real DSH Session;
6. assistant streaming works;
7. tool execution can occur without tool details becoming visible;
8. reload restores the same session under browser-persistent policy;
9. normal DSH UI can inspect the QA-created session;
10. `/qa` does not open a second server/connection stack;
11. every QA session starts with the configured agent preset;
12. every QA session runs in its configured, Host-attested sandbox; writable
    mode uses only the owning account's child cwd;
13. approval policy is `never`;
14. a parked `ask` is either refused (`blocked`) or answered only by the
    operator (`interactive`); no path approves without a person;
15. model/workspace selectors are absent;
16. permission selectors/commands are absent;
17. a denied write attempt cannot escalate;
18. a newly installed global tool not present in the allow-list is not visible to the QA agent.

### 37.4 Security / lockdown tests

- route does not weaken `/api` trust checks;
- config endpoint/settings do not leak secrets;
- raw tool result not visible;
- stack traces not visible;
- unsupported approval not auto-approved;
- a parked approval is refused while `interaction.approvals: blocked`, and waits
  for the operator while `interactive`;
- a user question is refused while `interaction.questions: unsupported`, and is
  answered only from the operator's own form while `interactive` — a skipped
  question is reported as skipped, never guessed;
- `approval=never` rejects escalation deterministically;
- sandbox effective mode exactly matches the configured QA permission preset;
- QA user cannot invoke `/permission` or equivalent command dispatch;
- QA user cannot change agent preset, workspace, provider, model, or reasoning mode;
- QA user cannot mutate DSH settings/plugin config;
- QA user cannot reset/start additional sessions when `allowSessionReset=false`;
- QA user cannot open arbitrary existing sessions when `allowArbitrarySessionOpen=false`;
- write/edit/delete tools are absent or denied outside fenced per-user mode;
- shell/terminal/code-runtime are absent by default;
- mutable MCP actions are absent;
- allow-listed MCP read actions still work;
- adding a new global write-capable tool does not implicitly expose it to QA;
- a preset-local tool is reviewed separately because scoped registrations may bypass inherited `ToolRestriction`;
- direct malformed/browser-local attempts to weaken lockdown fail closed;
- cross-origin behavior remains blocked unless deployment explicitly changes it.

### 37.5 Side-effect regression suite

Maintain a table of every tool visible to `qa-assistant` and classify it:

```text
read-only / pure
external-read
filesystem-write
external-write
privilege/control-plane
unknown
```

CI must fail when a visible QA tool is `filesystem-write`, `external-write`, `privilege/control-plane`, or `unknown` unless the spec/config is intentionally updated and reviewed.

This guards against future plugin installs silently expanding the QA agent's capability surface.

### 37.5 Mobile tests

At minimum test:

- 375px width;
- 430px width;
- landscape small viewport;
- virtual keyboard/composer visibility manually.

---

## 38. Acceptance criteria

MVP is complete when all are true.

### Routing

- [ ] `GET /qa` loads successfully using the normal DSH Web server.
- [ ] `/` remains unchanged.
- [ ] `/qa` shows no visible normal DSH navigation/settings UI.
- [ ] leaving `/qa` restores normal UI without reload when SPA navigation is used.

### Runtime

- [ ] QA messages are sent through a real DSH Session.
- [ ] normal DSH tools/skills/MCP remain usable by the configured agent.
- [ ] no direct provider API call exists in the plugin.
- [ ] transcript persists through DSH.
- [ ] browser-persistent session survives reload.

### UI

- [ ] streaming assistant text works.
- [ ] Send works.
- [ ] Stop works.
- [ ] Reset works.
- [ ] Markdown works.
- [ ] mobile layout is usable.
- [ ] tool calls/reasoning are hidden by default.

### Safety/security

- [ ] no auto-approval.
- [ ] no raw internal errors in QA UI.
- [ ] no trust-fence bypass.
- [ ] no permissive CORS added.
- [ ] no secrets stored in localStorage.

### Maintainability

- [ ] no DSH core patch required.
- [ ] no DSH frontend rebuild required for plugin installation.
- [ ] DSH-specific API coupling isolated behind adapters.
- [ ] compatibility matrix documented.

---

## 39. Implementation phases

### Phase 0 — Compatibility spike

Goal: prove the external browser plugin packaging and public APIs before building UI.

Tasks:

1. create package skeleton;
2. build Host and `./client` halves;
3. mount plugin through DSH config;
4. register trivial `shell.overlay` entry;
5. prove it appears only on `/qa`;
6. inspect available public client runtime Session APIs;
7. prove one session can be created/restored;
8. prove one plain-text prompt can be sent;
9. prove assistant text can be observed from a public snapshot;
10. record exact tested DSH commit/version in `docs/COMPATIBILITY.md`.

**Exit condition:** a hardcoded QA overlay can send `hello` through DSH and render the assistant reply without importing private components.

### Phase 1 — MVP surface

Tasks:

1. route controller;
2. full-screen shell.overlay surface;
3. QA layout/components;
4. session controller;
5. transcript adapter;
6. plain text composer;
7. streaming;
8. stop;
9. reset;
10. browser-persistent session id;
11. errors/reconnect;
12. Markdown;
13. basic responsive CSS.

### Phase 2 — Configuration

Tasks:

1. Schemastery config;
2. settings namespace;
3. browser config controller;
4. branding values;
5. workspace binding;
6. preset/model selection;
7. suggested questions;
8. README config examples.

### Phase 3 — Hardening

Tasks:

1. focus containment/background inert behavior;
2. unsupported interaction handling;
3. sanitization/error mapping;
4. reconnect/replay tests;
5. mobile fixes;
6. accessibility pass;
7. security test suite;
8. compatibility guards.

### Phase 4 — Deployment/embedding

Tasks:

1. Docker/local-plugin installation docs;
2. reverse-proxy example;
3. auth prerequisite docs;
4. iframe notes;
5. CSP/frame-ancestor guidance;
6. production smoke test.

### Phase 5 — Optional native QA profile

Only after plugin MVP is stable.

Create a separate bundle/profile that composes:

```text
base runtime
+ webserver
+ connection/API
+ client runtime
+ theme
+ qa surface
```

and omits unnecessary standard DSH UI packages.

The existing `dsh-qa-surface` UI/controller code should be reusable without substantial rewrite.

---

## 40. Coding-agent instructions

The implementation agent should follow these rules.

1. **Read current upstream source first.** DSH is moving quickly; verify all slot/service/method names against the installed version.
2. **Do not deep-import private DSH React components.** If a needed behavior is not exposed publicly, implement a plugin-local presentation over the public object layer.
3. **Do not patch DSH core for MVP.** Escalate instead if a true public extension point is missing.
4. **Do not claim root/sidebar/conversation single slots globally.** MVP surface is additive `shell.overlay`.
5. **Use the normal DSH Session Controller/client runtime.** No direct provider requests.
6. **Treat Host state as authoritative.** Client-local state is UI/draft/session-id reference only.
7. **Never auto-approve an interaction.** Unsupported interaction blocks safely.
8. **Keep DSH-specific APIs behind adapter modules.**
9. **Add tests together with each adapter.**
10. **Record every upstream contract relied on in `docs/COMPATIBILITY.md`.**
11. **Prefer same-origin.** Do not solve embedding by weakening Host/Origin checks.
12. **Keep configuration declarative.** Support Docker/self-hosted deployment without manual post-update patching.

---

## 41. Suggested first implementation commits

Recommended sequence:

```text
1. chore: bootstrap dsh-qa-surface dual-face package
2. feat: register route-aware shell.overlay entry
3. feat: add qa full-screen layout and theme integration
4. feat: add DSH session adapter and session restore/create
5. feat: add transcript adapter and streaming assistant messages
6. feat: add composer send/stop/reset flows
7. feat: add plugin settings/config projection
8. feat: add unsupported-interaction and reconnect states
9. test: add DSH integration and route/session coverage
10. docs: add install, configuration, security and compatibility docs
```

---

## 42. Known risks

### Risk: upstream DSH client contracts change

Mitigation:

- adapter boundary;
- compatibility matrix;
- integration CI against pinned DSH version(s).

### Risk: `shell.overlay` is semantically a floating layer

It is currently the safest additive frame-wide seat, but it is not a true global-page primitive.

Mitigation:

- treat it as MVP transport only;
- keep QA component independent of overlay mechanics;
- future migration to dedicated `qa` profile/global-page extension requires changing only the mount adapter.

### Risk: background DSH UI still exists

Mitigation:

- full viewport pointer capture;
- focus containment/inert where stable;
- route-scoped keyboard handling tests.

### Risk: hidden interactive approval blocks the agent

Mitigation:

- QA-specific permission preset;
- explicit pending-request surface for `interaction.approvals: interactive`,
  with an unanswered request expiring into a refusal and the turn's own
  cancellation settling it earlier;
- a delegated child's request refused where it is raised, never parked: a card
  over the parent's composer is a wait the child cannot end;
- `blocked` mode refuses rather than waits;
- fail closed.

### Risk: multi-user use with browser-persistent sessions

Browser-local session mapping is not an identity system.

Mitigation:

- MVP intended for authenticated/internal deployments;
- later add per-user mapping only when a stable authenticated user identity is available.

### Risk: workspace coupling

QA agent may accidentally gain access to an overly broad workspace.

Mitigation:

- configure a dedicated QA workspace/preset;
- minimum permissions;
- do not automatically choose arbitrary workspaces.

---

### Risk: `read-only` is mistaken for “no side effects”

DSH's read-only sandbox covers file mutation, not all process/network effects.

Mitigation:

- deny generic shell/terminal/code runtime by default;
- explicit tool allow-list;
- tool-by-tool MCP review;
- `approval=never`;
- optional network egress restrictions at container/proxy level.

### Risk: QA user can reach normal DSH Web

If `/` and `/qa` share the same privileged identity, the user may bypass UI lockdown by opening the normal operator surface.

Mitigation:

- do not claim `/qa` alone is an authorization boundary;
- for untrusted users use separate auth roles/gateway or a dedicated QA DSH instance;
- preferably expose only the QA surface to the QA audience.

### Risk: global plugin installation expands tool surface

Mitigation:

- allow-list inherited tools;
- inspect preset-local registrations separately;
- CI capability inventory;
- fail closed on unknown tools where practical.

### Risk: read access is broader than intended

DSH sandbox mode alone does not imply workspace-only read isolation.

Mitigation:

- no generic shell/fs browsing in the default QA preset;
- dedicated read-only corpus/workspace;
- minimal container mounts;
- dedicated QA container for high-assurance deployments.
- for writable per-user mode, canonicalize every model-controlled file path,
  permit only configured shared filesystem-read roots, delegate repository
  selection to the read-only Git plugin, and deny process/LSP escape hatches
  in addition to `workspace-write`.

---

## 43. Future evolution

Potential roadmap:

```text
0.1  full-screen /qa overlay + one DSH session + hard lockdown
0.2  settings + branding + suggested questions + capability inventory
0.3  read-only sources/citations + optional supported questions UI
0.4  image and text-file attachments + feedback (without capability escalation)
0.5  iframe/embed SDK + auth-role integration
1.0  dedicated qa profile/bundle / isolated QA deployment option
```

Long term the project can become a reusable **DSH-powered assistant frontend** rather than merely an alternative theme.

Possible future modes:

```text
/qa
/qa/<assistant-id>
/embed/qa/<assistant-id>
```

Each assistant id could map to a configured DSH agent preset, while the underlying runtime remains shared.

---

## 44. Research references

Current architecture was checked against upstream DeepSeek Harness sources/docs on 2026-09-05.

Key references:

- DeepSeek Harness repository / developer-preview status  
  https://github.com/deepseek-ai/deepseek-harness

- Web app bundle composition (`dsh-base` + browser roster)  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/cordis.patch.yml

- Web app bundle README  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/README.md

- Client modules / `dsh.client` / `window.__DSH_BOOT__`  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/client-modules.md

- Host webserver route/fallback model  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/webserver/README.md

- SPA frontend-static fallback  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/host/frontend-static/README.md

- Client runtime / Host-born sessions  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/runtime/README.md

- Session Controller  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/session-controller/README.md

- Sandbox policy / `read-only` semantics  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sandbox/sandbox-policy/README.md

- Approval policy / `never` fail-closed behavior  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/approval.md

- Permission presets (`sandbox` + `approval`)  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/permission-presets.md

- Tool restrictions / allow-list semantics  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/tools.md

- Agent preset session semantics  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-agent-preset/README.md

- DSH safety limitations  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/SAFETY.md

- Current read-isolation limitation discussion  
  https://github.com/deepseek-ai/deepseek-harness/discussions/492

- Web client slots  
  https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/slots

- Conversation slot contract / `conversation.session`  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-conversation/src/client/contract/slots.ts

- UI layout shell / `shell.overlay`  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-layout/README.md

- Web client package rules / new UI plugin checklist  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/AGENTS.md

- Settings-card cookbook / external dual-face plugin pattern  
  https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-settings-card.md

### Upstream limitation worth tracking

At the time of writing there is no generic first-class global-page extension contract in the normal DSH shell; community discussion exists around this missing surface. The plugin should therefore keep its QA UI mount mechanism replaceable so it can migrate from `shell.overlay` if DSH later adds a proper global-page/work-area API.

---

## 45. Final architecture summary

```text
                         ┌──────────────────────────────┐
                         │      DeepSeek Harness        │
                         │                              │
                         │ Agent / Session / Tools      │
                         │ Skills / MCP / Models        │
                         │ Memory / Persistence / OTel  │
                         └──────────────┬───────────────┘
                                        │
                                  Session Controller
                                        │
                                  API / connection
                                        │
                 ┌──────────────────────┴──────────────────────┐
                 │                                             │
          Normal DSH Web                                  /qa route
                 │                                             │
       standard AppFrame                           dsh-qa-surface client
                 │                                             │
      sidebar/conversation                          shell.overlay (full)
      settings/tools/etc.                                    │
                                                   QaSessionController
                                                             │
                                                   QaTranscriptAdapter
                                                             │
                                                        QA React UI
                                                             │
                                                    textarea / Send
```

The core architectural principles are:

> **Replace the presentation, not the harness.**

> **Remove capabilities at the runtime/tool-policy layer; hiding buttons is only defense in depth.**

`dsh-qa-surface` should be a thin QA/browser surface over the existing DSH runtime, with `/qa` acting as a dedicated end-user presentation while `/` remains the full operator/developer interface. In locked-down deployments, QA sessions must be bound to a fixed composition and a fail-closed read-only capability set.

---

## 46. Right rail panel (chat tabs)

### 46.1 Motivation and rejected alternative

The QA surface accumulates side information about a chat — session sources,
sent attachments, and (future) per-user files and agents. Today each lives in
its own drawer or rail, opened by ad-hoc header buttons. This section specs a
single right rail with tabs, mirroring the Harness right Sidebar's UX (a tab
strip is the panel's whole top edge; the strip closes the panel).

The Harness mechanism itself (`sidebarRightTabs` + the keyed
`sidebar.right.pane.tab` seat, as `dsh-plugin-log-ui` uses) was evaluated and
rejected: the QA page is a full-frame overlay
(`position:fixed;inset:0;z-index:2147483000`) painted over the Host shell, so
the Host's right column exists only behind it, invisible and unreachable while
`/qa` is active. Mounting a second `ui-sidebar-right` instance inside the
overlay is not viable either: the package's controller is a root-scoped
singleton, its stores are session-scope slot-runtime mints, and its chrome
(frame geometry, expand button in the conversation header) belongs to the Host
frame. The rail therefore reuses the Harness _interaction pattern_, not its
package.

### 46.2 UX contract

- The rail is a column inside `.dsh-qa-surface`, a flex sibling after
  `.dsh-qa-body`, initially 360px wide. On desktop its left border can be
  dragged to use the available space after the sidebar, reserving 320px for
  the chat where possible. On phones the open panel fills the viewport.
- The tab strip sits at the top: one chip per tab (`Источники`, `Файлы`) with
  an item count, plus a close button. `role=tablist` / `role=tab` /
  `role=tabpanel` semantics; the close control names the tab it leaves
  («Закрыть панель «Файлы» и вернуться к чату»), because on the phone layout the
  panel is the whole surface and that button is the only exit on screen. Escape
  closes the rail from anywhere on the page — answered on the window, since the
  focus may still sit in the composer behind the panel — and yields to a dialog
  standing over it.
- While the rail or the agents drawer is open, a back button in the title row
  closes it. The conversation alone has no secondary tab row.
- Tabs are mutually exclusive with the agents drawer: opening one side closes
  the other, exactly as the two drawers behaved.
- Rail state is chat-local: switching or resetting a chat closes the rail and
  clears the pinned sources (same `useSessionUiState` reset that governed the
  drawers).
- Sources tab:
  - available when `sources.enabled`; the header «Источники» button is
    additionally gated by `sources.display.sidebar`, unchanged;
  - the button is gated by that configuration alone — an empty count never
    disables it. It used to, and a turn that collected nothing (an answer built
    from the conversation itself, or from recalled memory, which no extractor in
    `src/provenance/extractors.ts` matches) then left a dead control and hid the
    one surface that explains an empty list;
  - a message footnote opens the rail pinned to that message's source subset
    (`drawerSources`), a detail click opens the source preview — the pinned
    view offers «Все источники» to return to the whole-chat list;
  - the list/preview content is the former drawer's, unchanged (groups,
    badges, safe local-file preview), plus an empty state naming the source
    classes and saying that nothing listed is not a collection failure. It is
    drawn only while the collection has settled (`complete`): an unsettled one
    already says which delegated origins it is still waiting for, and a chat
    that has asked nothing yet has no answer to diagnose.
- Files tab: a new header «Файлы» button (count badge; when the chat has no
  attachments and no readable workspace it is `aria-disabled` rather than
  `disabled`, so it stays in the tab order and its accessible name says what is
  missing) opens the chat's own working
  directory above a roster of everything the visitor attached in this chat.
  The browser section (`QaWorkspaceBrowser`) walks the chat's workspace one
  directory at a time through the Host's `listWorkspaceFiles`: crumbs from the
  chat root, directories before files, no travel by path — a listing cannot
  walk the visitor out of the chat's tree, and symlinked children are omitted
  rather than followed. Opening an entry calls `readWorkspaceFile`, which
  returns decoded text for a text file (Markdown rendered with the source
  detail's rendered/raw toggle, anything else as monospaced text) and base64
  bytes for a binary one, rendered as a handle with a «Скачать» action instead
  of a preview. Browsing is confined to the chat's cwd; reading reuses the
  source preview's root policy (chat cwd, shared read-only roots, attachment
  store) without requiring recorded evidence. The listing cap is
  `sources.filePreview.maxListingEntries` (default 500) and reports its cut; the
  switch that opens file reading at all is `sources.filePreview.enabled`, the
  same one that governs the source preview.
  A Word document is not shown as bytes: the panel asks the Host for a
  renderable copy (`previewWorkspaceDocument`), which converts the file through
  the `documents` service published by `@yadsh/dsh-documents` and returns the
  produced PDF base64, drawn by the browser's own viewer in a blob frame. A
  missing pipeline, an unrenderable format and a failed conversion all degrade
  to the download handle with the shared `unsupported` copy. PDFs in the
  workspace preview the same way from the bytes the read already returned.
  Any open file can be expanded out of the rail with `Развернуть файл` into the
  `document`-sized `QaModal` (the same body, more room), which closes back to
  the directory.
  The roster below it lists:
  - grouped by message, newest message first, each group headed by
    `formatDayTime` and a jump control that scrolls the transcript to that
    message via the existing `data-dsh-qa-turn-anchor` seam;
  - files render as the sent `QaFileAttachment` cards (badge, name, size —
    never a read-back: the attachment route serves images only);
  - images render as thumbnails resolved through the controller's asset
    repository (`resolveImage`), linking to the full-size object URL;
  - a document the answer's own turn produced renders as an artifact card under
    that answer and in this roster, addressed by the workspace-relative name the
    producing tool reported: `chat-artifacts.ts` reads those lines out of the
    turn's settled tool results whatever `ui.showToolActivity` says, because a
    produced file is part of the answer rather than tool noise. Its controls are
    the panel's own — `Открыть` lands on `QaWorkspaceBrowser` at exactly that
    file (`initialFile`), `Скачать` uses `readWorkspaceFile` — and both are
    omitted where `sources.filePreview.enabled` is off, since the Host refuses
    the read anyway; the card still names the file.
  - pending composer drafts are not listed — they are already visible as
    composer chips.
- An answer that quotes a path is made to name the file instead:
  `client/workspace-paths.ts` masks the chat's own workspace directory (the
  controller's `sourceAnchor`, the same directory sources are anchored on) and
  the per-account `.qa-users/<account>/` partition out of projected assistant
  text. The producing tools report workspace-relative names, which is the fix at
  the source; the mask is the repair for what still arrives, including a durable
  answer written before it, which replays through this projection.
- Below 600px the rail goes full-bleed absolute, as the drawers did.
- No new configuration fields: sources gating reuses `sources.enabled` /
  `sources.display.sidebar`; the files tab follows whatever the attachments
  policy already admitted into the chat.

### 46.3 Non-goals

- No docking, splitting, floating or resize: the QA page needs one fixed
  column, not the dockkit's pane model.
- No persistence of the rail's open state across reloads; chat-local only.
- No integration with the Host's right Sidebar (see 46.1).
- The files browser lists and reads only; it does not write, rename, delete or
  upload, and it does not watch the workspace for changes — a directory is
  re-read when the visitor navigates to it.
- The Word preview converts through the document pipeline, which writes its
  result as an artifact in the chat's own workspace: previewing a document may
  leave an `artifacts/documents/<id>` entry beside the file. The panel caches
  the conversion for as long as the file is open and does not convert on
  download.
- No Office formats beyond Word: the pipeline renders DOCX; sheets and slides
  stay downloads until the pipeline learns them.
- The agents drawer migrates into a tab post-MVP; until then it stays a
  drawer.

### 46.4 Implementation shape

- `client/chat-files.ts`: pure `collectChatFiles(messages)` → per-message
  groups of `QaFileView`s and `QaImageView`s; memoized in `QaSurface`.
- `client/components/QaSourcesPanel.tsx`: the former `QaSourcesDrawer` minus
  the outer chrome (head row and close) — the rail chrome replaces it. Inner
  class names (`dsh-qa-sources__*`, `dsh-qa-sourcedetail`) survive so the
  bundle gates keep their assertions.
- `client/components/QaFilesPanel.tsx`: the attachment roster.
- `client/components/QaRightRail.tsx`: strip + active tab body.
- `use-session-ui-state.ts`: `sourcesOpen` becomes `railOpen` + `railTab`;
  the pinned-sources / detail state is unchanged.
- `styles.ts`: `.dsh-qa-panel*` rules (the `dsh-qa-rail` name belongs to the turn rail); the mobile media query targets the panel
  instead of `.dsh-qa-sources`/`.dsh-qa-agents` (agents keeps full-bleed).

### 46.5 Testing

- `chat-files.test.ts`: collector grouping, ordering, mixed files/images,
  attachment-free chats.
- `qa-right-rail.test.tsx`: tab switching, close, mutual exclusion with the
  agents drawer via header handlers, pinned sources round-trip, files roster
  content and jump control, per-chat reset.
- `qa-sources-drawer.test.tsx` → `qa-sources-panel.test.tsx` against the
  chrome-less panel.
- `verify-package.mjs` asserts the rail classes and tab labels in the built
  bundle.

---

## 47. Personal skills (user-owned `SKILL.md`)

### 47.1 Motivation

The QA surface gave a visitor a profile and nothing else they own. Everything
that shapes an answer — the preset, the tools, the model — belongs to the
deployment. A skill is the first artifact a user can author themselves, and it
is also the one artifact the harness already defines: `SKILL.md` in a
directory, discovered by a provider, invoked by the model or by `/name`.

This section records the implementation. It follows the same principle as the
rest of the plugin: reuse the native mechanism and add no second runtime.

### 47.2 Storage

```text
<registered workspace>/.qa-users/<account UUID>/.dsh/skills/<name>/SKILL.md
<registered workspace>/.qa-users/<account UUID>/.dsh/skills-trash/<name>-<stamp>/
<registered workspace>/.dsh/skills/<name>/SKILL.md          (shared, §48)
```

- The root is derived, never accepted from the browser: the account token
  resolves the account, `accounts.perUserWorkspace` resolves its directory, and
  `accounts.skills.relativeRoot` (relative only, validated at config time)
  names the subdirectory. Every path is canonicalized and re-checked to be
  inside the account's root; a symlinked directory is refused rather than
  followed.
- The harness's own `dsh-skill-filesystem` provider is not used: it resolves
  the project root through the nearest `.git`, which for an account directory
  inside a larger checkout climbs above the account and mixes users. The
  plugin registers `qa-user-skills` instead, which reads exactly one place and
  only for a cwd that matches the `.qa-users/<uuid>` layout.
- Writes go through a temporary file and a rename. Nothing writes `SKILL.md`
  in pieces.

### 47.3 Format and preservation

The format lives in two modules, split by what the browser can carry:

- `src/personal-skills/skill-format.ts` — the rules that need no YAML: the
  name grammar, the declared-tool list, the draft limits, the relative-root
  rules. This is what the browser imports.
- `src/personal-skills/skill-file.ts` — the parser and the serializer, which
  the Host alone loads. A YAML library ships a Node build beside its browser
  one, and that build's `require("process")` is not something the DSH client
  module loader can answer: bundling it into the page stops the whole surface
  from mounting. `verify-package.mjs` now rejects any Node builtin require in
  the client bundle so the split cannot quietly regress.

The consequence for the editor is one round trip: `skillsValidate` returns the
file a save would write and the authoritative diagnostics, both produced by
the serializer the save uses. The editor still checks the rules it can check
alone on every keystroke, and the preview panel shows the Host's answer byte
for byte — frontmatter preserved verbatim, which is the same source the write
merges from.

- Fields the editor owns: `name`, `description`, `whenToUse`, `user-invocable`,
  `disable-model-invocation`, `allowed-tools`.
- Everything else in the frontmatter is preserved verbatim, in document order,
  and re-emitted after the known fields (`license`, `compatibility`,
  `metadata`, vendor fields). Values a JSON bridge cannot carry are reported
  rather than dropped in silence.
- `allowed-tools` is written in the canonical space-separated form and read
  tolerantly (an array is accepted and normalized). Duplicates collapse.
- Read failures carry the reason the harness would give: absent frontmatter, a
  malformed mapping, a name outside `^[a-z0-9]+(?:-[a-z0-9]+)*$`, an empty
  description, a legacy invocation key the shipped parser throws on. A file
  the harness would refuse never reaches the model catalog; it stays open in
  the editor with that reason attached.
- A file larger than the read ceiling is loaded as its head, and the read says
  so: the size the validator compares is the file's size on disk, never the
  length of what was loaded, and `skill-file-truncated` is reported beside it.
  A save therefore cannot mistake a prefix for a document and write the file
  back without its tail — see §47.5.

### 47.4 Tool declaration is not a grant

`allowed-tools` is stored as declared and never widens the session. The
effective set is the intersection of what the QA scope allows with what the
skill declares; a declared tool the scope excludes is reported as unavailable
and kept in the file, so an imported skill stays repairable. The picker lists
the deployment's registry with availability computed from
`lockdown.toolPolicy.allow`, groups the unavailable entries separately, and
states in the editor that the list grants nothing.

Runtime enforcement (restricting an active skill's turn to the intersection)
is deliberately **not** implemented: the harness exposes no reliable
active-skill lifecycle seam for a plugin, and emulating it through the prompt
would be a promise the code does not keep. The UI therefore never claims to
enforce anything.

### 47.5 Host surface

- `src/personal-skills/service.ts` — `QaPersonalSkills`: list, get, create,
  update (rename included, resources moved with the directory), remove (into
  the trash), tools, validate, and the discovery reads. Revision is
  `sha256(file bytes)` — the whole file, hashed through a bounded buffer so an
  oversized one costs no memory — and an update compares the revision the
  editor read and refuses a stale one, a change behind the read ceiling
  included. Overwriting a document the read only loaded partly is refused
  outright (`skill-truncated`) unless the draft carries
  `confirmPartialOverwrite`, which is what the editor's second save click sets
  after naming the loss; a removal needs no such flag because the whole
  directory goes to the trash unchanged.
- `src/personal-skills/provider.ts` — the `qa-user-skills` provider
  (`ctx.skills.registerProvider`), rank 50 so a personal skill wins a
  same-named duplicate inside the QA scope, `source: "qa-user"`; the
  deployment's shared store is offered by the same provider at rank 60 with
  `source: "qa-shared"` (§48).
- `src/personal-skills/host.ts` — registers the provider through
  `ctx.inject(["skills"])`, so a deployment without the skills service keeps
  the editor working and publishes nothing.
- `src/personal-skills/watcher.ts` — a lazy, bounded `fs.watch` per storage
  root (LRU, 16 roots, 250 ms coalescing, `unref`-ed timer), for files edited
  outside the editor. The registry caches candidate lists, not definitions:
  an edited body is visible to the next load immediately, while a new or
  renamed skill needs an invalidation, which a save through the service always
  performs.
- Remotes on the `qaSurface` namespace: `skillsList`, `skillsGet`,
  `skillsCreate`, `skillsUpdate`, `skillsRemove`, `skillsTools`,
  `skillsValidate`. Each takes the account token as its first argument and
  answers with the shared `(reason: <code>)` marker on refusal.
- Audit lines: `skill.create`, `skill.update`, `skill.delete`,
  `skill.validation-failed`, `skill.provider.invalidate-failed`,
  `skill.admin-edit-record-failed`. The account id is hashed — the shared
  scope is logged as `scope: "shared"` — and skill bodies never reach the log;
  a storage success whose catalog refresh failed is logged as its own event.

### 47.6 Settings dialog

The separate profile modal is replaced by one `Настройки` dialog: a section
list (`Профиль`, `Общие`, `Навыки`) inside the shared dialog shell. On a
narrow viewport the same tablist turns into a horizontal strip instead of a
second navigation screen. Each page renders its own actions, so the dialog
needs no per-section footer, and nested dialogs (the tool picker, the delete
confirmation) own Escape through a small open-dialog stack in `QaModal`.

### 47.7 Verification

- `tests/personal-skills.test.ts`: name grammar, frontmatter round trip
  (quoting, Unicode, foreign-field preservation), tool-list normalization,
  draft validation, path traversal and symlink escapes, service CRUD,
  conflict, rename with resources, trash, per-account isolation, the operator
  limit, the read ceiling (a partly loaded file is reported as one, its
  revision covers every byte on disk, and a save over it is refused until the
  draft confirms), and the reason-marker refusals.
- `tests/personal-skills-provider.test.ts`: the provider against the real
  `SkillRegistry` — visibility per cwd and per account, invocation flags,
  refresh after a save, a hand edit, removal, skipped malformed files, and the
  watcher's coalescing and bound.
- `tests/client/settings/qa-user-settings.test.tsx`, `tests/qa-skills.test.tsx`: the dialog
  sections and profile migration, the catalog (empty, search, warnings,
  failures), the editor (seeding, blocking validation, save payload, preview,
  exit guard, delete confirmation, conflict reload) and the tool picker.
- The packed-DSH browser pass mounts the built bundle in a real browser; it is
  what caught the YAML bundling above, and it reports the page console when the
  surface never appears. It runs the default read-only composition, so accounts
  — and with them the settings dialog — are not exercised live yet.
- `tests/client/surface/qa-styles.test.ts`: every `--dsh-qa-*` reference is declared, the
  dialog rules use themed aliases with no hard-coded colors, and the legacy
  profile classes are gone.
- `verify-package.mjs`: the six remote ids, the provider module and its
  `ctx.inject(["skills"])` registration, the storage primitives in the built
  service, the dialog classes in the built bundle, and the absence of the old
  profile shell.

---

## 48. Shared skills and administrator editing

### 48.1 Motivation

§47 gave a person a skill they own; nothing owned the skills a deployment wants
in every chat. Two things were missing: a store that is not tied to one
account, and a way for an administrator to repair a skill somebody else wrote
without reaching into their directory from outside the product. The card asked
for both, and for the one thing a product must never lose while granting it —
the owner has to be able to tell that the file changed under them.

### 48.2 Storage and discovery

The shared store is the same geometry against a different owner:
`<registered workspace>` + `accounts.skills.relativeRoot`. It reuses
`resolveSkillRoots` wholesale, so its path checks, symlink refusal, trash and
sidecar limits are the account case's own, and `QaSkillScope` is the only place
that says which owner a call is about (`{ userId }` or `{ shared: true }`).

The discovery provider reports both roots for one cwd: the account's own first,
then the deployment's. A shared skill is labelled `source: "qa-shared"` at rank
60 — above the project layer (100) and the bundled layer (600), because it is
curated for the deployment, but below a personal skill (50), because that is
the layer a person edited about themselves. `discover` reports both roots to
the watcher, so a hand edit in either invalidates the catalog.

### 48.3 The administrator's mark

An administrator's write leaves a record beside the skills it describes, in
`<skills root>/.admin-edits.json`: a dot entry, so nothing that enumerates
skills can mistake it for one. Each entry is keyed by directory name and
carries the actor and the revision it produced.

- The mark is reported on `QaSkillSummary.adminEdit` only while the stored
  revision still matches. It answers "did an administrator write what I am
  looking at", not "was this file ever touched".
- The owner's own save deletes the entry, so the badge disappears with it; a
  rename by an administrator moves the entry to the new name.
- The sidecar never fails a save: a mark that cannot be read or written is a
  warning (`skill.admin-edit-record-failed`), because losing a badge is smaller
  than losing an edit.
- The owner reads it in their own catalog as "Изменено администратором" with the
  date. The copy names the role, not the account id.

### 48.4 Authorization, audit and the console page

- Permission `skills.manage`, held by the `admin` role and kept separate from
  `settings.manage` so a future curator role can hold one without the other.
  Every entry point checks it through `QaAdminService.require`; a plain account
  is refused for its own skills too, because the console is not the personal
  skills surface.
- Remotes on the `qaSurface` namespace: `adminSkills`, `adminSkill`,
  `adminSkillSave`, `adminSkillDelete`, `adminSkillValidate`,
  `adminSkillTools`. `scope` is `{ kind: "shared" }` or
  `{ kind: "user", userId }`; an id that names no account is refused rather
  than used to derive a directory.
- Writes go through the same `QaPersonalSkills` the owner's editor uses, so
  validation, revision conflicts, rename, trash and catalog invalidation are
  one code path and the shared editor cannot drift from the owner's.
- Audit rows `skill.created`, `skill.updated`, `skill.deleted` carry the actor,
  the skill name as the target, and before/after images of `{ scope, ownerId,
  name, description, revision }` — never the body: the trail records who
  changed which instructions, not a second copy of them.
- `src/client/admin/pages/SkillFiles.tsx` is a scope picker around
  `QaSkillsSettingsPage`, driven by a `QaBoundSkillApi` built from the console's
  remotes: there is no second editor. The header names the store's owner and
  its absolute path and doubles as the authorization probe — a refusal renders
  as one line and the editor is never mounted. Route `/admin/skills/editor`,
  nav label «Редактор навыков» next to the audience table.

### 48.5 Verification

- `tests/admin/admin-skill-files.test.ts`: refusals for a role without the
  permission, the shared store's path and discovery label, the mark on the
  owner's catalog and its clearing by the owner's save, the audit rows and
  their images, a refused save writing no row, removal into the trash, an
  unknown account, draft validation, and the sidecar sitting beside (not among)
  the skills.
- `tests/client/admin-console/qa-admin-console-skill-files.test.tsx`: the shared catalog, the user
  picker gating a personal store, the owner and path header, the refusal copy
  with no editor, and the nav entry staying out of a reviewer's console.
- `tests/client/settings/qa-skills-page.test.tsx`: the owner sees the mark, and sees none on a
  skill they wrote.
- `tests/client/admin-console/admin-routes.test.ts` and `tests/personal-skills/personal-skills-service.test.ts`: the
  new route round-trips, and discovery reports both roots.

## 49. Expert memory maintenance

### 49.1 Motivation

A domain expert writes its own durable notes, and a weak model writes noise: a
bare acknowledgement, a placeholder, a "nothing was found". Whatever is stored is
injected into every later answer of that domain, so a wrong line keeps producing
wrong answers until a person removes it. Until now the only lever was the
plugin's own settings page, which the QA overlay does not reach: the console is
the surface an operator actually has.

### 49.2 Reach and authorization

- Two permissions, not one: `memory.read` (admin, reviewer) and `memory.manage`
  (admin only). The split is the review workflow — a reviewer is who notices that
  an expert keeps repeating an inaccuracy, and reading is their half of the job;
  what a domain remembers reaches other people's answers, so writing stays with
  the deployment's administrator.
- The console reaches memory through `ctx.get("domainExperts")` resolved per call
  and typed structurally in `src/integration/expert-memory.ts` — no package
  dependency, because a stand that composes no experts must still boot its
  console, and its memory page answers `memory-unavailable` instead.
- The sibling plugin's `@Remote` surface is deliberately **not** called from the
  browser: those methods take no token and check no permission, being written for
  a trusted in-Harness caller. This console answers a browser on a LAN port, so
  it carries the identity and calls the host-plane `memoryAdmin` seam behind
  `QaAdminService.require`.
- Remotes on `qaSurface`: `adminMemoryScopes`, `adminMemoryRecords`,
  `adminMemoryCorrect`, `adminMemoryPublish`, `adminMemoryForget`, `adminMemoryWipe`.
- The plugin's refusals cross as reasons, never as messages:
  `MEMORY_SCOPE_DENIED` → `forbidden`, `MEMORY_RECORD_MISSING` →
  `memory-record-unknown`, `STORAGE_UNAVAILABLE`/`MEMORY_PROVIDER_MISSING` →
  `memory-unavailable`, `TASK_REJECTED` → `invalid-memory`. A memory refusal
  names namespaces and a storage refusal names a database file; neither belongs
  in a browser. A fault with no recognized code is re-thrown untouched, so a
  defect is not dressed up as a deployment state.
- Wiping a namespace confirms the record count the page showed. Memory an expert
  wrote while the operator was reading is not memory they agreed to erase.

### 49.3 The page

`src/client/admin/pages/ExpertMemory.tsx`, nav «Память экспертов» in the
Качество group, route `/admin/memory`. A namespace picker over the experts that
declare memory, a filter over key, text and tags, and the record list newest
first. Editing is inline — the console keeps no modal editors — and covers the
text and the tags only: the key is what the audit trail and the expert's own
`forget` calls address. Rows tick for a bulk delete; a read-only namespace shows
its records with no write control, and a reviewer sees the list without any of
them. Audit rows `memory.corrected`, `memory.deleted`, `memory.wiped` carry the
actor and the record image (`namespace`, `key`, `tags`, `updatedAt`, the head of
the text); a bulk deletion records the keys and the count rather than copying
every page it removed.

A personal record offers «В общую память» to administrators when the memory
backend supports publication. The inline editor shows who can read the copy and
lets the administrator review its text and tags. The server derives the common
namespace from the source and refuses a missing or stale source. The source stays
in place. The first publication adds a `memory.published` audit event with the
actor, source address and published record.

### 49.4 Verification

- `tests/admin/admin-expert-memory.test.ts`: every call refused to a plain
  account, a reviewer reading and writing nothing (the seam is never reached),
  the `memory-unavailable` answer with no experts composed, both images in the
  audit row, the keys-only snapshot of a bulk delete, a wipe whose confirmed
  count moved, and each refusal arriving with its reason.
- `tests/client/admin-console/qa-admin-console-expert-memory.test.tsx`: the list
  over the first expert, the namespace picker, an inline correction and its
  read-back, the save staying dead for an unchanged or blank draft, deletion
  gated by the confirmation, the bulk control appearing only once something is
  ticked, the reviewer's console without a write control, and the empty and
  unavailable copies.
- `tests/client/admin-console/admin-routes.test.ts`: the new route round-trips.
