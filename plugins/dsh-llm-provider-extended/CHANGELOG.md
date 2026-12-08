## 0.4.1 (2026-12-08)

### 🩹 Fixes

- Support DeepSeek Harness 0.2.2-rc.5 and resolve the host release consistently across plugins. ([cac570d7](https://github.com/xarleyn/dsh-plugins/commit/cac570d7))
- Cancel chat requests promptly while the credential store is still resolving their key. ([1463332f](https://github.com/xarleyn/dsh-plugins/commit/1463332f))

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-kit to 0.9.0

### ❤️ Thank You

- xarleyn @xarleyn

## 0.4.0 (2026-11-16)

### 🚀 Features

- Support DeepSeek Harness 0.2.2-rc.3 and Cordis 4.1. Plugins that use the new session, delegation or provider error APIs require this Host line. ([7e758d8a](https://github.com/xarleyn/dsh-plugins/commit/7e758d8a))

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-kit to 0.8.1

### ❤️ Thank You

- xarleyn @xarleyn

## 0.3.0 (2026-11-13)

### 🚀 Features

- Add optional local request masking for chat providers, with built-in rules for client names, contact details and monetary amounts, custom dictionaries and format masks, and a settings preview. Restore echoed placeholders in streamed chat replies and re-mask the saved reply on subsequent protected turns. ([6e0f4521](https://github.com/xarleyn/dsh-plugins/commit/6e0f4521))

### ❤️ Thank You

- xarleyn @xarleyn

## 0.2.2 (2026-11-09)

### 🩹 Fixes

- Declare the compatible Cordis 4.0 host line so a clean installation selects a ([e738cda8](https://github.com/xarleyn/dsh-plugins/commit/e738cda8))
  version compatible with the supported plugin loader.

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-log to 0.4.3
- Updated @yadsh/dsh-plugin-kit to 0.7.0

### ❤️ Thank You

- xarleyn @xarleyn

## 0.2.1 (2026-10-27)

### 🩹 Fixes

- Build the workspace against DeepSeek Harness 0.2.1-rc.3 and widen the published Host support to the whole 0.1.7-to-0.3.0 line. ([2a16d478](https://github.com/xarleyn/dsh-plugins/commit/2a16d478))

  The dependency graph is made homogeneous rather than re-typed: the workspace root declares the 26 Host packages that peer resolution pulls in on its own as development roots through `catalog:dsh-dev`, that catalog gains the ten keys the set was missing, and every development pin moves to `0.2.1-rc.3`. Without those roots the same install keeps 26 packages at 0.1.7-rc.2 and reports conflicting peers, because a catalog entry only reaches a package some dependency edge actually names.

  Each package now declares `>=0.1.7-rc.2 <0.3.0-0` as its supported Host range. The ceiling is written as `-0` so that the host's `includePrerelease` comparison cannot let a release candidate of the next minor line inside it. `compatibility.json` keeps `testedReleases` at `0.1.7-rc.2`: the range says what is supported, the list says what was verified, and acceptance against a real 0.2.1-rc.3 host has not run yet.

  The lockfile is deduplicated as part of the same change, which the workspace dependency rules require.

### ❤️ Thank You

- xarleyn

## 0.2.0 (2026-10-24)

### 🚀 Features

- Support one shared LLM provider credential with stable per-account request identities for DeepSeek user and KV-cache isolation, including verified delegated requests. ([64731c80](https://github.com/xarleyn/dsh-plugins/commit/64731c80))

### 🩹 Fixes

- Share readable operator settings controls and responsive form layouts across nine plugin configuration pages. Allow authenticated web fetch rules to save a zero redirect limit. ([a3e2badb](https://github.com/xarleyn/dsh-plugins/commit/a3e2badb))

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-kit to 0.6.0

### ❤️ Thank You

- xarleyn @xarleyn

## 0.1.0 (2026-10-11)

### 🚀 Features

- Add a full DSH provider adapter with provider/model generation defaults, a custom Plugins configuration body and native typed System One decision requests. ([23464b63](https://github.com/xarleyn/dsh-plugins/commit/23464b63))

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-log to 0.4.2
- Updated @yadsh/dsh-plugin-kit to 0.5.1

### ❤️ Thank You

- xarleyn @xarleyn