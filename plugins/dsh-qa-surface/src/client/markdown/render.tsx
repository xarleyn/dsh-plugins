import { Fragment, createElement } from "react";
import type { ReactNode } from "react";
import type {
  MarkdownBlock,
  MarkdownListItem,
  MarkdownParseOptions,
} from "./blocks.js";
import { parseMarkdown } from "./blocks.js";
import { parseInline, type MarkdownInline } from "./inline.js";
import { CodeBlock, LinkGlyph } from "./CodeBlock.js";
import { QaZoomImage } from "../components/QaZoomImage.js";
import { renderTexToReact } from "./math.js";
import {
  codeChip,
  linkChip,
  safeHref,
  type MarkdownSourceContext,
} from "./source-chip.js";

/** One render pass: the owner's source vocabulary plus the document's targets. */
interface RenderContext extends MarkdownSourceContext {
  readonly definitions: ReadonlyMap<string, string>;
  /** Inside a link, where an image cannot carry its own activation. */
  readonly inLink?: boolean;
  /** Footnote bodies by upper-cased identifier. */
  readonly footnotes: ReadonlyMap<string, readonly MarkdownBlock[]>;
  /** Footnote identifiers in first-reference order, appended while rendering. */
  readonly footnoteOrder: string[];
  /** How many times each footnote rendered; drives its back-reference count. */
  readonly footnoteCounts: Map<string, number>;
}

/**
 * Render markdown source as semantic React elements. Raw HTML never enters the
 * DOM (a tag is literal text), link and image destinations pass a protocol
 * allowlist, and a source the owning message knows about becomes a chip
 * instead of a plain link or code token.
 * @param text - Assistant-authored markdown.
 * @param context - Source resolution handed down by the owning message.
 * @param options - How to read the end of the text; a live stream frame holds
 * the block it stopped inside instead of rendering it as settled.
 * @returns The document's blocks, plus the footnote section when the document
 * references a defined footnote.
 */
export function renderMarkdown(
  text: string,
  context: MarkdownSourceContext,
  options: MarkdownParseOptions = {},
  sourceLines?: {
    readonly offset: number;
    readonly start?: number;
    readonly end?: number;
  },
): ReactNode[] {
  const { blocks, definitions, footnotes, ranges } = parseMarkdown(
    text,
    options,
  );
  const pass: RenderContext = {
    ...context,
    definitions,
    footnotes,
    footnoteOrder: [],
    footnoteCounts: new Map(),
  };
  const elements = blocks.map((block, index) => {
    const element = renderBlock(block, `b${index}`, pass);
    const range = ranges[index];
    if (sourceLines === undefined || range === undefined) return element;
    const start = range.start + sourceLines.offset;
    const end = range.end + sourceLines.offset;
    const highlighted =
      sourceLines.start !== undefined &&
      end >= sourceLines.start &&
      start <= (sourceLines.end ?? sourceLines.start);
    return (
      <div
        key={`b${index}`}
        data-source-line-start={start}
        data-source-line-end={end}
        className={
          highlighted
            ? "dsh-qa-preview__block dsh-qa-preview__block--highlight"
            : "dsh-qa-preview__block"
        }
        data-testid={
          highlighted
            ? "qa-source-preview-block-highlight"
            : "qa-source-preview-block"
        }
      >
        {element}
      </div>
    );
  });
  const footnotesSection = renderFootnoteSection(pass);
  return footnotesSection === null ? elements : [...elements, footnotesSection];
}

/**
 * One display formula. KaTeX once its source has settled; while the stream is
 * still inside the block the TeX is held as a literal frame, because half a
 * formula has no correct rendering — KaTeX answers it with an error span, and
 * the dollars that open it mean nothing in prose.
 * @param text - The TeX payload, delimiters already off.
 * @param key - The block's React key.
 * @param pending - Whether the block's closer is still to come.
 * @returns The formula's element, or nothing while an empty block opens.
 */
function renderDisplayMath(
  text: string,
  key: string,
  pending: boolean,
): ReactNode {
  if (!pending) {
    return (
      <div key={key} className="dsh-qa-md-math" data-testid="qa-md-math">
        {renderTexToReact(text, true)}
      </div>
    );
  }
  if (text.trim() === "") return null;
  return (
    <div
      key={key}
      className="dsh-qa-md-math dsh-qa-md-math--pending"
      data-testid="qa-md-math-pending"
    >
      <code>{text}</code>
    </div>
  );
}

function renderBlock(
  block: MarkdownBlock,
  key: string,
  context: RenderContext,
): ReactNode {
  switch (block.kind) {
    case "paragraph":
      return <p key={key}>{inline(block.text, key, context)}</p>;
    case "heading":
      return createElement(
        `h${block.depth}`,
        { key },
        ...inline(block.text, key, context),
      );
    case "code":
      if (block.lang === "math" && block.text.trim() !== "") {
        // A ```math fence renders as display TeX, the way the Host does.
        return renderDisplayMath(block.text, key, block.pending === true);
      }
      return (
        <CodeBlock
          key={key}
          code={block.text}
          {...(block.lang === undefined ? {} : { lang: block.lang })}
        />
      );
    case "math":
      return renderDisplayMath(block.text, key, block.pending === true);
    case "quote":
      return (
        <blockquote key={key}>
          {block.blocks.map((child, index) =>
            renderBlock(child, `${key}:${index}`, context),
          )}
        </blockquote>
      );
    case "list":
      return createElement(
        block.ordered ? "ol" : "ul",
        {
          key,
          ...(block.ordered && block.start !== 1 ? { start: block.start } : {}),
        },
        ...block.items.map((item, index) =>
          renderListItem(item, `${key}:${index}`, context, block.loose),
        ),
      );
    case "table":
      return renderTable(block, key, context);
    case "rule":
      return <hr key={key} />;
  }
}

function renderListItem(
  item: MarkdownListItem,
  key: string,
  context: RenderContext,
  loose: boolean,
): ReactNode {
  const [head, ...rest] = item.blocks;
  const parts: ReactNode[] = [];
  const checkbox = item.task ? (
    <input
      key="task"
      type="checkbox"
      data-testid="qa-md-task-checkbox"
      checked={item.checked}
      disabled
      aria-label="Задача"
    />
  ) : null;
  if (head !== undefined) {
    if (head.kind === "paragraph") {
      const body = (
        <>
          {checkbox}
          {checkbox === null ? null : " "}
          {inline(head.text, key, context)}
        </>
      );
      // A tight list unwraps every item paragraph, nested blocks or not.
      parts.push(
        loose ? <p key="0">{body}</p> : <Fragment key="0">{body}</Fragment>,
      );
    } else {
      if (checkbox !== null) parts.push(checkbox, " ");
      parts.push(renderBlock(head, `${key}:0`, context));
    }
  } else if (checkbox !== null) {
    parts.push(checkbox);
  }
  rest.forEach((block, index) => {
    parts.push(renderBlock(block, `${key}:${index + 1}`, context));
  });
  return (
    <li
      key={key}
      className={item.task ? "dsh-qa-md-task" : undefined}
      data-testid={item.task ? "qa-md-task-item" : undefined}
    >
      {parts}
    </li>
  );
}

function renderTable(
  block: Extract<MarkdownBlock, { kind: "table" }>,
  key: string,
  context: RenderContext,
): ReactNode {
  return (
    <div key={key} className="dsh-qa-md-table" data-testid="qa-md-table">
      <table>
        <thead>
          <tr>
            {block.head.map((cell, index) => (
              <th
                key={`h:${index}`}
                style={{ textAlign: block.align[index] ?? "left" }}
              >
                {inline(cell, `${key}:h:${index}`, context)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={`r:${rowIndex}`}>
              {block.head.map((_, cellIndex) => (
                <td
                  key={`d:${cellIndex}`}
                  style={{ textAlign: block.align[cellIndex] ?? "left" }}
                >
                  {inline(
                    row[cellIndex] ?? "",
                    `${key}:r:${rowIndex}:${cellIndex}`,
                    context,
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function inline(
  text: string,
  key: string,
  context: RenderContext,
): ReactNode[] {
  return inlineNodes(
    parseInline(text, {
      definitions: context.definitions,
      footnotes: context.footnotes,
    }),
    key,
    context,
  );
}

function inlineNodes(
  nodes: readonly MarkdownInline[],
  key: string,
  context: RenderContext,
): ReactNode[] {
  return nodes.map((node, index) => {
    const nodeKey = `${key}:${index}`;
    switch (node.kind) {
      case "text":
        return node.value;
      case "softbreak":
        // A single newline collapses to a space, exactly as CommonMark says.
        return "\n";
      case "break":
        return <br key={nodeKey} />;
      case "code": {
        const chip = codeChip(node.value, context);
        if (chip !== undefined)
          return <Fragment key={nodeKey}>{chip}</Fragment>;
        const href = inlineCodeUrl(node.value);
        return (
          <code key={nodeKey}>
            {href === undefined ? (
              node.value
            ) : (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="qa-md-inline-code-link"
              >
                {node.value}
              </a>
            )}
          </code>
        );
      }
      case "strong":
        return (
          <strong key={nodeKey}>
            {children(node.children, nodeKey, context)}
          </strong>
        );
      case "em":
        return (
          <em key={nodeKey}>{children(node.children, nodeKey, context)}</em>
        );
      case "del":
        return (
          <del key={nodeKey}>{children(node.children, nodeKey, context)}</del>
        );
      case "link": {
        const chip = linkChip(node.href, plainText(node.children), context);
        if (chip !== undefined)
          return <Fragment key={nodeKey}>{chip}</Fragment>;
        const href = safeHref(node.href);
        if (href === undefined) {
          return (
            <Fragment key={nodeKey}>
              {children(node.children, nodeKey, context)}
            </Fragment>
          );
        }
        return (
          <a
            key={nodeKey}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="qa-md-link"
          >
            <LinkGlyph />
            {children(node.children, nodeKey, { ...context, inLink: true })}
          </a>
        );
      }
      case "image": {
        if (context.renderImage !== undefined)
          return (
            <Fragment key={nodeKey}>
              {context.renderImage(node.src, node.alt)}
            </Fragment>
          );
        const src = remoteImage(node.src);
        if (src === undefined) {
          return (
            <span
              key={nodeKey}
              className="dsh-qa-md-image-alt"
              data-testid="qa-md-image-alt"
            >
              {node.alt}
            </span>
          );
        }
        return (
          <QaZoomImage
            key={nodeKey}
            className="dsh-qa-md-image"
            testId="qa-md-image"
            src={src}
            alt={node.alt}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            zoomable={context.inLink !== true}
          />
        );
      }
      case "inlineMath":
        return (
          <Fragment key={nodeKey}>
            {renderTexToReact(node.value, false)}
          </Fragment>
        );
      case "footnoteRef":
        return (
          <sup
            key={nodeKey}
            className="dsh-qa-md-fn-ref"
            data-testid="qa-md-fn-ref"
          >
            {footnoteNumber(node.id, context)}
          </sup>
        );
    }
  });
}

/**
 * The 1-based number of a footnote in first-reference order, recording this
 * reference so the trailing section knows the footnote rendered.
 */
function footnoteNumber(id: string, context: RenderContext): number {
  const key = id.toUpperCase();
  const seen = context.footnoteCounts.get(key);
  if (seen === undefined) context.footnoteOrder.push(key);
  context.footnoteCounts.set(key, (seen ?? 0) + 1);
  return context.footnoteOrder.indexOf(key) + 1;
}

/**
 * The trailing footnote section: every footnote a reference rendered, in
 * first-reference order, with the definition's body and one back-reference
 * marker per rendered reference. Footnotes without a definition never render
 * a reference, so they never reach here.
 * @param context - The render pass, carrying reference order and targets.
 * @returns The section, or null when no referenced footnote has a body.
 */
function renderFootnoteSection(context: RenderContext): ReactNode | null {
  const items: ReactNode[] = [];
  for (const [index, key] of context.footnoteOrder.entries()) {
    const body = context.footnotes.get(key);
    if (body === undefined) continue;
    const count = context.footnoteCounts.get(key) ?? 0;
    const backrefs: ReactNode[] = [];
    for (let reference = 1; reference <= count; reference++) {
      if (backrefs.length > 0) backrefs.push(" ");
      backrefs.push("↩");
      if (reference > 1)
        backrefs.push(<sup key={`re-${reference}`}>{reference}</sup>);
    }
    const tail = body[body.length - 1];
    const children: ReactNode[] = body.map((block, blockIndex) =>
      blockIndex === body.length - 1 && block.kind === "paragraph" ? (
        <p key={`b${blockIndex}`}>
          {inline(block.text, `f${index}:${blockIndex}`, context)}
          {backrefs.length > 0 ? <Fragment> {backrefs}</Fragment> : null}
        </p>
      ) : (
        renderBlock(block, `f${index}:${blockIndex}`, context)
      ),
    );
    if (tail === undefined || tail.kind !== "paragraph") {
      children.push(...backrefs);
    }
    items.push(
      <li key={key} data-testid="qa-md-footnote-item">
        {children}
      </li>,
    );
  }
  if (items.length === 0) return null;
  return (
    <section
      key="footnotes"
      className="dsh-qa-md-footnotes"
      data-testid="qa-md-footnotes"
      aria-label="Сноски"
    >
      <ol>{items}</ol>
    </section>
  );
}

function children(
  nodes: readonly MarkdownInline[],
  key: string,
  context: RenderContext,
): ReactNode[] {
  return inlineNodes(nodes, key, context);
}

/** The label text of a link, for the chip it may become. */
function plainText(nodes: readonly MarkdownInline[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "text" || node.kind === "code") return node.value;
      if (node.kind === "strong" || node.kind === "em" || node.kind === "del") {
        return plainText(node.children);
      }
      if (node.kind === "link") return plainText(node.children);
      return "";
    })
    .join("");
}

/** An inline-code token that is exactly an absolute HTTP(S) URL. */
function inlineCodeUrl(value: string): string | undefined {
  if (value.trim() !== value) return undefined;
  const href = safeHref(value);
  return href?.startsWith("http") === true ? href : undefined;
}

/** Images load from absolute HTTP(S) destinations only; anything else is alt text. */
function remoteImage(value: string): string | undefined {
  const href = safeHref(value);
  return href?.startsWith("http") === true ? href : undefined;
}
