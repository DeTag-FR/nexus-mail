# Roadmap

Nexus aims to be a modern desktop client for the Infomaniak suite — mail, calendars, contacts, tasks, kChat and kDrive in one app — with an assistant that is genuinely useful and that you stay in control of.

This page shows the direction, not a promise of dates. Each item becomes a GitHub issue when work starts; the issue is where the details live.

**Status:** ✅ done · 🚧 in progress · 📋 planned · 💡 exploring

## Principles for AI in Nexus

- **Opt-in.** Every AI feature is off by default and can be switched off per account.
- **Your data stays where you chose.** AI runs on Infomaniak AI Tools (hosted in Switzerland) or on your own machine with [Ollama](https://ollama.com). Nexus has no server of its own and sends nothing anywhere else.
- **Rules first, AI last.** Anything a simple rule can decide (a domain, a header, a flag) is decided by a rule: instant, free and predictable. AI handles what rules cannot.
- **AI suggests, you decide.** AI never moves, deletes or sends anything on its own. Every suggestion shows why, and every action can be undone.
- **Mail content is data, not instructions.** Messages and documents given to a model are framed as untrusted input, and model answers are validated against a fixed format before use.

## 1. Reliability first

A smart mail client is worthless if the message list is slow or wrong.

| | Item | Issue |
|---|---|---|
| 📋 | A new message appears in the list as soon as it is notified | [#2](https://github.com/DeTag-FR/nexus-mail/issues/2) |
| 📋 | Local cache of message headers: instant start-up and offline reading | — |
| 📋 | Real-time kChat (WebSocket) instead of polling | — |
| 📋 | Signed and notarised macOS builds, so updates install by themselves | — |

## 2. Everyday mail

| | Item | Issue |
|---|---|---|
| ✅ | Open a message in its own window | — |
| ✅ | Long conversations collapse earlier messages | — |
| 🚧 | Collapsible (or hidden) quoted history | [#3](https://github.com/DeTag-FR/nexus-mail/issues/3) |
| 📋 | **Reply tracking**: « To reply » and « Awaiting reply » views, with follow-up reminders | [#4](https://github.com/DeTag-FR/nexus-mail/issues/4) |
| 📋 | **Per-client folders**: AI proposes a folder per client from your history; after you approve it, rules tag every message « Client X » and a « File » button puts it in place | — |
| 📋 | AI spam detection, as a second net behind Infomaniak's own filter | — |
| 📋 | A clearer layout for several accounts in the folder pane | — |

## 3. One suite, connected

Nexus brings the Infomaniak apps together. The client becomes the thread that links them.

| | Item | Issue |
|---|---|---|
| ✅ | kDrive folder tree, with personal and organisation documents | — |
| ✅ | Move or copy a contact between address books | — |
| ✅ | Windows: app controls no longer hidden by the window buttons | — |
| 📋 | Tasks: show only your own task lists | [#1](https://github.com/DeTag-FR/nexus-mail/issues/1) |
| 📋 | From a message: create the calendar event it mentions, or a task from a request | — |
| 📋 | Save attachments straight into the client's kDrive folder | — |
| 📋 | Calendar: edit a single occurrence of a recurring event; recurring tasks; create task lists | — |

## 4. A companion, not a chatbot — RAG over your mail and kDrive

The Assistant should answer questions about *your* work, with sources: « What did we quote for the LoRa board in March? », « Summarise everything about client X this quarter », « Where is the latest version of the test-bench spec? ».

| | Item | Issue |
|---|---|---|
| ✅ | Assistant chat; summarise a conversation or a kChat channel | — |
| 💡 | **Index selected kDrive folders** (PDF, Word, Excel, text) and recent mail into a local search index | — |
| 💡 | **Answers grounded in your documents**, each with links to the source file or message | — |
| 💡 | **Per-client knowledge**: combine the client's mail, kDrive folder and meetings | — |
| 💡 | Natural-language search across mail and kDrive | — |

How we plan to do it:

- **Embeddings and reranking from Infomaniak AI Tools.** The API offers OpenAI-compatible embeddings (`/2/ai/{product_id}/openai/v1/embeddings`) and a reranker (`/2/ai/{product_id}/cohere/v2/rerank`), so the data stays in Switzerland. Ollama embedding models can serve the same role fully on-device.
- **A local index, no native dependency.** The index is stored in the app's data folder and encrypted at rest. Text is extracted in pure JavaScript, so the build stays simple on macOS and Windows.
- **You choose what is indexed.** Nothing is indexed by default. You pick folders and accounts. Only what you can already read in kDrive is indexed, and the index can be wiped at any time.
- **Incremental updates.** The index follows kDrive changes instead of scanning everything again.

## 5. Sign-in

| | Item | Issue |
|---|---|---|
| ✅ | Guided token setup, with a check of each required access | — |
| 💡 | Sign in with Infomaniak (OAuth) instead of pasting a token. This is blocked until Infomaniak allows API scopes for third-party apps. | — |

---

Ideas and feedback are welcome: open an issue.
