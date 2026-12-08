import type { RemoteResult } from "@deepseek-ai/dsh-typert-protocol";
import type { CredentialHelp } from "@yadsh/dsh-plugin-kit";
import type { QaUserSettingsSectionProps } from "@yadsh/dsh-qa-surface/client/settings";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CapabilityServiceState,
  CredentialSource,
  IntegrationCapability,
  IntegrationServiceBoundary,
  IntegrationSummary,
  PolicyPatch,
} from "../types.js";
import { dateTime, failureCopy } from "./copy.js";
import { kebabSegment } from "./operator-controls.js";

/**
 * What every provider card receives: the account token, plus the credential help
 * this deployment declared for the provider. The help is metadata — a card
 * renders it or renders nothing, and the credential field behaves the same
 * either way.
 */
export interface ProviderCardProps extends QaUserSettingsSectionProps {
  readonly help?: CredentialHelp | null;
}

/**
 * The skeleton the provider cards share: the failure banner, the status head,
 * the connected summary, the save/test/patch/disconnect flows, the managed
 * credential block, the capability switches and the replace/disconnect
 * confirmations. A provider supplies its copy, its load sequence, its credential
 * form and how its instances map to a deployment credential.
 */
export interface ProviderCardState<Extra> {
  readonly token: string;
  readonly busy: boolean;
  readonly summary: IntegrationSummary | undefined;
  readonly connected: boolean;
  readonly showCredential: boolean;
  readonly credential: string;
  readonly extra: Extra;
  /** Managed credential offered by the selected instance, or null. */
  readonly service: { readonly label: string } | null;
  /**
   * The zone every test hook of this card is named from, so a provider section
   * labels its own knobs the same way the skeleton labels theirs.
   */
  readonly testIdZone: string;
  /** Whether the connect form asks for that credential instead of a token. */
  readonly useService: boolean;
  setUseService(value: boolean): void;
  setCredential(value: string): void;
  /** Clear the form and leave replace mode. */
  cancelCredential(): void;
  save(): void;
  test(): void;
  patch(capability: IntegrationCapability, allowed: boolean): void;
  /** Move the connected binding onto the other credential source. */
  switchSource(source: CredentialSource): void;
  /** Store what this binding narrows the profile's allowlist to. */
  saveBoundary(selection: IntegrationServiceBoundary | null): void;
  setConfirmDisconnect(value: boolean): void;
  disconnect(): void;
  fail(cause: unknown): void;
  accept(result: RemoteResult<IntegrationSummary>): boolean;
}

/** Everything a provider's load sequence may touch. */
export interface ProviderCardLoad<Extra> {
  readonly token: string;
  readonly extra: Extra;
  accept(result: RemoteResult<IntegrationSummary>): boolean;
  fail(cause: unknown): void;
}

/** The remote calls every provider card makes on the shared skeleton. */
export interface ProviderCardCalls<Extra> {
  save(
    token: string,
    credential: string,
    extra: Extra,
    options: { readonly useServiceCredential: boolean },
  ): Promise<RemoteResult<IntegrationSummary>>;
  test(token: string): Promise<RemoteResult<IntegrationSummary>>;
  patch(
    token: string,
    patch: PolicyPatch,
  ): Promise<RemoteResult<IntegrationSummary>>;
  disconnect(token: string): Promise<RemoteResult<boolean>>;
  /** Present on the providers a deployment may manage a credential for. */
  setSource?(
    token: string,
    source: CredentialSource,
  ): Promise<RemoteResult<IntegrationSummary>>;
  setBoundary?(
    token: string,
    selection: IntegrationServiceBoundary | null,
  ): Promise<RemoteResult<IntegrationSummary>>;
}

export interface ProviderCardSpec<Extra> {
  /**
   * The provider key the Host declares. It names the test hooks of this card,
   * so a new provider inherits them instead of naming them again.
   */
  readonly provider: string;
  readonly title: string;
  /** Portal line while nothing is connected. */
  readonly portalFallback: string;
  /** Connected-account line when upstream reports no name. */
  readonly accountFallback: string;
  readonly errorCopy: Readonly<Record<string, string>>;
  /** Muted per-capability note when the token lacks the scope. */
  readonly notGrantedText: string;
  /** Disabled capability rows the provider does not offer yet. */
  readonly futurePermissions: readonly string[];
  useExtra(): Extra;
  load(load: ProviderCardLoad<Extra>): Promise<void>;
  readonly calls: ProviderCardCalls<Extra>;
  credentialSection(
    state: ProviderCardState<Extra>,
    help: CredentialHelp | null,
  ): ReactNode;
  /** Muted note under the head, or null when this provider shows none. */
  readonly notConfiguredHint?: (
    state: ProviderCardState<Extra>,
  ) => ReactNode | null;
  /** Managed credential of the instance the form currently selects. */
  readonly serviceBinding?: (extra: Extra) => { readonly label: string } | null;
  /**
   * Whether a new connection starts on the managed credential. Read from the
   * deployment, so the default the form shows is the one the host will apply.
   */
  readonly serviceDefault?: (token: string) => Promise<boolean>;
}

/** Why a capability row is unavailable while a managed credential is in use. */
const SERVICE_REASON: Readonly<Record<CapabilityServiceState, string>> =
  Object.freeze({
    available: "Доступно",
    partial: "Доступно частично: часть операций запрещена",
    sensitive: "Требуется личный аккаунт",
    unavailable: "Недоступно с сервисным токеном",
  });

/**
 * The managed-credential block of a connect form: one checkbox, what the mode
 * does and does not give, and — while the mode is on — the action that names
 * the other way to connect. Rendered by the providers a deployment may manage a
 * credential for, using the instance the form selected.
 */
export function serviceConnectOption<Extra>(
  state: ProviderCardState<Extra>,
): ReactNode {
  if (state.service === null) return null;
  const zone = state.testIdZone;
  return (
    <div
      className="dsh-qa-integrations__section"
      data-testid={`${zone}-service-option`}
    >
      <label className="dsh-qa-integrations__check">
        <input
          type="checkbox"
          data-testid={`${zone}-service-option-toggle`}
          checked={state.useService}
          disabled={state.busy}
          onChange={(event) => state.setUseService(event.currentTarget.checked)}
        />
        Использовать сервисный токен
      </label>
      <p
        className="dsh-qa-integrations__hint"
        data-testid={`${zone}-service-option-hint`}
      >
        {state.useService
          ? `Сервисный аккаунт: ${state.service.label}. Токен создавать не нужно; сервисный режим даёт только безопасное чтение — изменения, секреты и чувствительные данные недоступны.`
          : "Подключение под вашим личным аккаунтом: доступны все возможности, которые разрешает ваш токен."}
      </p>
      {state.useService ? (
        // The managed credential is the default, so the personal field this
        // checkbox hides is otherwise reachable only by guessing that an
        // unchecked box is how one opts out.
        <div className="dsh-qa-integrations__actions">
          <button
            className="dsh-qa-integrations__button"
            type="button"
            data-testid={`${zone}-service-option-personal`}
            disabled={state.busy}
            onClick={() => state.setUseService(false)}
          >
            Ввести свой токен
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function createProviderCard<Extra>(spec: ProviderCardSpec<Extra>) {
  // The provider key is the test id zone: one zone per card, the blocks inside
  // it named by what they hold, so a test reaches a knob without reading the
  // Russian caption that describes it. The `provider-card-` segment keeps these
  // hooks apart from the operator card's sections, which own
  // `qa-integrations-<provider>`.
  const zone = `qa-integrations-provider-card-${spec.provider}`;
  return function ProviderCard({ token, help }: ProviderCardProps) {
    const [summary, setSummary] = useState<IntegrationSummary>();
    const [credential, setCredential] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [replace, setReplace] = useState(false);
    const [confirmDisconnect, setConfirmDisconnect] = useState(false);
    // Tri-state: the deployment default applies until the user says otherwise,
    // so clearing the checkbox really returns to the personal form on a
    // deployment whose default is the managed credential.
    const [serviceChoice, setServiceChoice] = useState<boolean | null>(null);
    const [serviceDefault, setServiceDefault] = useState(false);
    const [editingBoundary, setEditingBoundary] =
      useState<IntegrationServiceBoundary | null>(null);
    const extra = spec.useExtra();

    const fail = useCallback((cause: unknown) => {
      setError(failureCopy(spec.errorCopy, cause));
    }, []);

    const accept = useCallback(
      (result: RemoteResult<IntegrationSummary>) => {
        if (result.ok) {
          setSummary(result.value);
          setError(null);
          return true;
        }
        fail(result.error);
        return false;
      },
      [fail],
    );

    // The load sequence reads provider-specific setters, which keep a stable
    // identity, but the object around them changes every render — route the
    // sequence through a ref so the effect below fires once per token.
    const extraRef = useRef(extra);
    extraRef.current = extra;

    const load = useCallback(async () => {
      try {
        if (spec.serviceDefault !== undefined) {
          try {
            setServiceDefault(await spec.serviceDefault(token));
          } catch {
            // A deployment that cannot report the flag simply offers personal
            // mode; the checkbox stays available and off.
            setServiceDefault(false);
          }
        }
        await spec.load({
          token,
          extra: extraRef.current,
          accept,
          fail,
        });
      } catch (cause) {
        fail(cause);
      }
    }, [accept, fail, token]);

    useEffect(() => {
      void load();
    }, [load]);

    const service = spec.serviceBinding?.(extra) ?? null;
    // The checkbox follows the deployment default until the user touches it, and
    // it never survives an instance whose deployment manages no credential.
    const serviceOffered = service !== null;
    // Until the user chooses, the checkbox follows the deployment default for a
    // new connection and the connection's current source when a token is being
    // replaced: opening "replace" must not offer to move a personal binding onto
    // the shared account as if that were the default.
    const fallback = replace
      ? summary?.credentialSource === "service"
      : serviceDefault;
    const wantsService = serviceOffered && (serviceChoice ?? fallback);

    const save = async () => {
      setBusy(true);
      try {
        const saved = accept(
          await spec.calls.save(token, credential, extraRef.current, {
            useServiceCredential: wantsService,
          }),
        );
        if (saved) {
          setCredential("");
          setReplace(false);
        }
      } catch (cause) {
        fail(cause);
      } finally {
        setBusy(false);
      }
    };

    const test = async () => {
      setBusy(true);
      try {
        accept(await spec.calls.test(token));
      } catch (cause) {
        fail(cause);
      } finally {
        setBusy(false);
      }
    };

    const patch = async (
      capability: IntegrationCapability,
      allowed: boolean,
    ) => {
      setBusy(true);
      try {
        accept(
          await spec.calls.patch(token, {
            operation: capability,
            mode: allowed ? "allow" : "deny",
          }),
        );
      } catch (cause) {
        fail(cause);
      } finally {
        setBusy(false);
      }
    };

    const switchSource = async (source: CredentialSource) => {
      const call = spec.calls.setSource;
      if (call === undefined) return;
      setBusy(true);
      try {
        accept(await call(token, source));
      } catch (cause) {
        fail(cause);
      } finally {
        setBusy(false);
      }
    };

    const saveBoundary = async (
      selection: IntegrationServiceBoundary | null,
    ) => {
      const call = spec.calls.setBoundary;
      if (call === undefined) return;
      setBusy(true);
      try {
        if (accept(await call(token, selection))) setEditingBoundary(null);
      } catch (cause) {
        fail(cause);
      } finally {
        setBusy(false);
      }
    };

    const disconnect = async () => {
      setBusy(true);
      try {
        const result = await spec.calls.disconnect(token);
        if (result.ok) {
          setSummary(undefined);
          setConfirmDisconnect(false);
          await load();
        } else {
          fail(result.error);
        }
      } catch (cause) {
        fail(cause);
      } finally {
        setBusy(false);
      }
    };

    const connected =
      summary !== undefined && summary.status !== "not_connected";
    const showCredential = !connected || replace;
    const state: ProviderCardState<Extra> = {
      token,
      busy,
      summary,
      connected,
      showCredential,
      credential,
      extra,
      service,
      testIdZone: zone,
      useService: wantsService,
      setUseService: (value: boolean) => setServiceChoice(value),
      setCredential,
      cancelCredential: () => {
        setCredential("");
        setReplace(false);
      },
      save: () => void save(),
      test: () => void test(),
      patch: (capability, allowed) => void patch(capability, allowed),
      switchSource: (source) => void switchSource(source),
      saveBoundary: (selection) => void saveBoundary(selection),
      setConfirmDisconnect,
      disconnect: () => void disconnect(),
      fail,
      accept,
    };

    const serviceMode = summary?.credentialSource === "service";
    const serviceState = summary?.service;

    const capabilityNote = (capability: IntegrationCapability): string => {
      if (serviceMode && serviceState !== null && serviceState !== undefined) {
        const state = serviceState.capabilities[capability];
        if (state !== undefined && state !== "available") {
          return SERVICE_REASON[state];
        }
      }
      return summary?.capabilities.includes(capability) === true
        ? "Доступно"
        : spec.notGrantedText;
    };

    const capabilityAllowedInService = (
      capability: IntegrationCapability,
    ): boolean =>
      serviceState?.capabilities[capability] === "available" ||
      serviceState?.capabilities[capability] === "partial" ||
      serviceState?.capabilities[capability] === undefined;

    return (
      <article className="dsh-qa-integrations__card" data-testid={zone}>
        {error === null ? null : (
          <div
            className="dsh-qa-integrations__error"
            data-testid={`${zone}-error`}
            role="alert"
          >
            {error}
          </div>
        )}
        <div
          className="dsh-qa-integrations__card-head"
          data-testid={`${zone}-head`}
        >
          <div>
            <h3
              className="dsh-qa-integrations__provider"
              data-testid={`${zone}-title`}
            >
              {spec.title}
            </h3>
            <p
              className="dsh-qa-integrations__portal"
              data-testid={`${zone}-portal`}
            >
              {summary?.portal ?? spec.portalFallback}
            </p>
          </div>
          <span
            className={`dsh-qa-integrations__status${summary?.status === "connected" ? " dsh-qa-integrations__status--ok" : ""}`}
            data-testid={`${zone}-status`}
          >
            {summary?.status === "connected"
              ? "Подключено"
              : summary?.status === "error"
                ? "Нужна проверка"
                : "Не подключено"}
          </span>
        </div>

        {connected ? (
          <div
            className="dsh-qa-integrations__section"
            data-testid={`${zone}-summary`}
          >
            <strong>
              {summary.externalAccountName ?? spec.accountFallback}
            </strong>
            <span className="dsh-qa-integrations__muted">
              Последняя успешная проверка: {dateTime(summary.lastValidatedAt)}
            </span>
            <span
              className="dsh-qa-integrations__muted"
              data-testid={`${zone}-credential-source`}
            >
              {serviceMode
                ? "Сервисный аккаунт · управляется администратором"
                : `Токен настроен · обновлён ${dateTime(summary.credentialUpdatedAt)}`}
            </span>
            {summary.errorCode === "ServiceCredentialUnsafeScope" ? (
              <span
                className="dsh-qa-integrations__muted"
                data-testid={`${zone}-unsafe-scope`}
              >
                Сервисный токен шире, чем read-only: доступ всё равно ограничен
                потолком режима, но токен стоит сузить.
              </span>
            ) : null}
          </div>
        ) : null}

        {showCredential ? spec.credentialSection(state, help ?? null) : null}

        {spec.notConfiguredHint?.(state) ?? null}

        {connected && !showCredential ? (
          <>
            {serviceMode ? (
              <div
                className="dsh-qa-integrations__section"
                data-testid={`${zone}-service-mode`}
              >
                <h4>Режим доступа</h4>
                <span
                  className="dsh-qa-integrations__muted"
                  data-testid={`${zone}-service-mode-hint`}
                >
                  Чтение в пределах доступа, заданного администратором.
                  Изменения, управление правами и секреты недоступны.
                </span>
                {serviceState?.resources == null ? null : (
                  <BoundarySummary
                    testIdZone={zone}
                    resources={serviceState.resources}
                    selection={serviceState.selection}
                  />
                )}
                {editingBoundary === null ? null : (
                  <BoundaryEditor
                    testIdZone={zone}
                    resources={serviceState?.resources ?? {}}
                    selection={
                      editingBoundary ?? serviceState?.selection ?? null
                    }
                    busy={busy}
                    onChange={setEditingBoundary}
                    onCancel={() => setEditingBoundary(null)}
                    onSave={() => void saveBoundary(editingBoundary)}
                  />
                )}
                <div className="dsh-qa-integrations__actions">
                  {spec.calls.setBoundary === undefined ||
                  serviceState?.resources == null ? null : (
                    <button
                      className="dsh-qa-integrations__button"
                      type="button"
                      data-testid={`${zone}-boundary-edit`}
                      disabled={busy}
                      onClick={() =>
                        setEditingBoundary(
                          editingBoundary ?? serviceState.selection ?? {},
                        )
                      }
                    >
                      Изменить доступ
                    </button>
                  )}
                  {spec.calls.setSource === undefined ? null : (
                    <button
                      className="dsh-qa-integrations__button"
                      type="button"
                      data-testid={`${zone}-switch-personal`}
                      disabled={busy}
                      onClick={() => void switchSource("personal")}
                    >
                      Использовать личный аккаунт
                    </button>
                  )}
                </div>
              </div>
            ) : serviceState?.available === true &&
              spec.calls.setSource !== undefined ? (
              <div
                className="dsh-qa-integrations__section"
                data-testid={`${zone}-service-offer`}
              >
                <span
                  className="dsh-qa-integrations__muted"
                  data-testid={`${zone}-service-offer-hint`}
                >
                  Этому подключению доступен сервисный токен организации —{" "}
                  {serviceState.label ?? "сервисный аккаунт"}.
                </span>
                <div className="dsh-qa-integrations__actions">
                  <button
                    className="dsh-qa-integrations__button"
                    type="button"
                    data-testid={`${zone}-switch-service`}
                    disabled={busy}
                    onClick={() => void switchSource("service")}
                  >
                    Использовать сервисный токен
                  </button>
                </div>
              </div>
            ) : null}

            <div
              className="dsh-qa-integrations__section"
              data-testid={`${zone}-capabilities`}
            >
              <h4>Доступ агента</h4>
              {Object.entries(summary.capabilityInfo).map(
                ([capability, info]) => {
                  const granted = summary.capabilities.includes(capability);
                  const mode = summary.policy.find(
                    (entry) => entry.capability === capability,
                  )?.mode;
                  return (
                    <div
                      className="dsh-qa-integrations__permission"
                      data-testid={`${zone}-capability-${kebabSegment(capability)}`}
                      key={capability}
                    >
                      <label>
                        <input
                          type="checkbox"
                          data-testid="qa-integrations-provider-capability-toggle"
                          checked={mode === "allow"}
                          disabled={
                            busy ||
                            !granted ||
                            (serviceMode &&
                              !capabilityAllowedInService(capability))
                          }
                          onChange={(event) =>
                            state.patch(capability, event.currentTarget.checked)
                          }
                        />
                        {info.label}
                      </label>
                      <span
                        className="dsh-qa-integrations__muted"
                        title={info.hint}
                      >
                        {capabilityNote(capability)}
                      </span>
                    </div>
                  );
                },
              )}
              {spec.futurePermissions.map((label, index) => (
                <div
                  className="dsh-qa-integrations__permission"
                  data-testid={`${zone}-future-capability-${index}`}
                  key={label}
                >
                  <label>
                    <input type="checkbox" disabled /> {label}
                  </label>
                  <span className="dsh-qa-integrations__muted">
                    Появится позже
                  </span>
                </div>
              ))}
            </div>
            <div
              className="dsh-qa-integrations__actions"
              data-testid={`${zone}-actions`}
            >
              <button
                className="dsh-qa-integrations__button"
                type="button"
                data-testid={`${zone}-test`}
                disabled={busy}
                onClick={state.test}
              >
                Проверить
              </button>
              <button
                className="dsh-qa-integrations__button"
                type="button"
                data-testid={`${zone}-replace`}
                disabled={busy}
                onClick={() => setReplace(true)}
              >
                Заменить токен
              </button>
              <button
                className="dsh-qa-integrations__button dsh-qa-integrations__button--danger"
                type="button"
                data-testid={`${zone}-disconnect`}
                disabled={busy}
                onClick={() => setConfirmDisconnect(true)}
              >
                Отключить
              </button>
            </div>
            {confirmDisconnect ? (
              <div
                className="dsh-qa-integrations__notice"
                data-testid={`${zone}-disconnect-confirm`}
                role="alertdialog"
                aria-label={`Подтверждение отключения ${spec.title}`}
              >
                Отключить {spec.title} и удалить сохранённый токен?
                <div className="dsh-qa-integrations__actions">
                  <button
                    className="dsh-qa-integrations__button dsh-qa-integrations__button--danger"
                    type="button"
                    data-testid={`${zone}-disconnect-confirm-yes`}
                    disabled={busy}
                    onClick={state.disconnect}
                  >
                    Да, отключить
                  </button>
                  <button
                    className="dsh-qa-integrations__button"
                    type="button"
                    data-testid={`${zone}-disconnect-confirm-cancel`}
                    disabled={busy}
                    onClick={() => setConfirmDisconnect(false)}
                  >
                    Отмена
                  </button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </article>
    );
  };
}

/** How many resources of each kind this connection may read. */
function BoundarySummary({
  testIdZone,
  resources,
  selection,
}: {
  readonly testIdZone: string;
  readonly resources: IntegrationServiceBoundary;
  readonly selection: IntegrationServiceBoundary | null;
}) {
  return (
    <div
      className="dsh-qa-integrations__section"
      data-testid={`${testIdZone}-boundary-summary`}
    >
      {Object.entries(resources).map(([kind, allowed]) => {
        const chosen = selection?.[kind] ?? allowed;
        return (
          <span
            className="dsh-qa-integrations__muted"
            data-testid={`${testIdZone}-boundary-${kebabSegment(kind)}`}
            key={kind}
          >
            {kind}: {chosen.length} из {allowed.length} доступно этому рабочему
            пространству
          </span>
        );
      })}
    </div>
  );
}

/**
 * The user's own narrowing of the deployment's allowlist. Only entries the
 * administrator listed are offered, and unchecking one stores a smaller list —
 * the host refuses anything that would grow.
 */
function BoundaryEditor({
  testIdZone,
  resources,
  selection,
  busy,
  onChange,
  onCancel,
  onSave,
}: {
  readonly testIdZone: string;
  readonly resources: IntegrationServiceBoundary;
  readonly selection: IntegrationServiceBoundary | null;
  readonly busy: boolean;
  onChange(selection: IntegrationServiceBoundary): void;
  onCancel(): void;
  onSave(): void;
}) {
  return (
    <div
      className="dsh-qa-integrations__notice"
      data-testid={`${testIdZone}-boundary-editor`}
    >
      {Object.entries(resources).map(([kind, allowed]) => {
        const chosen = new Set(selection?.[kind] ?? allowed);
        return (
          <div key={kind}>
            <h4>{kind}</h4>
            {allowed.map((ref, index) => (
              <label
                className="dsh-qa-integrations__check"
                data-testid={`${testIdZone}-boundary-${kebabSegment(kind)}-entry-${index}`}
                key={ref}
              >
                <input
                  type="checkbox"
                  data-testid="qa-integrations-provider-boundary-entry-toggle"
                  checked={chosen.has(ref)}
                  disabled={busy}
                  onChange={(event) => {
                    const next = new Set(chosen);
                    if (event.currentTarget.checked) next.add(ref);
                    else next.delete(ref);
                    onChange({
                      ...(selection ?? resources),
                      [kind]: allowed.filter((entry) => next.has(entry)),
                    });
                  }}
                />
                {ref}
              </label>
            ))}
          </div>
        );
      })}
      <div className="dsh-qa-integrations__actions">
        <button
          className="dsh-qa-integrations__button dsh-qa-integrations__button--primary"
          type="button"
          data-testid={`${testIdZone}-boundary-save`}
          disabled={busy}
          onClick={onSave}
        >
          Сохранить доступ
        </button>
        <button
          className="dsh-qa-integrations__button"
          type="button"
          data-testid={`${testIdZone}-boundary-cancel`}
          disabled={busy}
          onClick={onCancel}
        >
          Отмена
        </button>
      </div>
    </div>
  );
}
