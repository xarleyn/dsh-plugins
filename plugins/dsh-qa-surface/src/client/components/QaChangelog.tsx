/**
 * The client bundles the curated changelog. Build and test configs inject
 * QA_VERSION from package.json. The changelog may describe the next planned
 * version before Nx materializes it in CHANGELOG.md. The release bump makes
 * that entry current. Group planned notes by implementation date, newest first.
 */
import { QA_CHANGELOG_ARCHIVE } from "./qa-changelog-archive.js";
import { QA_CHANGELOG_RECENT } from "./qa-changelog-recent.js";

declare const __DSH_QA_VERSION__: string;
export const QA_VERSION = __DSH_QA_VERSION__;

export interface QaChangelogSection {
  readonly title: string;
  readonly items: readonly string[];
}

interface QaChangelogDay {
  readonly date: string;
  readonly sections: readonly QaChangelogSection[];
}

export type QaChangelogEntry = { readonly version: string } & (
  QaChangelogDay | { readonly days: readonly QaChangelogDay[] }
);

export const QA_CHANGELOG: readonly QaChangelogEntry[] = [
  ...QA_CHANGELOG_RECENT,
  ...QA_CHANGELOG_ARCHIVE,
];
