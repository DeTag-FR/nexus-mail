<p align="center">
  <img src="assets/logo.png" width="120" alt="Nexus Mail">
</p>

<h1 align="center">Nexus Mail</h1>

<p align="center">
  A desktop client for Infomaniak: mail, calendars, contacts, tasks, kChat and kDrive in one window.
</p>

<p align="center">
  <a href="https://github.com/DeTag-FR/nexus-mail/releases/latest"><img src="https://img.shields.io/github/v/release/DeTag-FR/nexus-mail?label=release" alt="Latest release"></a>
  <a href="https://github.com/DeTag-FR/nexus-mail/actions/workflows/ci.yml"><img src="https://github.com/DeTag-FR/nexus-mail/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey" alt="macOS | Windows">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Shield%201.0.0-blue" alt="PolyForm Shield 1.0.0"></a>
  <img src="https://img.shields.io/badge/languages-FR%20%7C%20DE%20%7C%20IT%20%7C%20EN-blue" alt="FR | DE | IT | EN">
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#building-from-source">Build from source</a>
</p>

---

Nexus is built for people who live in Infomaniak's kSuite / Service Mail and want a native-feeling app instead of a stack of browser tabs. You paste one API token. Nexus discovers your mailboxes, then sets up mail, calendars and contacts for each one.

It is an unofficial project, not affiliated with Infomaniak.

## Features

**Mail**
- Conversations grouped by thread, with search across all folders
- One sending identity per Infomaniak signature, picked automatically when you reply from an alias
- Calendar invitations in the reader: accept, maybe, decline; cancellations applied to your calendar
- Remote images blocked by default, mail HTML sanitised and rendered in a sandboxed frame
- Out-of-office, reply templates and allowed / blocked senders, managed from the app
- Attach large files through SwissTransfer, shorten links with chk.me

**Calendar and tasks**
- Day, week, month and agenda views over CalDAV
- Recurring events, including custom weekdays ("every day except Friday")
- Your own categories and colours, with a default category
- kMeet link in one click
- Tasks from any CalDAV list that supports VTODO, with quick entry ("Call the bank tomorrow")

**Contacts**
- CardDAV address books, with address autocompletion in the composer

**kChat and kDrive**
- Channels, direct messages, threads, reactions and files, with desktop notifications
- Browse, search, upload and download kDrive files (large uploads are sent in chunks)

**AI assistant**
- A chat panel, plus "Summarise" on a mail conversation or a kChat channel
- Works with Infomaniak AI Tools or a local [Ollama](https://ollama.com) server

**Everywhere**
- Interface in French, German, Italian and English (follows the system language by default)
- Light and dark themes, keyboard shortcuts, command palette (<kbd>⌘</kbd> <kbd>K</kbd> / <kbd>Ctrl</kbd> <kbd>K</kbd>)
- Keeps running in the menu bar / notification area, optional launch at login
- In-app update check

External CalDAV calendars (iCloud, Nextcloud, Fastmail…) can be added alongside your Infomaniak account.

## Install

Download the latest version from the [Releases page](https://github.com/DeTag-FR/nexus-mail/releases/latest).

| Platform | File |
|---|---|
| macOS, Apple silicon | `Nexus-<version>-arm64.dmg` |
| macOS, Intel | `Nexus-<version>.dmg` |
| Windows (x64 and ARM) | `Nexus Setup <version>.exe` |

**macOS:** the app is not signed with an Apple Developer ID nor notarised yet, so macOS blocks it the first time. After copying Nexus to *Applications*, either go to *System Settings › Privacy & Security* and click *Open Anyway*, or run once in Terminal:

```bash
xattr -dr com.apple.quarantine /Applications/Nexus.app
```

Updates are announced in the app and downloaded from this page (the same step applies after each update).

**Windows:** the installer is not code-signed, so SmartScreen may show a warning (*More info › Run anyway*). Updates install themselves on the next restart.

## Getting started

1. In the Infomaniak Manager, [create an API token](https://manager.infomaniak.com/v3/ng/accounts/token/list) with no expiry. Ticking « All » covers everything; otherwise tick these scopes:
   - required: `user_info`, `workspace:mail`
   - mail settings, calendars and contacts: `user_password`, `mail`, `workspace:contact`, `workspace:calendar`
   - optional, per feature: `drive` (kDrive), `kchat` (kChat), `ai-tools` (Assistant), `chk` (chk.me short links)

   Nexus checks each access when you paste the token and tells you which ones are missing.
2. Open Nexus, choose **Infomaniak account** and paste the token.
3. Untick the mailboxes you don't want, then confirm. Each mailbox becomes an account in Nexus. Calendars and contacts are attached to your main mailbox.

The token is stored encrypted by the operating system (Keychain on macOS, DPAPI on Windows) and never leaves the main process.

## How it talks to Infomaniak

| What | How |
|---|---|
| Mail | Infomaniak Mail API (token), IMAP / SMTP as a fallback for older accounts |
| Calendars, tasks | CalDAV (`sync.infomaniak.com` or any CalDAV server) |
| Contacts | CardDAV |
| Signatures, out-of-office, sender lists | Infomaniak REST API |
| kChat | kChat API (Mattermost v4) |
| kDrive, SwissTransfer, chk.me, AI Tools | Infomaniak REST APIs |

Some of these endpoints are not publicly documented. Nexus uses them the same way Infomaniak's official apps and open-source MCP servers do. Notes are in [`docs/infomaniak-pim-api.md`](docs/infomaniak-pim-api.md).

## Building from source

You need Node.js 24 or later and npm.

```bash
git clone https://github.com/DeTag-FR/nexus-mail.git
cd nexus-mail
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm run dev` | Start the app with hot reload |
| `npm run typecheck` | Type-check the main process and the interface |
| `npm run test:dav` | iCalendar / vCard / iTIP tests, run in four time zones |
| `npm run build` | Production build into `out/` |
| `npm run dist:mac` | macOS `.dmg` into `release/` |
| `npm run dist:win` | Windows installer into `release/` (best run on Windows) |

Pushing a `v*` tag that matches the version in `package.json` builds both platforms on GitHub Actions and publishes a release.

### Project layout

```
src/
  main/       Electron main process: mail, DAV, Infomaniak APIs, notifications, updates
  preload/    The only bridge to the interface (typed invoke / events)
  renderer/   React interface, one folder per module (mail, calendar, contacts, tasks, kchat, kdrive, assistant, settings)
  shared/     Types, the IPC contract and translations shared by both sides
tests/dav/    Tests for the pure iCalendar / vCard / iTIP modules
docs/         API notes and the translation guide
```

Electron, React and TypeScript, with no native dependencies, so the build stays simple on both platforms. Translations live next to each module. Adding or fixing one is described in [`docs/i18n.md`](docs/i18n.md).

## Status

Nexus is in early development (0.x). It runs on real Infomaniak accounts, but some write operations (Mail API, kChat, SwissTransfer) have been tested less than reading. See the [roadmap](ROADMAP.md) for what comes next: reliability and an offline cache, reply tracking, per-client folders, and an assistant grounded in your mail and kDrive.

Bug reports and pull requests are welcome. Please open an issue first for larger changes. By submitting a contribution, you agree that DeTag SAS may distribute it as part of Nexus under the PolyForm Shield License or any other licence.

## Licence

Copyright 2026 DeTag SAS. Nexus is source-available under the [PolyForm Shield License 1.0.0](LICENSE); see [NOTICE](NOTICE).

In short, and the licence text is what counts:
- You may use Nexus for free, privately or at work, read its code, change it and share your changes.
- You may not use it to provide a product that competes with Nexus or with any product DeTag provides using it, for example by selling it, or a modified version, as your own mail client.

For any other arrangement, such as a commercial licence, contact DeTag SAS through [detag.fr](https://detag.fr).

Infomaniak, kSuite, kChat, kDrive, kMeet and SwissTransfer are trademarks of Infomaniak Network SA. This project is not affiliated with or endorsed by Infomaniak.
