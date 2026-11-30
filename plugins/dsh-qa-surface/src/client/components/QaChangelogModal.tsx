import { QA_CHANGELOG, QA_VERSION } from "./QaChangelog.js";
import { QaChangelogVersion } from "./QaChangelogVersion.js";
import { QaModal } from "./QaModal.js";

/** Props of the {@link QaChangelogModal} dialog. */
export interface QaChangelogModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

/**
 * The version/changelog dialog opened from the sidebar footer. Rendering is
 * a no-op while closed; Escape and a backdrop click close it.
 */
export function QaChangelogModal(props: QaChangelogModalProps) {
  return (
    <QaModal
      open={props.open}
      title="История версий"
      closeLabel="Закрыть историю версий"
      onClose={props.onClose}
      // The entries are full sentences; the shared panel width strands one or
      // two words on every second line.
      wide
    >
      {QA_CHANGELOG.map((entry) => (
        <QaChangelogVersion
          key={entry.version}
          entry={entry}
          current={entry.version === QA_VERSION}
        />
      ))}
    </QaModal>
  );
}
