import { useEffect, useRef, type ReactNode } from "react";
import { trapKeys } from "../focus-ring.js";

/**
 * Open dialogs, innermost last. A dialog opened from another one (the tool
 * picker, a delete confirmation) has to own Escape, or one key press would
 * close the whole stack.
 */
const openDialogs: symbol[] = [];

/**
 * Whether a dialog of this shell is on screen. The keyboard belongs to it: the
 * page under it, and anything painted beside it — the notice stack is such a
 * neighbour — have to stop steering Tab while it holds, or a reader working in
 * the dialog is turned back into a page under the scrim.
 */
export function isQaModalOpen(): boolean {
  return openDialogs.length > 0;
}

/**
 * Join the stack from a shell that draws its own chrome rather than this
 * panel — the image lightbox is such a shell. One Escape press then closes the
 * innermost layer instead of every dialog under it.
 */
export function joinQaDialogStack(): {
  readonly innermost: () => boolean;
  readonly leave: () => void;
} {
  const token = Symbol("dsh-qa-modal");
  openDialogs.push(token);
  return {
    innermost: () => openDialogs.at(-1) === token,
    leave: () => {
      const index = openDialogs.indexOf(token);
      if (index >= 0) openDialogs.splice(index, 1);
    },
  };
}

export interface QaModalProps {
  readonly open: boolean;
  /** Dialog title; also the dialog's accessible name. */
  readonly title: string;
  /** Accessible label of the close control, e.g. "Закрыть профиль". */
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** Actions pinned under the body; omit for a body-only dialog. */
  readonly footer?: ReactNode;
  readonly wide?: boolean;
  /** Makes the scrolling body reachable by keyboard with this region name. */
  readonly bodyLabel?: string;
  /**
   * Panel size: `wide` fits prose that must not wrap mid-sentence,
   * `settings` the sectioned user-settings dialog, which needs both a
   * comfortable height and a two-column body, and `document` a file
   * preview the reader expanded out of the rail. A `report` gives audits
   * and review verdicts the same viewport-bounded reading area.
   */
  readonly size?: "default" | "wide" | "settings" | "document" | "report";
}

/**
 * The shared QA dialog shell: backdrop, panel, head with the close control,
 * a scrolling body, and an optional footer. Escape and a backdrop click close
 * it, and the close control takes focus on open. Rendering is a no-op while
 * closed, so a closed dialog costs nothing.
 */
export function QaModal(props: QaModalProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const onClose = useRef(props.onClose);
  useEffect(() => {
    onClose.current = props.onClose;
  }, [props.onClose]);
  useEffect(() => {
    if (!props.open) return;
    const opener = document.activeElement;
    const layer = joinQaDialogStack();
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!layer.innermost()) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          '[role="menu"], [role="listbox"], [role="combobox"][aria-expanded="true"]',
        )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      onClose.current();
    };
    // Host tooltips can consume Escape during document capture. The top QA
    // dialog owns it before that handler, including when its close button
    // currently carries a Host tooltip.
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      const restore =
        layer.innermost() || document.activeElement === document.body;
      layer.leave();
      if (restore && opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, [props.open]);
  if (!props.open) return null;
  return (
    <div
      className="dsh-qa-modal"
      data-testid="qa-surface-modal"
      role="dialog"
      aria-modal="true"
      aria-label={props.title}
      onKeyDown={(event) => {
        if (
          event.key === "Tab" &&
          !event.defaultPrevented &&
          event.target instanceof Element &&
          event.target.closest('[role="dialog"]') === event.currentTarget
        )
          trapKeys(event, [event.currentTarget]);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        className={`dsh-qa-modal__panel${panelModifier(props)}`}
        data-testid="qa-surface-modal-panel"
      >
        <header
          className="dsh-qa-modal__head"
          data-testid="qa-surface-modal-head"
        >
          <h2
            className="dsh-qa-modal__title"
            data-testid="qa-surface-modal-title"
          >
            {props.title}
          </h2>
          <button
            ref={closeButton}
            type="button"
            className="dsh-qa-modal__close"
            data-testid="qa-surface-modal-close"
            aria-label={props.closeLabel}
            onClick={props.onClose}
          >
            <svg viewBox="0 0 14 14" aria-hidden="true">
              <path d="m3.5 3.5 7 7m0-7-7 7" />
            </svg>
          </button>
        </header>
        <div
          className="dsh-qa-modal__body"
          data-testid="qa-surface-modal-body"
          role={props.bodyLabel ? "region" : undefined}
          aria-label={props.bodyLabel}
          tabIndex={props.bodyLabel ? 0 : undefined}
        >
          {props.children}
        </div>
        {props.footer === undefined ? null : (
          <footer
            className="dsh-qa-modal__footer"
            data-testid="qa-surface-modal-footer"
          >
            {props.footer}
          </footer>
        )}
      </div>
    </div>
  );
}

function panelModifier(props: QaModalProps): string {
  const size = props.size ?? (props.wide === true ? "wide" : "default");
  return size === "default" ? "" : ` dsh-qa-modal__panel--${size}`;
}
