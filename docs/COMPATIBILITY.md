# Compatibility policy

The workspace builds against DeepSeek Harness `0.2.3-alpha.3`, Cordis
`4.2.0-alpha.2`, Schemastery `3.20.0-alpha.2` and React `19.3.1`. Running
this Harness release requires Node `^24.22.3 || >=26.13.1`. The plugin
workspace uses the pnpm version in its root manifest.

QA Surface uses the new tool registry and the extended LLM provider uses the
new credentials and attachment APIs. Those plugin builds require Harness
`0.2.3-alpha.3` or later in the 0.2 line.

Every publishable plugin carries `compatibility.json`. Its `node` value must
exactly match `package.json#engines.node`, and the repository package-hygiene
gate enforces that relationship together with the DSH range and tested release
list.

New generated plugins use the canonical Node baseline
`^22.19.0 || >=24.0.0`. Existing published packages keep their currently
declared Node 20/22 ranges until maintainers choose whether to preserve tested
Node 20 support or release a coordinated breaking baseline change. Engines are
therefore not normalized package-by-package without a Node-version test matrix
and release decision.

## Catalogs

`pnpm-workspace.yaml` defines two DSH catalogs:

- `catalog:dsh` contains the compatible peer ranges shipped in public package
  manifests. Cordis accepts `~4.0.4 || ~4.1.0 || ~4.2.0-alpha.2`. The shared
  DSH range names the 0.2.1 and 0.2.2 release candidates and 0.2.3 alpha
  explicitly because npm excludes prereleases on another version tuple from
  an ordinary range. Plugins that require specific Harness APIs set their
  own peer floor.
- `catalog:dsh-dev` contains exact versions used by local builds and CI.

`catalog:runtime` is not a DSH catalog: it holds a third-party runtime range that
more than one plugin ships as ordinary `dependencies` because the host provides
no equivalent (currently `zod`), so one edit moves every consumer. Packing
rewrites the catalog back to its range, so the published manifest stays byte
identical. A library only one package needs keeps a literal range in that
manifest — there is nothing to share — and `pnpm deps:check` lists those literals
instead of forbidding them (SPEC §27.12).

Every imported DSH runtime is a `peerDependency`; the matching development copy
is a `devDependency`. Runtime packages must not be placed in ordinary
`dependencies`, because the host must provide a single compatible framework
instance.

## Package matrix

| Package | DSH peers |
| --- | --- |
| `@yadsh/dsh-answer-review-gate` | Cordis, schemastery, LLM |
| `@yadsh/dsh-cas-results` | Cordis, schemastery, tools |
| `@yadsh/dsh-doc-impact` | Cordis, LLM, tools |
| `@yadsh/dsh-decision-tools` | Cordis, schemastery, tools |
| `@yadsh/dsh-documents` | Cordis, schemastery, tools, settings, client settings/plugin-manager/slots, React |
| `@yadsh/dsh-domain-experts` | Cordis, schemastery, agent, session, settings, storage-domain, subagent, tools, gateway, client renderer/settings, Typert protocol, React |
| `@yadsh/dsh-draft-sessions` | Cordis, gateway, api-session-controller, api-workspace-controller, session, client connection/locale/renderer/UI, Typert protocol |
| `@yadsh/dsh-git-readonly` | tools, schemastery |
| `@yadsh/dsh-humanizer` | Cordis, schemastery, tools |
| `@yadsh/dsh-kv-persist` | Cordis, schemastery, LLM |
| `@yadsh/dsh-l10n-overrides` | Cordis, client locale |
| `@yadsh/dsh-jev-compaction` | Cordis, schemastery, LLM, session |
| `@yadsh/dsh-lightrag` | tools, schemastery |
| `@yadsh/dsh-model-safety-gate` | Cordis, schemastery, agent, LLM, session, tools |
| `@yadsh/dsh-llm-provider-extended` | Cordis, schemastery, LLM, credentials/native authorization, attachments, settings, client plugin-manager/renderer/settings/slots, React |
| `@yadsh/dsh-openviking-memory` | Cordis, schemastery, agent, LLM, session, tools, settings, MCP client, skill filesystem, gateway, Typert protocol, React |
| `@yadsh/dsh-plugin-log-ui` | Cordis, schemastery, gateway, client connection/plugin-manager/renderer/settings/slots, settings, Typert protocol, React |
| `@yadsh/dsh-preset-persona-editor` | Cordis, agent presets, system prompt, gateway, client renderer/settings/slots, Typert protocol, React |
| `@yadsh/dsh-prompt-firewall` | Cordis, gateway, client renderer/settings/slots, settings, system prompt, Typert protocol |
| `@yadsh/dsh-qa-browser` | Cordis, schemastery, agent, attachment, gateway, api-session-controller, webserver, tools, client renderer/slots, Typert protocol, React, React DOM |
| `@yadsh/dsh-qa-integrations` | Cordis, schemastery, tools, settings, client plugin-manager/settings, Typert protocol, React |
| `@yadsh/dsh-qa-surface` | Cordis, schemastery, gateway, agent, agent presets, api-session-controller, api-workspace-controller, permissions, session, settings, tools, workspace, webserver, client connection/conversation/chat/renderer/layout/settings/slots/theme, Typert protocol, React |
| `@yadsh/dsh-session-audit` | Cordis, schemastery, home paths, gateway, client conversation/renderer/slots, Typert protocol, React |
| `@yadsh/dsh-session-scope` | filesystem, sandbox, session |
| `@yadsh/dsh-sleev` | Cordis, client locale/plugin-manager/renderer/store/settings/slots, LLM, settings |
| `@yadsh/dsh-tool-offload` | Cordis, schemastery, tools, subagent |
| `@yadsh/dsh-tool-toon` | Cordis, schemastery, tools (`tools/post-execute`) |
| `@yadsh/dsh-ui-repair` | Cordis, schemastery, client plugin-manager/renderer/settings/slots, settings |
| `@yadsh/dsh-user-correction-miner` | Cordis, schemastery, LLM, session, session-query, storage-domain |
| `@yadsh/dsh-web-fetch-authenticated` | Cordis, schemastery, credentials, web, settings, client connection/plugin-manager/renderer/settings/slots, Typert protocol, React |
| `@yadsh/dsh-audit-core` | none |
| `@yadsh/dsh-audit-ui` | React |
| `@yadsh/dsh-plugin-log` | none |
| `@yadsh/dsh-plugin-kit` | Cordis |
| `@yadsh/dsh-plugin-scripts` (private) | none |
| `@yadsh/dsh-test-kit` (private) | Cordis, Vitest |
| `@yadsh/dsh-config` (private) | none |

`@yadsh/dsh-config`, `@yadsh/dsh-plugin-scripts`, and `@yadsh/dsh-test-kit` are
private workspace packages and are not published. The publishable set is exactly
the `release.projects` list in `nx.json`: `plugins/*` plus `plugin-log`,
`plugin-kit`, `audit-core` and `audit-ui`.

## DSH 0.1.5 migration notes

The `0.1.5-rc.2` host dissolved `@deepseek-ai/dsh-client-runtime`: session
state moved to `@deepseek-ai/dsh-api-session-controller`, workspace state to
`@deepseek-ai/dsh-api-workspace-controller`, snapshot stores to
`@deepseek-ai/dsh-client-store`, and the chat transcript to the
`@deepseek-ai/dsh-client-ui-chat` `chat` view snapshot. `IApiClient`,
`RpcError`, and `HostDescriptionSource` are gone — clients use the
`ctx.remote: ClientRemote` Typert face and `RemoteError`/`RemoteFailure`.
Server-side, `dsh-settings` replaced the `installSettingsSection` helper with
`SettingsProvider.installSection`, the session log became format v3
(`session.snapshotEvents()`/`session.surface` instead of `session.events`),
and `dsh-tools` renamed the `code` presentation family to `ptc`. The plugins
no longer run on `0.1.1-rc.2` hosts. Note that the `SettingsProvider.installSection`
contract recorded above is itself removed in `0.1.7-rc.1`, see below.

## DSH 0.1.7-rc migration

`0.1.7-rc.1` and `0.1.7-rc.2` were both investigated, and `0.1.7-rc.2` is the
adopted baseline: the named catalogs moved onto it, and the plugin metadata —
`compatibility.json` ranges and tested releases — follows in the same wave. The
`dsh-settings` rewrite removes `SettingsProvider`, `installSection`,
`ctx.settingsScope` and the `settings.plugin.item` slot, which is the surface 12
plugins register configuration UI on, so the cutover is a redesign rather than a
version bump.
`0.1.7-rc.2` does not change that verdict: the settings subsystem, the slot
registry, the module-loader bundle format, the agent/session event catalog and
the framework tier are all byte-identical between the two release candidates. A
trial bump measured 296 type errors across the same 18 packages at `rc.2`
(288 at `rc.1`), against a green baseline control in the same worktree.

`rc.2` adds three things the `rc.1` map did not foresee: the host now *emits*
`tool-addition`/`tool-removal` content blocks (type-clean, runtime-visible), the
Auto permission preset resolves to `approval: 'ask'` where `dsh-qa-surface`
attests a pinned `'never'`, and durable preset authoring turned out to be deleted
rather than relocated. See
[DSH-0.1.7-MIGRATION.md](DSH-0.1.7-MIGRATION.md) — sections 8–13 — for the
`rc.1 → rc.2` delta, the measured failures, the open owner decisions and the
per-package work breakdown.

## Upgrading from 0.2.1-rc.3

QA, Answer Review, Domain Experts and Tool Offload pass the parent and prompt
directly to `startActivation`. The returned name addresses a child in control
tools. Its Session id still identifies durable history. QA uses the owned
chat transport for event pages and passes the stored image reference when
reading attachment bytes. The extended LLM provider preserves its own failure
codes through `LlmError.fromFailure`.

Upgrade all processes sharing a Session store together. Once the new Harness
records a version 3 subagent catalog, the previous Harness cannot open that
Session. Restoring the old release requires the corresponding pre-upgrade
store. See the [upstream migration guide](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-alpha.3/subagent-names/guide.md).

## Upgrade rules

1. Update peer ranges in `catalog:dsh` and exact CI versions in
   `catalog:dsh-dev` together.
2. Run `pnpm install` to refresh the single root lockfile.
3. Run `pnpm check` (its chain ends with `deps:check`) and
   `pnpm tarball:verify`.
4. Update this matrix and affected plugin READMEs if the supported surface
   changes.
5. Treat a dropped compatible runtime range as a breaking package change.

If a future DSH line needs incompatible code, use feature detection or a new
major package release. Do not widen peer ranges without executing the full
compatibility and packed-install tests.

## Built-in plugin tabs and Host-owned limits

This workspace's configuration cards use the Plugins panel. A card editing its
own Host Config occupies `plugins.row.config`, keyed by
`<package name>#<row id>`; a feature page backed by its own Remote or session
state occupies `plugins.bundle.config`, keyed by package name. The row id remains
the settings namespace, so the move preserves saved values. Row entries render
the body alone and answer `summary` with text; the Host draws their frame and
heading. Display names and descriptions come from the exported
`locale/en.json`, independently of client activation.

The former workspace contributions to the built-in settings tab strip have been
removed. Their label tables and the unused tab-label helper were retired with
them. The old fourteen-character limit and preferred tab order therefore have no
workspace registrations to govern; they must not be restored by bringing the old
registration code back. New configuration cards follow the row contract above.

The Host still publishes the built-in tab extension point for other packages.
Its `0.1.7-rc.2` section limits content width to 760 px and uses a flex tab row with
a 22 px gap; the row supplies neither horizontal scrolling nor wrapping. Long
labels have no no-wrap rule. Moving this workspace's cards removes its
contributions to that overflow, but does not establish that an arbitrary row of
third-party tabs is reachable. A Host change must supply scrolling, wrapping or an
overflow menu and verify keyboard access on a live populated row. Source and CSS
inspection are not a measurement of the last visible tab in a browser.

The remaining Host request is tracked in issue #714. It also asks how a deployment
selects a Russian interface: the pinned Host locale catalog contains `zh` and
`en`, and registering a dictionary does not itself add a language to that
catalog. A plugin must not select a deployment language by calling `addLanguage`
on its own. Until the deployment supplies another language, the exported English
metadata remains the discovery anchor for Plugins rows.

### Configuration card access

On Host `0.2.2-rc.3`, the Plugins entry and panel require the peer's
`pluginManager/listBundles` grant. The table assumes that grant and a successful
inventory read. An unavailable grant removes the entry. An inventory read failure
is a separate error.

| Browser | Managed profile | Profile without management |
| --- | --- | --- |
| Loopback | The panel lists installed bundles and their rows. The settings document action can be offered. | The panel shows management unavailable and has no bundle rows. The settings document action can be offered independently. |
| Non-loopback | The panel lists installed bundles and their rows. The settings document action is absent. | The panel shows management unavailable and has no bundle rows. The settings document action is absent. |

The native Settings entry has its own `settings/describe` grant. Loopback
controls its local document action. For a row that is present, the Config form
gets `writable` from the settings provider and becomes `unavailable` if the
namespace is absent. Render current values when ready and enable edits only
when the form is ready and writable. The Host still authorizes the write.
Choose the seat by what the page edits and keep the row namespace stable.

The source of these conditions is the tagged Host's
[panel registration](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/client/ui-plugin-manager/src/client/index.ts),
[inventory controller](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/client/ui-plugin-manager/src/client/manager-store.ts),
[settings entry and document action](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/client/ui-settings-general/src/client/index.ts)
and [form state](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/client/ui-settings/src/client/config-form.ts).
