## 0.1.3 (2026-12-08)

### 🩹 Fixes

- Support DeepSeek Harness 0.2.2-rc.5 and resolve the host release consistently across plugins. ([cac570d7](https://github.com/xarleyn/dsh-plugins/commit/cac570d7))
- Report a loading service when its readiness endpoint returns HTTP 503 with an empty or plain-text body. ([4c424019](https://github.com/xarleyn/dsh-plugins/commit/4c424019))

### ❤️ Thank You

- xarleyn @xarleyn

## 0.1.2 (2026-11-16)

### 🩹 Fixes

- Support DeepSeek Harness 0.2.2-rc.3 and Cordis 4.1. Plugins that use the new session, delegation or provider error APIs require this Host line. ([7e758d8a](https://github.com/xarleyn/dsh-plugins/commit/7e758d8a))

### ❤️ Thank You

- xarleyn @xarleyn

## 0.1.1 (2026-11-09)

### 🩹 Fixes

- Declare the compatible Cordis 4.0 host line so a clean installation selects a ([e738cda8](https://github.com/xarleyn/dsh-plugins/commit/e738cda8))
  version compatible with the supported plugin loader.

### 🧱 Updated Dependencies

- Updated @yadsh/dsh-plugin-log to 0.4.3

### ❤️ Thank You

- xarleyn @xarleyn

## 0.1.0 (2026-10-27)

### 🚀 Features

- Add Humanizer prose rewriting and service status tools with bounded HTTP requests, paragraph grouping, cancellation, context preflight, and number and protected phrase checks. ([94ad1025](https://github.com/xarleyn/dsh-plugins/commit/94ad1025))

### ❤️ Thank You

- xarleyn @xarleyn