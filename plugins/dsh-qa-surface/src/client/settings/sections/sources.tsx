/**
 * Sources: which sources the assistant may cite and how they are shown. Most
 * of the controls live behind "advanced" disclosures so the default view
 * carries only the collection switches a deployment actually argues about.
 */

import { Notice, NumberField, Section, Toggle } from "../fields.js";
import { formatCount } from "../format.js";
import {
  overriddenAny,
  resetAside,
  type ConfigProps,
  type SectionPaths,
} from "./common.js";

/** Which sources the assistant may cite, and how they are shown. */
export function SourcesSection(props: ConfigProps) {
  const config = props.config;
  const disabled = !props.writable;
  const sources = config?.sources;
  const enabled = sources?.enabled ?? true;
  const filePreview = sources?.filePreview;
  const maxBytes = filePreview?.maxBytes ?? 2_000_000;
  const maxRender = filePreview?.maxMarkdownRenderBytes ?? 1_000_000;
  const maxListing = filePreview?.maxListingEntries ?? 500;
  const paths: SectionPaths = [["sources"]];
  const modified = overriddenAny(props, paths);
  const blocked = disabled || !enabled;
  return (
    <Section
      title="Источники"
      modified={modified}
      testId="qa-settings-sources"
      aside={resetAside(props, paths, "qa-settings-sources-reset")}
    >
      <div className="qa-card-grid">
        <Toggle
          checked={enabled}
          disabled={disabled}
          label="Собирать источники"
          hint="Ссылки, файлы и результаты поиска, на которые опирался ответ, показываются под сообщением."
          testId="qa-settings-sources-enabled"
          onChange={(value) => {
            props.write(["sources", "enabled"], value);
          }}
        />
        <Toggle
          checked={sources?.collect?.parentAgent ?? true}
          disabled={blocked}
          label="Источники основного агента"
          hint="Собираются с хода самого помощника."
          testId="qa-settings-sources-collect-parent-agent"
          onChange={(value) => {
            props.write(["sources", "collect", "parentAgent"], value);
          }}
        />
        <Toggle
          checked={sources?.collect?.subagents ?? true}
          disabled={blocked}
          label="Источники субагентов"
          hint="Собираются и с делегированных экспертов."
          testId="qa-settings-sources-collect-subagents"
          onChange={(value) => {
            props.write(["sources", "collect", "subagents"], value);
          }}
        />
        <Toggle
          checked={sources?.collect?.persistTurnEvent ?? true}
          disabled={blocked}
          label="Писать источники в журнал"
          hint="Позволяет восстановить список источников при перезагрузке страницы."
          testId="qa-settings-sources-collect-persist-turn-event"
          onChange={(value) => {
            props.write(["sources", "collect", "persistTurnEvent"], value);
          }}
        />
      </div>
      <details
        className="qa-card-advanced"
        data-testid="qa-settings-sources-display"
      >
        <summary data-testid="qa-settings-sources-display-summary">
          Отображение
        </summary>
        <div className="qa-card-advanced-content qa-card-grid">
          <Toggle
            checked={sources?.display?.sidebar ?? true}
            disabled={blocked}
            label="Панель источников"
            hint="Боковая панель со списком источников хода."
            testId="qa-settings-sources-display-sidebar"
            onChange={(value) => {
              props.write(["sources", "display", "sidebar"], value);
            }}
          />
          <Toggle
            checked={sources?.display?.footer ?? true}
            disabled={blocked}
            label="Строка источников под ответом"
            hint="Короткая сводка под сообщением."
            testId="qa-settings-sources-display-footer"
            onChange={(value) => {
              props.write(["sources", "display", "footer"], value);
            }}
          />
          <Toggle
            checked={sources?.display?.groupByKind ?? true}
            disabled={blocked}
            label="Группировать по типу"
            hint="Файлы, ссылки и поиск идут отдельными группами."
            testId="qa-settings-sources-display-group-by-kind"
            onChange={(value) => {
              props.write(["sources", "display", "groupByKind"], value);
            }}
          />
          <Toggle
            checked={sources?.display?.showDiscovered ?? false}
            disabled={blocked}
            label="Показывать найденное попутно"
            hint="Источники, которые агент не подтвердил как использованные."
            testId="qa-settings-sources-display-show-discovered"
            onChange={(value) => {
              props.write(["sources", "display", "showDiscovered"], value);
            }}
          />
          <Toggle
            checked={sources?.display?.showOriginBadges ?? false}
            disabled={blocked}
            label="Пометки происхождения"
            hint="Откуда взялся источник: файл, поиск, инструмент."
            testId="qa-settings-sources-display-show-origin-badges"
            onChange={(value) => {
              props.write(["sources", "display", "showOriginBadges"], value);
            }}
          />
          <NumberField
            label="Видимых источников на группу"
            value={sources?.display?.maxInitiallyVisiblePerGroup ?? 8}
            min={1}
            max={100}
            disabled={blocked}
            hint="Остальные скрыты под «показать все»."
            testId="qa-settings-sources-display-max-initially-visible-per-group"
            onChange={(value) => {
              props.write(
                ["sources", "display", "maxInitiallyVisiblePerGroup"],
                value,
              );
            }}
          />
        </div>
      </details>
      <details
        className="qa-card-advanced"
        data-testid="qa-settings-sources-web-search"
      >
        <summary data-testid="qa-settings-sources-web-search-summary">
          Поиск в сети
        </summary>
        <div className="qa-card-advanced-content qa-card-grid">
          <Toggle
            checked={
              sources?.webSearch?.promoteSearchResultsWithoutFetch ?? true
            }
            disabled={blocked}
            label="Ссылки из поиска — тоже источники"
            hint="Результат поиска засчитывается как источник, даже если страницу не открывали."
            testId="qa-settings-sources-web-search-promote-without-fetch"
            onChange={(value) => {
              props.write(
                ["sources", "webSearch", "promoteSearchResultsWithoutFetch"],
                value,
              );
            }}
          />
          <NumberField
            label="Ссылок из одного поиска"
            value={sources?.webSearch?.maxPromotedPerSearch ?? 5}
            min={0}
            max={50}
            disabled={blocked}
            hint="0 отключает зачисление ссылок из выдачи."
            testId="qa-settings-sources-web-search-max-promoted-per-search"
            onChange={(value) => {
              props.write(
                ["sources", "webSearch", "maxPromotedPerSearch"],
                value,
              );
            }}
          />
        </div>
      </details>
      <details
        className="qa-card-advanced"
        data-testid="qa-settings-sources-dedupe"
      >
        <summary data-testid="qa-settings-sources-dedupe-summary">
          Склейка дублей
        </summary>
        <div className="qa-card-advanced-content qa-card-grid">
          <Toggle
            checked={sources?.dedupe?.normalizeUrls ?? true}
            disabled={blocked}
            label="Приводить адреса к общему виду"
            hint="Одинаковые страницы не дублируются."
            testId="qa-settings-sources-dedupe-normalize-urls"
            onChange={(value) => {
              props.write(["sources", "dedupe", "normalizeUrls"], value);
            }}
          />
          <Toggle
            checked={sources?.dedupe?.stripTrackingParams ?? true}
            disabled={blocked}
            label="Отбрасывать метки переходов"
            hint="utm-метки и подобные параметры не делают ссылку новой."
            testId="qa-settings-sources-dedupe-strip-tracking-params"
            onChange={(value) => {
              props.write(["sources", "dedupe", "stripTrackingParams"], value);
            }}
          />
          <Toggle
            checked={sources?.dedupe?.mergeFileRanges ?? true}
            disabled={blocked}
            label="Объединять фрагменты файла"
            hint="Соседние диапазоны одного файла показываются одной записью."
            testId="qa-settings-sources-dedupe-merge-file-ranges"
            onChange={(value) => {
              props.write(["sources", "dedupe", "mergeFileRanges"], value);
            }}
          />
        </div>
      </details>
      <details
        className="qa-card-advanced"
        data-testid="qa-settings-sources-file-preview"
      >
        <summary data-testid="qa-settings-sources-file-preview-summary">
          Предпросмотр файлов
        </summary>
        <div className="qa-card-advanced-content">
          <div className="qa-card-grid">
            <Toggle
              checked={filePreview?.enabled ?? true}
              disabled={blocked}
              label="Открывать файлы в панели"
              hint="Источник — только уже попавшие в источники ответа; рабочий каталог чата читается целиком, силами того же предела."
              testId="qa-settings-sources-file-preview-enabled"
              onChange={(value) => {
                props.write(["sources", "filePreview", "enabled"], value);
              }}
            />
            <Toggle
              checked={filePreview?.markdownRenderedByDefault ?? true}
              disabled={blocked || !(filePreview?.enabled ?? true)}
              label="Markdown сразу размечен"
              hint="Иначе файл открывается как обычный текст."
              testId="qa-settings-sources-file-preview-markdown-rendered-by-default"
              onChange={(value) => {
                props.write(
                  ["sources", "filePreview", "markdownRenderedByDefault"],
                  value,
                );
              }}
            />
            <Toggle
              checked={filePreview?.renderFrontmatter ?? false}
              disabled={blocked || !(filePreview?.enabled ?? true)}
              label="Оформлять YAML-шапку документа"
              hint="Название и атрибуты отдельной карточкой; сведения об исходных файлах раскрываются по клику. Raw сохраняет исходный текст."
              testId="qa-settings-sources-file-preview-frontmatter"
              onChange={(value) =>
                props.write(
                  ["sources", "filePreview", "renderFrontmatter"],
                  value,
                )
              }
            />
            <Toggle
              checked={filePreview?.allowRawToggle ?? true}
              disabled={blocked || !(filePreview?.enabled ?? true)}
              label="Переключатель «исходный текст»"
              hint="Позволяет читателю увидеть файл без разметки."
              testId="qa-settings-sources-file-preview-allow-raw-toggle"
              onChange={(value) => {
                props.write(
                  ["sources", "filePreview", "allowRawToggle"],
                  value,
                );
              }}
            />
            <NumberField
              label="Предел размера файла, байт"
              value={maxBytes}
              min={1_024}
              max={20_000_000}
              disabled={blocked}
              hint={`≈ ${formatCount(Math.round(maxBytes / 1024))} КиБ.`}
              testId="qa-settings-sources-file-preview-max-bytes"
              onChange={(value) => {
                props.write(["sources", "filePreview", "maxBytes"], value);
              }}
            />
            <NumberField
              label="Файлов в одном каталоге"
              value={maxListing}
              min={10}
              max={5_000}
              disabled={blocked || !(filePreview?.enabled ?? true)}
              hint="Дольше список — с пометкой, что показаны не все файлы."
              testId="qa-settings-sources-file-preview-max-listing-entries"
              onChange={(value) => {
                props.write(
                  ["sources", "filePreview", "maxListingEntries"],
                  value,
                );
              }}
            />
            <NumberField
              label="Предел разметки, байт"
              value={maxRender}
              min={1_024}
              max={10_000_000}
              disabled={blocked}
              hint="Больший файл откроется текстом; не может превышать предел размера файла."
              testId="qa-settings-sources-file-preview-max-markdown-render-bytes"
              onChange={(value) => {
                props.write(
                  ["sources", "filePreview", "maxMarkdownRenderBytes"],
                  value,
                );
              }}
            />
          </div>
          {maxRender > maxBytes ? (
            <Notice
              tone="warn"
              testId="qa-settings-sources-notice-render-over-max-bytes"
            >
              Предел разметки выше предела размера файла — хост отвергнет такую
              конфигурацию.
            </Notice>
          ) : null}
        </div>
      </details>
      <details
        className="qa-card-advanced"
        data-testid="qa-settings-sources-subagents"
      >
        <summary data-testid="qa-settings-sources-subagents-summary">
          Субагенты
        </summary>
        <div className="qa-card-advanced-content qa-card-grid">
          <Toggle
            checked={sources?.subagents?.inheritSources ?? true}
            disabled={blocked}
            label="Наследовать источники"
            hint="Ответ эксперта несёт источник, из которого он работал."
            testId="qa-settings-sources-subagents-inherit-sources"
            onChange={(value) => {
              props.write(["sources", "subagents", "inheritSources"], value);
            }}
          />
          <Toggle
            checked={sources?.subagents?.enableReportToolFallback ?? true}
            disabled={blocked}
            label="Запасной канал отчёта"
            hint="Если эксперт не вернул источники сам, они берутся из отчёта."
            testId="qa-settings-sources-subagents-enable-report-tool-fallback"
            onChange={(value) => {
              props.write(
                ["sources", "subagents", "enableReportToolFallback"],
                value,
              );
            }}
          />
          <Toggle
            checked={sources?.subagents?.markIncompleteOpaqueRuns ?? true}
            disabled={blocked}
            label="Помечать неполные прогоны"
            hint="Ход, чьи источники собраны не полностью, честно помечается."
            testId="qa-settings-sources-subagents-mark-incomplete-opaque-runs"
            onChange={(value) => {
              props.write(
                ["sources", "subagents", "markIncompleteOpaqueRuns"],
                value,
              );
            }}
          />
          <Toggle
            checked={sources?.subagents?.validateReportedSources ?? true}
            disabled={blocked}
            label="Проверять источники из отчёта"
            hint="С проверкой записывается только источник с путём или адресом — и в делегированном прогоне, и в отчёте самого помощника. Без неё записывается и «факт» без адреса."
            testId="qa-settings-sources-subagents-validate-reported-sources"
            onChange={(value) => {
              props.write(
                ["sources", "subagents", "validateReportedSources"],
                value,
              );
            }}
          />
        </div>
      </details>
      <details
        className="qa-card-advanced"
        data-testid="qa-settings-sources-legacy"
      >
        <summary data-testid="qa-settings-sources-legacy-summary">
          Совместимость
        </summary>
        <div className="qa-card-advanced-content">
          <Toggle
            checked={sources?.legacy?.parseAssistantSourcesBlock ?? false}
            disabled={blocked}
            label="Разбирать старый блок источников"
            hint="Совместимость с ответами прежних версий, где список источников приходил текстом."
            testId="qa-settings-sources-legacy-parse-assistant-sources-block"
            onChange={(value) => {
              props.write(
                ["sources", "legacy", "parseAssistantSourcesBlock"],
                value,
              );
            }}
          />
        </div>
      </details>
    </Section>
  );
}
