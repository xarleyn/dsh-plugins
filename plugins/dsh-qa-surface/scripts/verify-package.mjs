import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QaSurface, { name, resolveConfig } from "../lib/index.js";
import { TYPERT } from "@yadsh/dsh-qa-surface/typert";
import remoteClient from "@yadsh/dsh-qa-surface/remote";
import { verifyPluginCardContract } from "../../../scripts/verify-plugin-card-contract.mjs";

const root = new URL("../", import.meta.url);
const required = [
  "lib/index.js",
  "lib/secure-session.js",
  "lib/lockdown-policy.js",
  "lib/access/model.js",
  "lib/access/role-repository.js",
  "lib/access/capability-catalog.js",
  "lib/access/service.js",
  "lib/access/skill-metadata.js",
  "lib/enforcement/skill-policy.js",
  "lib/enforcement/tool-grants.js",
  "lib/host-route.js",
  "lib/pwa.js",
  "pwa/bootstrap.js",
  "pwa/service-worker.js",
  "pwa/icon-192.png",
  "pwa/icon-512.png",
  "pwa/apple-touch-icon.png",
  "lib/navigation-marker.js",
  "lib/client.js",
  "lib/client.js.map",
  "lib/typert.host.js",
  "lib/typert.remote-client.js",
  "lib/typert.remote-client.d.ts",
  "lib/personal-skills/index.js",
  "lib/personal-skills/service.js",
  "lib/personal-skills/shared-seed.js",
  "lib/personal-skills/provider.js",
  "lib/personal-skills/skill-file.js",
  "lib/personal-skills/skill-format.js",
  "lib/types/index.d.ts",
  "lib/types/client/index.d.ts",
  "lib/client/panels/index.js",
  "lib/types/client/panels/index.d.ts",
  "lib/types/client/panels/contract.d.ts",
  "lib/client/settings-extensions/index.js",
  "lib/types/client/settings-extensions/index.d.ts",
  "lib/types/client/settings-extensions/contract.d.ts",
  "lib/types/client/settings-extensions/user-session.d.ts",
  "scripts/repair-session-events.mjs",
  "scripts/attach-workspace-sessions.mjs",
  "cordis.patch.yml",
  "deploy/qa-lan.patch.yml",
  "compatibility.json",
  "capability-policy.json",
  "README.md",
  "LICENSE",
];

await Promise.all(
  required.map(async (path) => {
    const details = await stat(new URL(path, root));
    assert(details.isFile(), `${path} must be a file`);
  }),
);

assert.equal(name, "qa-surface");
assert.equal(QaSurface.name, "QaSurface");
assert.equal(resolveConfig().route.path, "/qa");

const manifest = JSON.parse(
  await readFile(new URL("package.json", root), "utf8"),
);
assert.equal(manifest.name, "@yadsh/dsh-qa-surface");
assert(
  manifest.files.includes("pwa/*.js") && manifest.files.includes("pwa/*.png"),
);
assert.equal(manifest.bin["qa-accounts"], "./lib/cli.js");
assert.equal(
  manifest.bin["qa-repair-sessions"],
  "./scripts/repair-session-events.mjs",
);
assert.equal(
  manifest.bin["qa-attach-sessions"],
  "./scripts/attach-workspace-sessions.mjs",
);
assert.equal(manifest.exports["./client"].default, "./lib/client.js");
assert.equal(
  manifest.exports["./client/panels"].default,
  "./lib/client/panels/index.js",
);
assert.equal(
  manifest.exports["./client/panels"].types,
  "./lib/types/client/panels/index.d.ts",
);
assert.equal(
  manifest.exports["./client/settings"].default,
  "./lib/client/settings-extensions/index.js",
);
assert.equal(
  manifest.exports["./client/settings"].types,
  "./lib/types/client/settings-extensions/index.d.ts",
);
assert.equal(
  manifest.exports["./remote"].default,
  "./lib/typert.remote-client.js",
);
assert.equal(manifest.exports["./typert"].default, "./lib/typert.host.js");
assert.equal(manifest.dsh.client.platform, "web");
assert.equal(manifest.peerDependencies.react, "^19.3.1");
assert.equal(manifest.peerDependencies["react-dom"], "^19.3.1");
assert(
  manifest.dsh.client.inject.includes("@deepseek-ai/dsh-client-ui-layout"),
);
assert(
  manifest.dsh.client.inject.includes(
    "@deepseek-ai/dsh-api-session-controller",
  ),
);
assert(
  manifest.dsh.client.inject.includes(
    "@deepseek-ai/dsh-client-ui-plugin-manager",
  ),
  "the settings card opens from the plugin's row in the Plugins panel, so its slot contract must arrive in the client inject manifest",
);
assert(
  manifest.dsh.client.inject.includes("@deepseek-ai/dsh-agent-preset-registry"),
);
assert(
  manifest.dsh.client.inject.includes("@deepseek-ai/dsh-client-file-upload"),
  "attached files stage through the upload service, so its bundle must arrive first",
);
assert(!manifest.dsh.client.inject.includes("@deepseek-ai/dsh-client-runtime"));
assert.equal(
  `/plugins/${manifest.name}/client.js`,
  "/plugins/@yadsh/dsh-qa-surface/client.js",
  "scoped client bundle URL must preserve the full package name",
);

const patch = await readFile(new URL("cordis.patch.yml", root), "utf8");
assert.match(patch, /id:\s*dsh-qa-surface/u);
assert.match(patch, /name:\s*"@yadsh\/dsh-qa-surface"/u);

const host = await readFile(new URL("lib/index.js", root), "utf8");
// A reader must be callable by the same wire name and arguments on both faces.
for (const [method, args] of Object.entries({
  readSourceFile: ["sourcePath", "selection"],
  readSourceImage: ["sourcePath", "imagePath"],
  readWorkspaceFile: ["path"],
  readWorkspaceFileChunk: ["path", "offset", "version", "sha256Prefix"],
  previewWorkspaceDocument: ["path", "selection"],
})) {
  const wire = `qaSurface/${method}`;
  const id = `${manifest.name}#${wire}`;
  const hostMethod = TYPERT.invocations.find((entry) => entry.id === id);
  for (const descriptor of [hostMethod, remoteClient.methods[wire]]) {
    assert.equal(descriptor?.id, id, `missing resource reader ${wire}`);
    assert.deepEqual(
      descriptor.parameters.map((param) => param.name),
      ["token", "sessionId", ...args],
      wire,
    );
  }
  assert.equal(typeof QaSurface.prototype[method], "function", wire);
}
assert.match(host, /listWorkspaceFiles/u);
assert.match(host, /"documents"/u);
const admission = await readFile(
  new URL("lib/secure-session.js", root),
  "utf8",
);
const remote = await readFile(
  new URL("lib/typert.remote-client.js", root),
  "utf8",
);
const hostRoute = await readFile(new URL("lib/host-route.js", root), "utf8");
const navigationMarker = await readFile(
  new URL("lib/navigation-marker.js", root),
  "utf8",
);
// Skill routing: what a SKILL.md declares, and what it actually receives.
const skillMetadata = await readFile(
  new URL("lib/access/skill-metadata.js", root),
  "utf8",
);
const toolGrants = await readFile(
  new URL("lib/enforcement/tool-grants.js", root),
  "utf8",
);
// The one place that talks to `tools.restrict()`, for both masking paths.
const lockdown = await readFile(
  new URL("lib/lockdown-policy.js", root),
  "utf8",
);
const accessModel = await readFile(
  new URL("lib/access/model.js", root),
  "utf8",
);
const toolMask = await readFile(
  new URL("lib/enforcement/tool-mask.js", root),
  "utf8",
);
const skillPolicy = await readFile(
  new URL("lib/enforcement/skill-policy.js", root),
  "utf8",
);
const provenanceHost = await readFile(
  new URL("lib/provenance/host-store.js", root),
  "utf8",
);
const provenanceStore = await readFile(
  new URL("lib/provenance/snapshot-store.js", root),
  "utf8",
);
const hostRuntime = `${host}\n${provenanceHost}\n${provenanceStore}`;
assert.match(host, /webServer/u);
assert.doesNotMatch(hostRuntime, /KNOWN_SESSION_EVENT_TYPES/u);
assert.doesNotMatch(hostRuntime, /\.append\(["']qa\/sources/u);
// Durable provenance is plugin-owned and sharded one file per chat, so a turn
// rewrites its own chat's history and nothing else. Empty completed turns are
// stored as turn numbers, and every shard is bounded.
assert.match(provenanceStore, /qa-sources/u);
assert.match(provenanceStore, /emptyTurns/u);
assert.match(provenanceStore, /maxTurnsPerSession/u);
assert.match(provenanceStore, /refusing to overwrite/u);
assert.match(`${hostRoute}\n${navigationMarker}`, /__dsh_qa_route/u);
assert.doesNotMatch(`${host}\n${hostRoute}`, /registerFallback/u);
assert.match(admission, /permissionPresets\.set/u);
assert.match(admission, /agentPresets\.composedPreset/u);
// The mask helper is the only caller of the registry restriction, and it names
// the inheritable subset of an allow-list.
assert.match(toolMask, /tools\.restrict\(\{/u);
assert.match(toolMask, /filter\(\(name\) => !agentLocal\.has\(name\)\)/u);
assert.match(admission, /\.tools\.guard/u);
assert.match(admission, /qaToolPolicyPlan/u);
// The account-free path masks the agent through the mask helper, which admits
// the names the scope inherits — a preset's own tool rows are inherited, so a
// mask that named only the global layer used to hide them — and leaves out the
// names the QA catalog registers on the agent, which no restriction can name.
assert.match(admission, /installInheritableMask/u);
assert.match(admission, /lockdown\.tool-mask-incomplete/u);
// The sources fallback names this plugin's own reporter, so the policy may only
// carry it where the deployment mounts it: elsewhere the fallback is what gives
// way, not the chat.
assert.match(admission, /sources\.report-tool-unmounted/u);
assert.match(admission, /reportToolMissing/u);
// The proof carries the deployment's pinned list; a subrole's narrower list is
// a session fact the browser reads elsewhere, not the config it compares this
// proof against.
assert.match(admission, /toolAllowList:\s*lockdown\.toolPolicy\.allow/u);
assert.match(admission, /installQaSkillPolicy/u);
// The capability policy owns the scoped restriction, so activating a skill can
// widen the toolset; the guard reads the same live set.
assert.match(admission, /createGrants/u);
assert.match(admission, /effectiveTools\(\)/u);
// A scoped restriction and a scoped guard cover the scope that owns them and
// its descendants only, and a delegated child is composed from the preset
// rather than from the parent agent — so the conversation carries a ceiling of
// its own, inherited by every child session and enforced for every agent.
assert.match(admission, /qaCeilingDenial/u);
assert.match(admission, /this\.ceilings\.set/u);
assert.match(admission, /parentSession/u);
assert.match(lockdown, /qaCeilingDenial/u);
// A denial beats every grant, the deployment's pinned tools included: it is the
// only way an administrator withdraws a name the profile hands to everyone,
// and it narrows the ceiling a skill may grant against.
assert.match(accessModel, /tools\.deny/u);
assert.match(accessModel, /denied\.has\(name\)/u);
assert.doesNotMatch(admission, /\.tools\.presentAs\("native"\)/u);
assert.match(admission, /existing non-QA session cannot be adopted/u);
assert.match(remote, /qaSurface\/secureSession/u);
assert.match(remote, /qaSurface\/describe/u);
// The queue read the browser takes before a send, so a browser cannot be the
// one deciding how busy the stand is.
assert.match(remote, /qaSurface\/queueStatus/u);
for (const method of [
  "accessCurrent",
  "accessSession",
  "accessAdminSnapshot",
  "accessCreateSubrole",
  "accessUpdateSubrole",
  "accessDeleteSubrole",
  "accessUpdateCommon",
  "accessUpdateAssignment",
  "accessUpdateSkillOverride",
  "accessSkillActivations",
]) {
  assert.match(remote, new RegExp(`qaSurface/${method}`, "u"));
}
// Skill routing metadata is read from the skill file and never rewritten.
assert.match(skillMetadata, /"qa-surface"/u);
assert.match(skillMetadata, /unknown subrole/u);
assert.match(skillMetadata, /audience lists no known subrole/u);
assert.match(skillMetadata, /unsupported qa-surface metadata version/u);
assert.doesNotMatch(skillMetadata, /writeFileSync|SKILL\.md/u);
// A grant intersects the role ceiling and is reported when it cannot be given.
// Every restriction this class installs goes through the mask helper: it leaves
// out the names the agent registers for itself and gives up whatever else the
// registry refuses, so no single entry can refuse the whole call.
assert.match(toolGrants, /installInheritableMask/u);
assert.match(toolGrants, /skill\.tool-mask-incomplete/u);
assert.match(toolGrants, /effectiveTools/u);
assert.match(toolGrants, /cannot be activated because required tool/u);
assert.match(toolGrants, /Unavailable required tools/u);
// No skill activation may be recorded as a custom session event: an unknown
// event type makes the session log unreadable for every consumer.
assert.doesNotMatch(
  `${toolGrants}\n${skillMetadata}`,
  /session\.append|\.append\(/u,
);
// Both activation paths — the model's `skill` call and a typed `/name` — end
// in the same grant, and the gesture listener must run outermost to still be
// able to withdraw an injection the standard consumer appended.
assert.match(skillPolicy, /agent\/pre-step/u);
assert.match(skillPolicy, /prepend:\s*true/u);
assert.match(skillPolicy, /skill-invocation/u);
assert.match(skillPolicy, /grants\.activate/u);
assert.match(skillPolicy, /SKILL_NOT_AVAILABLE/u);
// Personal skills ride the same namespace: the browser names a skill, and the
// account token behind the call decides which storage that name resolves in.
for (const method of [
  "skillsList",
  "skillsGet",
  "skillsCreate",
  "skillsUpdate",
  "skillsRemove",
  "skillsTools",
  "skillsValidate",
]) {
  assert.match(remote, new RegExp(`qaSurface/${method}`, "u"));
}
// The provider itself lives in its own module: the Host service registers it
// through `ctx.inject`, so the entry only wires it.
const skillsHost = await readFile(
  new URL("lib/personal-skills/host.js", root),
  "utf8",
);
const skillsProvider = await readFile(
  new URL("lib/personal-skills/provider.js", root),
  "utf8",
);
const skillsService = await readFile(
  new URL("lib/personal-skills/service.js", root),
  "utf8",
);
const skillsFile = await readFile(
  new URL("lib/personal-skills/skill-file.js", root),
  "utf8",
);
assert.match(skillsHost, /registerProvider/u);
assert.match(skillsHost, /\.inject\(\["skills"\]/u);
assert.match(skillsProvider, /qa-user-skills/u);
assert.match(skillsProvider, /kind:\s*"directory"/u);
// Storage boundary: the account's own directory, a rename-based write, and a
// revision the caller has to echo back.
assert.match(skillsService, /prepareQaUserWorkspace/u);
assert.match(skillsService, /renameSync/u);
assert.match(skillsService, /skill-conflict/u);
assert.match(skillsService, /skills-trash|\.trash/u);
assert.match(skillsFile, /disable-model-invocation/u);
assert.match(skillsFile, /allowed-tools/u);
assert.doesNotMatch(skillsFile, /require\(/u);

const repair = await readFile(
  new URL("scripts/repair-session-events.mjs", root),
  "utf8",
);
assert.match(repair, /safety-gate\/warn/u);
assert.match(repair, /qa\/sources/u);
assert.match(repair, /ignorable/u);
assert.match(repair, /pre-plugin-event-repair\.bak/u);

const attach = await readFile(
  new URL("scripts/attach-workspace-sessions.mjs", root),
  "utf8",
);
assert.match(attach, /storages/u);
assert.match(attach, /workspace\.json/u);
assert.match(attach, /pre-workspace-attach\.bak/u);
assert.match(attach, /realpathSync/u);
assert.match(attach, /isBelow/u);
assert.match(attach, /--write/u);
assert.doesNotMatch(attach, /require\(/u);

const client = await readFile(new URL("lib/client.js", root), "utf8");
// Parse executable calls so type imports in dependency JSDoc do not count.
// The repository tooling retains the compiler API; the plugin's TypeScript 7
// compiler does not expose that API.
const ts = createRequire(new URL("../../../package.json", import.meta.url))(
  "typescript",
);
const clientSyntax = ts.createSourceFile(
  "client.js",
  client,
  ts.ScriptTarget.Latest,
  false,
  ts.ScriptKind.JS,
);
function verifyNoRelativeChunks(node) {
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))
  ) {
    const specifier = node.arguments[0];
    if (specifier && ts.isStringLiteralLike(specifier)) {
      assert(
        !specifier.text.startsWith("./") && !specifier.text.startsWith("../"),
        `client bundle must inline relative dependency ${specifier.text}`,
      );
    }
  }
  ts.forEachChild(node, verifyNoRelativeChunks);
}
verifyNoRelativeChunks(clientSyntax);
const escapedVersion = manifest.version.replace(/[.*?^${}()|[\]\\]/gu, "\\$&");
// The bundle ships minified, and the minifier normalizes string quoting, so
// identity assertions stay quote-agnostic while still pinning the exact names.
assert.match(
  client,
  /__ModuleLoader__\.load\(\{\s*id:\s*["'`]@yadsh\/dsh-qa-surface/u,
);
assert.doesNotMatch(
  client,
  /require\s*\(\s*["']\.[^"']+["']\s*\)/u,
  "client bundle must be self-contained because DSH does not materialize relative runtime chunks",
);
assert.match(
  client,
  new RegExp(`const QA_VERSION\\s*=\\s*["'\`]${escapedVersion}["'\`]`, "u"),
  "client bundle must embed the package version",
);
assert.doesNotMatch(client, /__DSH_QA_VERSION__/u);
assert.match(client, /shell\.overlay/u);
assert.match(client, /qaSurfacePanels/u);
assert.match(client, /qa\.surface\.panel/u);
assert.match(client, /dsh-qa-extension-panel/u);
assert.match(client, /dsh-qa-panel-launcher/u);
assert.doesNotMatch(client, /playwright|BrowserPanel|browser process/u);
assert.match(client, /id:\s*["'`]dsh-qa-surface["'`]/u);
assert.match(client, /settings\.onboarding/u);
assert.match(client, /["'`]welcome-notice["'`]/u);
assert.match(client, /priority:\s*-1e3|priority:\s*-1000/u);
assert.match(client, /Перед началом тестирования/u);
assert.match(client, /Как работать с агентом/u);
assert.match(client, /Ознакомился и все понял/u);
// A question the stand has no room for is answered with the queue dialog, and
// the dialog has to say where the question is: a visitor who cannot tell asks
// it twice, which is the load the ceiling exists to prevent.
assert.match(client, /Подождите в очереди/u);
assert.match(client, /не отправлен и остался в поле ввода/u);
// The dialog counts occupied places, never a queue of people ahead: the load it
// reads includes this visitor's own turns, so "перед вами" would invent a
// position the stand cannot attribute.
assert.match(client, /все его места заняты: в работе/u);
assert.doesNotMatch(client, /заняты: перед вами/u);
// Own BEM block: `dsh-qa-queue*` belongs to the strip of messages waiting inside
// one chat, and these two features must not share a block name in the bundle.
assert.match(client, /\.dsh-qa-request-queue__notice\{/u);
assert.doesNotMatch(client, /\.dsh-qa-queue__notice\{/u);
assert.match(client, /maxActiveRequests/u);
assert.match(client, /2026-10-11\.1/u);
assert.match(client, /usageGuideMarkdown/u);
assert.match(client, /dsh-qa-onboarding/u);
assert.match(client, /require\("react-dom"\)/u);
assert.match(client, /\.prompt\(/u);
assert.match(client, /\.cancel\(/u);
assert.match(client, /\.create\(/u);
assert.match(client, /secureSession/u);
assert.match(client, /\/qa\/admin/u);
assert.match(client, /dsh-qa-role-selector/u);
assert.match(client, /qa-admin-preview-exit/u);
assert.doesNotMatch(client, /ПРОСМОТР АДМИНИСТРАТОРА/u);
assert.match(client, /Общие возможности/u);
assert.match(client, /Фактический доступ/u);
assert.match(client, /Всегда доступны/u);
assert.match(client, /Доступны через навыки/u);
assert.match(client, /Объявлено навыком/u);
assert.match(client, /accessUpdateSkillOverride/u);
assert.match(client, /accessSkillActivations/u);
assert.match(client, /Заблокирован/u);
assert.match(client, /Настройки помощника недоступны\./u);
assert.match(client, /dsh-qa-surface:v1|:v1:/u);
assert.match(client, /dsh-qa-sidebar/u);
assert.match(client, /dsh-qa-width-handle/u);
assert.match(client, /:content-width/u);
assert.match(client, /История чатов/u);
assert.match(client, /policy attestation failed \(reason:/u);
assert.match(client, /data-dsh-qa-surface|dshQaSurface/u);
assert.match(client, /position:fixed;inset:0/u);
assert.match(client, /--dsw-specific-bubble/u);
assert.match(client, /--dsw-specific-input-major/u);
assert.match(client, /--dsh-qa-bleed/u);
assert.match(client, /--dsh-qa-brand/u);
// Assistant Markdown is rendered by this plugin's own grammar: the bundle must
// carry the fenced-code card (banner, copy button, token hooks) and keep its
// colors on the host theme's shiki token variables, so a code block here and
// one in DSH's own transcript stay one palette in either theme. A Markdown or
// highlighting engine would cost the self-contained client megabytes.
assert.match(client, /dsh-qa-md-code__banner/u);
assert.match(client, /dsh-qa-md-code__lang/u);
assert.match(client, /dsh-qa-md-tok/u);
assert.match(client, /Копировать/u);
assert.match(client, /--shiki-token-keyword/u);
assert.match(client, /--dsw-font-markdown-base-font-size/u);
assert.doesNotMatch(
  client,
  /micromark|mdast|react-markdown|@shikijs/u,
  "the self-contained client must not bundle a Markdown or highlighting engine",
);
// TeX math renders through the bundled KaTeX copy (a rendering library, not a
// Markdown engine), self-contained the way the highlighter is: the stylesheet
// and its woff2 fonts travel as data URIs, so math looks right on any Host.
assert.match(client, /dsh-qa-md-math/u);
assert.match(client, /katex-display/u);
assert.match(client, /data:font\/woff2;base64,/u);
assert.match(client, /dsh-qa-md-footnotes/u);
assert.match(client, /dsh-qa-md-fn-ref/u);
assert.match(client, /#3D9E9A/u);
assert.match(client, /--dsh-qa-accent-contrast/u);
assert.match(client, /TTFT/u);
assert.match(client, /dsh-qa-message__meta/u);
assert.match(client, /Нравится/u);
assert.match(client, /dsh-qa-variants/u);
assert.match(client, /Перегенерируй/u);
assert.match(client, /dsh-qa-sources/u);
assert.match(client, /Источники/u);
assert.match(client, /dsh-qa-panel__tab/u);
assert.match(client, /dsh-qa-sourcespanel/u);
assert.match(client, /Все источники/u);
assert.match(client, /dsh-qa-files__items/u);
assert.match(client, /Файлы/u);
assert.match(client, /В этом чате нет вложений\./u);
assert.match(client, /dsh-qa-files__workspace/u);
assert.match(client, /Рабочий каталог/u);
assert.match(client, /dsh-qa-ws__entry/u);
assert.match(client, /Скачать/u);
assert.match(client, /Файл не читается как текст/u);
assert.match(client, /Развернуть файл/u);
assert.match(client, /dsh-qa-ws__pdf/u);
assert.match(client, /Готовлю предпросмотр/u);
assert.match(client, /dsh-qa-modal__panel--document/u);
assert.match(client, /dsh-qa-composer__images/u);
assert.match(client, /dsh-qa-message__images/u);
assert.match(client, /dsh-qa-composer__files/u);
assert.match(client, /dsh-qa-message__files/u);
assert.match(client, /dsh-qa-file__badge/u);
assert.match(client, /Прикрепить файл/u);
assert.match(client, /Вставленный текст/u);
assert.match(client, /Вложения недоступны на этом сервере\./u);
assert.match(client, /"fileUpload"|fileUpload/u);
assert.match(client, /mediaType/u);
assert.match(client, /dsh-qa-sourcedetail/u);
assert.match(client, /Открыть/u);
assert.match(client, /dsh-qa-footer__disclaimer/u);
assert.match(client, /используются для улучшения качества ответов/u);
assert.match(client, /Субагент/u);
assert.match(client, /dsh-qa-agents/u);
assert.match(client, /dsh-qa-agentview/u);
assert.match(client, /started subagent/u);
assert.match(client, /Скопировать сообщение/u);
assert.doesNotMatch(client, /Enter: отправить/u);
assert.match(client, /qa-composer-context/u);
assert.match(client, /qa-composer-settings-trigger/u);
assert.match(client, /qa-composer-settings-menu/u);
assert.doesNotMatch(client, /qa-model-selector-input|qa-code-source-picker/u);
assert.match(client, /Скребу по сусекам/u);
assert.match(client, /dsh-qa-quick-questions/u);
assert.doesNotMatch(client, /@deepseek-ai\/schemastery/u);
assert.doesNotMatch(client, /dangerouslySetInnerHTML/u);
assert.doesNotMatch(client, /chat\/completions|api\.openai\.com/u);
assert.doesNotMatch(client, /toolResult\.content/u);
assert.doesNotMatch(client, /\.command\(/u);
assert.doesNotMatch(client, /\.rename\(/u);
assert.doesNotMatch(client, /sessions\.delete|deleteSession/u);
// The DSH module loader has no Node builtins and no YAML: the browser half of
// the skill format must stay free of both, or the whole surface fails to
// mount the moment a dependency reaches for `process`.
for (const builtin of ["process", "buffer", "node:fs", "node:path"]) {
  for (const quote of ['"', "'"]) {
    assert(
      !client.includes(`require(${quote}${builtin}${quote})`),
      `client bundle must not require ${builtin}`,
    );
  }
}
assert.doesNotMatch(client, /node_modules\/yaml/u, "yaml stays on the Host");

// The settings card (AGENTS.md card-shell contract). The seat is read off this
// bundle by the contract, and it is the Plugins panel row, so the contract held
// here is the host-chrome half: no shell classes, no chevron of ours, and every
// focus ring built from the Host's `--dsw-focus-ring-*` token pair.
verifyPluginCardContract(client, {
  legacyPatterns: [/dsh-plugin-card\s*\*/u, /\.qa-panel\b/u],
});
// The shared contract picks which half of itself applies from the seat named at
// the registration, so the pin is the registration's own text rather than the
// bare slot name — a comment or a leftover constant would answer the latter.
assert.match(client, /name:\s*["'`]plugins\.row\.config["'`]/u);
// The seat key is `<package name>#<row id>`, and a key that drifts from that
// pair says nothing when it fails: the row keeps its place on the page and
// never gains the control that opens the card. So the bundle carries the join.
assert.match(client, /@yadsh\/dsh-qa-surface#/u);
// One render site: the card must not register a second time on the tab seat of the
// Plugins settings section, or it shows twice. The registration is what fails, the
// way the shared contract reads a seat — esbuild carries `src/` comments into this
// bundle, and a sentence about the seat this card left is prose, not a second seat.
assert.doesNotMatch(
  client,
  /\bname:\s*["']settings\.plugins\.tab["']|\b(?:const|let|var)\s+[\w$]+\s*=\s*["']settings\.plugins\.tab["']/u,
);
// The row's one-liner is this entry's answer for the `summary` view, and the host
// paints the same paragraph from the manifest's `description`. Read from there
// rather than repeated here: a manifest edit must move this sentence with it, and
// only the bundle would have gone stale.
assert.ok(
  typeof manifest.description === "string" && manifest.description.length > 0,
  "the row's summary is the manifest description, so the manifest must declare one",
);
assert.ok(
  client.includes(manifest.description),
  "client bundle must carry the row's one-liner equal to the manifest description",
);
// The heading and the expand control belong to the page, so the bundle carries
// neither of their halves any more — a surviving label here means the shell
// came back inside the Host's card.
assert.doesNotMatch(client, /настройки: Помощник QA/u);
assert.match(client, /qa-card-body/u);
assert.match(client, /qa-card-notice/u);
// The sources section carries the reported-source validation switch, so a
// deployment can test a provider that reports facts instead of documents.
assert.match(client, /Проверять источники из отчёта/u);
assert.match(client, /registerSettingsCard|slots\.register/u);

// The palette choice the surface carries itself: the Host's own Appearance row
// lives in settings the overlay suppresses, so `/qa` ships the three
// preferences and writes the two fields the Host token sheet selects on. All
// three labels have to survive bundling — a missing one leaves a theme
// unreachable. The Host publishes its preference nowhere in the DOM, so a
// marker attribute here would be a private invention the Host never reads and
// never writes; reading the booted palette goes through the dark attribute.
assert.match(client, /dsh-qa-theme__option/u);
assert.match(client, /Тема оформления/u);
for (const label of [/Светлая тема/u, /Тёмная тема/u, /Системная тема/u]) {
  assert.match(
    client,
    label,
    `the palette control must keep offering ${label}`,
  );
}
assert.match(client, /data-ds-dark-theme/u);
assert.doesNotMatch(client, /data-ds-theme-source/u);
// A `--dsw-alias-*` name the Host's token sheet never declares is not an error:
// the browser drops that one declaration at computed-value time and writes
// nothing to the console, so the whole failure would be a pressed theme cube
// with no pressed look — no DOM assertion catches that. Pin the selected state
// to the pairing this bundle already ships for `aria-pressed` elsewhere, and
// keep the name that reached review out of the surface.
assert.match(
  client,
  /\.dsh-qa-theme__option\[aria-pressed="true"\]\{background:var\(--dsw-alias-bg-layer-1\)/u,
);
assert.doesNotMatch(client, /--dsw-alias-interactive-bg-active/u);

// The settings dialog: one shell for the profile, the general page and the
// skills editor, with the legacy profile classes gone.
assert.match(client, /dsh-qa-modal__panel--settings/u);
assert.match(client, /dsh-qa-settings__nav/u);
assert.match(client, /role:\s*["'`]tablist["'`]/u);
assert.match(client, /Открыть настройки/u);
assert.doesNotMatch(client, /dsh-qa-profile/u);
assert.doesNotMatch(client, /Открыть профиль/u);
assert.match(client, /У вас пока нет навыков\./u);
assert.match(client, /Принести первый навык|Создать первый навык/u);
assert.match(client, /dsh-qa-settings__row-button/u);
assert.match(client, /dsh-qa-toolpicker/u);
assert.match(client, /Недоступные в этой конфигурации/u);
assert.match(
  client,
  /Они не предоставляют дополнительных разрешений\./u,
  "the tool list must state that it grants nothing",
);
assert.match(client, /Предпросмотр SKILL\.md/u);
assert.match(client, /disable-model-invocation|whenToUse/u);
assert.match(client, /Перезагрузить текущую версию/u);
assert.match(client, /Его можно будет восстановить вручную из корзины\./u);
assert.match(client, /Сохраняемые поля frontmatter/u);
assert.match(client, /dsh-qa-settings__code/u);

const capabilityPolicy = JSON.parse(
  await readFile(new URL("capability-policy.json", root), "utf8"),
);
assert.equal(capabilityPolicy.version, 1);
assert.deepEqual(
  capabilityPolicy.tools.map((entry) => entry.name),
  resolveConfig().lockdown.toolPolicy.allow,
  "every default allow-listed tool must have a reviewed capability entry",
);

// Each bin must run when a package manager launches it the way it launches
// everything else: through a `node_modules/.bin` link, whose path never equals
// the linked file's realpath. An entry guard that compares the paths as spelled
// executes the module body without ever calling `main`, which the operator sees
// as an empty success — no output, exit 0 — so the launch is checked here, where
// it fails the pack instead of the deployment.
const binLaunches = [
  {
    bin: "qa-accounts",
    file: "lib/cli.js",
    argv: ["--help"],
    pattern: /^Usage:/u,
  },
  {
    bin: "qa-accounts",
    file: "lib/cli.js",
    // `--help` never opens the database: probe a command that does, the way the
    // kit's own hint line does.
    argv: (db) => ["--file", db, "list"],
    pattern: /^no accounts yet/u,
  },
  {
    bin: "qa-repair-sessions",
    file: "scripts/repair-session-events.mjs",
    argv: ["--help"],
    pattern: /^Usage: qa-repair-sessions/u,
  },
  {
    bin: "qa-attach-sessions",
    file: "scripts/attach-workspace-sessions.mjs",
    argv: ["--help"],
    pattern: /^Usage: qa-attach-sessions/u,
  },
];
const dbDir = await mkdtemp(path.join(tmpdir(), "qa-bin-db-"));
const unlinked = [];
for (const launch of binLaunches) {
  const target = fileURLToPath(new URL(launch.file, root));
  // The kit hands the link to the kernel, not to node: the shebang is what makes
  // a bare `qa-accounts list` reach node at all.
  assert.match(
    await readFile(target, "utf8"),
    /^#!\/usr\/bin\/env node/u,
    `${launch.bin} must carry a node shebang to run from PATH`,
  );
  const argv =
    typeof launch.argv === "function"
      ? launch.argv(path.join(dbDir, "qa-accounts.db"))
      : launch.argv;
  const dir = await mkdtemp(path.join(tmpdir(), "qa-bin-"));
  const link = path.join(dir, launch.bin);
  let started;
  try {
    await symlink(target, link);
    started = spawnSync(process.execPath, [link, ...argv], {
      encoding: "utf8",
    });
  } catch (error) {
    unlinked.push(`${launch.bin} (${error.code ?? error.message})`);
    continue;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  assert.equal(
    started.status,
    0,
    `${launch.bin} through .bin exited ${String(started.status)}: ${String(started.stderr ?? started.error ?? "")}`,
  );
  assert.match(
    started.stdout,
    launch.pattern,
    `${launch.bin} through .bin printed nothing for ${argv.join(" ")}`,
  );
}
await rm(dbDir, { recursive: true, force: true });

console.log(
  unlinked.length === 0
    ? "verify-package: all gates passed"
    : `verify-package: all gates passed, except the .bin launches this filesystem refused: ${unlinked.join(", ")}`,
);
