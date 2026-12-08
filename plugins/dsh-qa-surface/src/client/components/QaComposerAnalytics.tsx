import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  loadedSessionAnalytics,
  readContextAnalytics,
  readSessionAnalytics,
  readTokenAnalytics,
  type QaSessionAnalyticsSources,
} from "../session-analytics.js";
import { chatLegacyOf } from "../turn-sources.js";

const labels = { context: "Контекст", tokens: "Токены", session: "Сессия" };
type Section = keyof typeof labels;
type Page = "overview" | Section;

const title = "Аналитика сессии";
const unavailable = "Нет данных";
const exact = new Intl.NumberFormat("ru-RU");
const compact = new Intl.NumberFormat("ru-RU", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const decimal = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
const plural = new Intl.PluralRules("ru-RU");

function amount(value: number, forms: [string, string, string]) {
  const form = plural.select(value);
  return `${exact.format(value)} ${forms[form === "one" ? 0 : form === "few" ? 1 : 2]}`;
}

function count(value: number | undefined, approximate = false, brief = false) {
  if (value === undefined) return "—";
  return `${approximate ? "≈" : ""}${(brief ? compact : exact).format(value)}`;
}

function duration(ms: number | undefined) {
  if (ms === undefined) return "—";
  if (ms < 60_000) return `${decimal.format(ms / 1000)} с`;
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return `${hours > 0 ? `${hours} ч ` : ""}${minutes % 60} мин ${seconds % 60} с`;
}

function speed(value: number | undefined) {
  return value === undefined ? "—" : `${decimal.format(value)} ток/с`;
}

function Chevron({ back = false }: { readonly back?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={back ? "m10 4-4 4 4 4" : "m6 4 4 4-4 4"} />
    </svg>
  );
}

function SectionIcon({ section }: { readonly section: Section }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {section === "context" ? (
        <>
          <circle cx="8" cy="8" r="5.5" />
          <path d="m8 8 2.5-2.5" />
        </>
      ) : section === "tokens" ? (
        <>
          <ellipse cx="8" cy="4" rx="5" ry="2" />
          <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
        </>
      ) : (
        <>
          <circle cx="8" cy="9" r="5" />
          <path d="M6 2h4M8 9l2-2" />
        </>
      )}
    </svg>
  );
}

type Context = ReturnType<typeof readContextAnalytics>;
type Tokens = ReturnType<typeof readTokenAnalytics>;
type Stats = ReturnType<typeof readSessionAnalytics>;

const contextParts = [
  ["systemTokens", "Системный промпт", "system"],
  ["toolsTokens", "Описания инструментов", "tools"],
  ["messageTokens", "Сообщения", "messages"],
] as const;

function Reading({
  label,
  value,
}: {
  readonly label: ReactNode;
  readonly value: string;
}) {
  return (
    <div className="dsh-qa-analytics__reading">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

type Metric = readonly [label: ReactNode, value: string];

function Metrics({ rows }: { readonly rows: readonly Metric[] }) {
  return (
    <dl className="dsh-qa-analytics__metrics">
      {rows.map(([label, value], index) => (
        <div key={index}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ContextDetails({
  context,
}: {
  readonly context: NonNullable<Context>;
}) {
  const breakdown = context.breakdown;
  const occupancy = context.occupancy ?? 0;
  const sum =
    breakdown === undefined
      ? 0
      : breakdown.systemTokens +
        breakdown.toolsTokens +
        breakdown.messageTokens;
  return (
    <>
      <Reading
        label={
          context.occupancy === undefined
            ? "Токены в контексте"
            : `Занято ${Math.round(occupancy)}%`
        }
        value={`${count(context.used, context.estimated)} / ${count(context.limit)}`}
      />
      {context.occupancy === undefined ? null : (
        <div className="dsh-qa-analytics__bar" aria-hidden="true">
          {breakdown === undefined || sum === 0 ? (
            <span style={{ width: `${occupancy}%` }} />
          ) : (
            contextParts.map(([key, , part]) => (
              <span
                key={key}
                data-part={part}
                style={{ width: `${occupancy * (breakdown[key] / sum)}%` }}
              />
            ))
          )}
        </div>
      )}
      {breakdown === undefined ? null : (
        <Metrics
          rows={contextParts.map(([key, label, part]) => [
            <>
              <span
                className="dsh-qa-analytics__swatch"
                data-part={part}
                aria-hidden="true"
              />
              {label}
            </>,
            count(breakdown[key], true),
          ])}
        />
      )}
    </>
  );
}

function TokenDetails({ tokens }: { readonly tokens: NonNullable<Tokens> }) {
  const rows: Metric[] = [
    [
      "Доля входных из кэша",
      tokens.cacheHit === undefined ? "—" : `${tokens.cacheHit}%`,
    ],
    ["Входные из кэша", exact.format(tokens.cacheReadTokens)],
    ["Входные без кэша", exact.format(tokens.uncachedInputTokens)],
    ["Выходные", exact.format(tokens.outputTokens)],
  ];
  if (tokens.cacheWriteTokens > 0)
    rows.splice(3, 0, [
      "Входные с записью в кэш",
      exact.format(tokens.cacheWriteTokens),
    ]);
  return (
    <>
      <Reading
        label="Всего за сессию"
        value={`${exact.format(tokens.total)} ток.`}
      />
      <Metrics rows={rows} />
    </>
  );
}

function SessionDetails({ stats }: { readonly stats: NonNullable<Stats> }) {
  return (
    <>
      <Reading
        label={amount(stats.turns, ["запрос", "запроса", "запросов"])}
        value={amount(stats.steps, ["шаг", "шага", "шагов"])}
      />
      {stats.loadedOnly ? (
        <p className="dsh-qa-analytics__note">По загруженной истории</p>
      ) : null}
      <Metrics
        rows={[
          ["Время модели", duration(stats.llmMs)],
          ["Время инструментов", duration(stats.toolMs)],
          ["До первого токена, среднее", duration(stats.firstTokenMs)],
          ["Скорость генерации", speed(stats.tokensPerSecond)],
        ]}
      />
    </>
  );
}

function AnalyticsPopover({
  context,
  tokens,
  stats,
}: {
  readonly context: Context;
  readonly tokens: Tokens;
  readonly stats: Stats;
}) {
  const [page, setPage] = useState<Page | null>(null);
  const [position, setPosition] = useState({ left: 8, top: 8 });
  const lastSection = useRef<Section>("context");
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const open = page !== null;
  const close = useCallback((restoreFocus: boolean) => {
    setPage(null);
    if (restoreFocus) trigger.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const panel = popup.current;
    if (!open || anchor === null || panel === null) return;
    const place = () => {
      const target = anchor.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      const above = target.top - box.height - 8;
      const below = target.bottom + 8;
      const top =
        above >= 8 || below + box.height > window.innerHeight - 8
          ? above
          : below;
      setPosition({
        left: Math.max(
          8,
          Math.min(target.right - box.width, window.innerWidth - box.width - 8),
        ),
        top: Math.max(8, Math.min(top, window.innerHeight - box.height - 8)),
      });
    };
    place();
    const resize =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(place);
    resize?.observe(panel);
    resize?.observe(anchor);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      resize?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, page]);

  useLayoutEffect(() => {
    if (page === null) return;
    const selector =
      page === "overview"
        ? `[data-section="${lastSection.current}"]`
        : "[data-analytics-back]";
    popup.current?.querySelector<HTMLButtonElement>(selector)?.focus();
  }, [page]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !trigger.current?.contains(target) &&
        !popup.current?.contains(target)
      )
        close(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [open, close]);

  const enter = (section: Section) => {
    lastSection.current = section;
    setPage(section);
  };
  const showOverview = () => {
    lastSection.current = "context";
    setPage("overview");
  };
  const onKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      close(true);
    } else if (event.key === "ArrowLeft" && page !== "overview") {
      event.preventDefault();
      setPage("overview");
    } else if (page === "overview") {
      const rows = [
        ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
          "[data-section]",
        ),
      ];
      const index = rows.findIndex((row) => row === document.activeElement);
      if (index < 0) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        rows[index]?.click();
        return;
      }
      const next = new Map([
        ["ArrowDown", (index + 1) % rows.length],
        ["ArrowUp", (index - 1 + rows.length) % rows.length],
        ["Home", 0],
        ["End", rows.length - 1],
      ]).get(event.key);
      if (next !== undefined) {
        event.preventDefault();
        rows[next]?.focus();
      }
    }
  };

  const occupancy = context?.occupancy;
  const percent = occupancy === undefined ? "—" : `${Math.round(occupancy)}%`;
  const rows: readonly [Section, string, string][] = [
    [
      "context",
      context === undefined
        ? unavailable
        : `${count(context.used, context.estimated, true)} / ${count(context.limit, false, true)} ток.`,
      percent,
    ],
    [
      "tokens",
      tokens === undefined
        ? unavailable
        : tokens.cacheHit === undefined
          ? "Доля кэша неизвестна"
          : `${tokens.cacheHit}% входных из кэша`,
      count(tokens?.total, false, true),
    ],
    [
      "session",
      stats === undefined
        ? unavailable
        : `${amount(stats.turns, ["запрос", "запроса", "запросов"])} · ${amount(stats.steps, ["шаг", "шага", "шагов"])}`,
      speed(stats?.tokensPerSecond),
    ],
  ];
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="dsh-qa-analytics__trigger"
        data-testid="qa-composer-analytics"
        aria-label={`${title}, ${occupancy === undefined ? "заполнение контекста неизвестно" : `занято ${percent} контекста`}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close(true) : showOverview())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            showOverview();
          }
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="5.75" />
          {occupancy === undefined || occupancy === 0 ? null : (
            <circle
              className="dsh-qa-analytics__ring"
              cx="8"
              cy="8"
              r="5.75"
              pathLength="100"
              strokeDasharray={`${occupancy} 100`}
              transform="rotate(-90 8 8)"
            />
          )}
        </svg>
        <span>{percent}</span>
      </button>
      {page === null
        ? null
        : createPortal(
            <div
              id={id}
              ref={popup}
              role="dialog"
              data-testid="qa-composer-analytics-panel"
              aria-label={page === "overview" ? title : labels[page]}
              style={position}
              className="dsh-qa-composer-settings__popup dsh-qa-analytics__popup"
              onKeyDown={onKeys}
            >
              {page === "overview" ? (
                <>
                  <p className="dsh-qa-analytics__heading">{title}</p>
                  {rows.map(([section, detail, value]) => (
                    <button
                      key={section}
                      type="button"
                      className="dsh-qa-analytics__row"
                      data-testid={`qa-composer-analytics-${section}`}
                      data-section={section}
                      onClick={() => enter(section)}
                    >
                      <SectionIcon section={section} />
                      <span className="dsh-qa-analytics__label">
                        <span>{labels[section]}</span>
                        <small>{detail}</small>
                      </span>
                      <span className="dsh-qa-analytics__value">{value}</span>
                      <Chevron />
                    </button>
                  ))}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="qa-composer-analytics-back"
                    data-analytics-back
                    aria-label="Назад к сводке"
                    className="dsh-qa-composer-settings__back"
                    onClick={() => setPage("overview")}
                  >
                    <Chevron back />
                    {labels[page]}
                  </button>
                  {page === "context" && context !== undefined ? (
                    <ContextDetails context={context} />
                  ) : page === "tokens" && tokens !== undefined ? (
                    <TokenDetails tokens={tokens} />
                  ) : page === "session" && stats !== undefined ? (
                    <SessionDetails stats={stats} />
                  ) : (
                    <p className="dsh-qa-analytics__note">{unavailable}</p>
                  )}
                </>
              )}
            </div>,
            document.body,
          )}
    </>
  );
}

function useProjection(
  projections: QaSessionAnalyticsSources["projections"],
  key: string,
) {
  const { subscribe, getSnapshot } = projections.faceOf(key);
  return useSyncExternalStore(subscribe, getSnapshot);
}

const noSubscription = () => () => {};

export const QaComposerAnalytics = memo(function QaComposerAnalytics({
  sources,
}: {
  readonly sources: QaSessionAnalyticsSources;
}) {
  const pressure = useProjection(sources.projections, "contextPressure");
  const composition = useProjection(sources.projections, "contextBreakdown");
  const usage = useProjection(sources.projections, "tokenUsage");
  const statsProjection = useProjection(sources.projections, "sessionStats");
  const context = readContextAnalytics(pressure, composition);
  const tokens = readTokenAnalytics(usage);
  const nativeStats = readSessionAnalytics(statsProjection);
  const useLoadedHistory = nativeStats === undefined;
  const readNodes = useCallback(
    () =>
      chatLegacyOf(
        useLoadedHistory ? sources.conversation.getSnapshot() : undefined,
      ).nodes,
    [sources, useLoadedHistory],
  );
  const nodes = useSyncExternalStore(
    useLoadedHistory ? sources.conversation.subscribe : noSubscription,
    readNodes,
  );
  const loadedStats = useMemo(() => loadedSessionAnalytics(nodes), [nodes]);
  const stats = nativeStats ?? loadedStats;
  if (
    context?.used === undefined &&
    !tokens?.total &&
    !stats?.steps &&
    !stats?.toolMs
  )
    return null;
  return <AnalyticsPopover context={context} tokens={tokens} stats={stats} />;
});
