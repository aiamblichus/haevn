# Changelog

## [Unreleased]

## [v1.3.0] - 2026-11-29

### Highlights

- **Back up and restore, unattended**: `haevn backup` writes the whole archive (chats, media, metadata) into a directory, and `haevn restore` brings it back, on the same machine or a new one. See the Backup and Restore page.
- **Search on SQLite**: search runs on SQLite FTS5 in a file on disk instead of an in-memory index, uses a few MB instead of gigabytes on a large archive, and finds chats by model and tag (`model:sonnet`, `tag:"creative writing"`).
- **Fragments**: import recovered AI chats from Markdown files, with their rough dates kept as written.
- **Starmap**: a 3D map of your chats, laid out from embeddings of their AI metadata.
- **The CLI on npm**: `npm install --global @haevn/cli` installs the CLI of this release (npm had only 0.1.0).
- **Logs without chat content**, and `haevn logs` to read them from the terminal.

### Before you upgrade

- The upgrade cannot be undone: the database moves to a new version, the search index is rebuilt once in the new format, and logs written by earlier versions are cleared once. Export your archive first if you want a way back (Export All, or `haevn backup` after the upgrade).
- HAEVN's Google image permission changes: `*.googleusercontent.com` is narrowed to `lh3.googleusercontent.com`, and `lh3.google.com` is added (Google's image links pass through it). Chrome may ask you to accept the new permission before the extension runs again. The extension's policy also allows WebAssembly (`'wasm-unsafe-eval'`), which SQLite needs.
- Use the CLI of the same release as the extension: `haevn backup` and `haevn restore` check that both speak the same backup protocol.

### Known issues

- **Codex** imports drop some tool calls (`custom_tool_call`) and agent messages without saying so (HVN-190).
- **Claude Code**: a prompt you typed while the model was working (Claude Code records it as a queued command) is not imported (HVN-192).
- The archive page is hard to read below about 1,100 px wide: the sidebar does not collapse (HVN-194).
- On a site HAEVN does not support, the popup stays on "Analyzing page" instead of saying the site is unsupported (HVN-195).
- Checked before this release: syncing from Claude, ChatGPT and Gemini by hand, the other web providers with `haevn health`, and Claude Code, Codex and Pi imports. Not checked: the OpenRouter, ChatGPT and Claude export imports (no fresh export was on hand).
- Log lines written inside the extension's background workers (for example during a bulk sync's transform) reach the browser console only, not `haevn logs` or the Logs page (HVN-186).

### Added

- `haevn health` (and `haevnDebug.providerHealth()` in the archive console) checks each web provider you are signed in to: it fetches two recent chats, transforms them without saving, and tests them against one definition of a working chat. Your archive is never changed. The table holds no chat text, titles or ids, and the command exits 1 when Claude, ChatGPT or Gemini fails.
- Undo a delete: the archive shows "Deleted N chats — Undo" for the five minutes before deleted chats are removed for good.
- `haevn list --offset N` pages through the archive; the JSON output's `hasMore` says whether more chats follow.
- **Starmap**: an interactive 3D constellation of your chats in the archive, laid out from embeddings of their metadata (UMAP + clustering in a worker), with runtime controls, an embedding queue that can be paused, and rebuild controls.
- **Exporters**: single chats export as HAEVN JSON, HAEVN Markdown or Pi session JSONL (with thinking signatures); the CLI's exports go through the same exporters.
- **Search**: `id:` scoped queries in the archive.
- **Archive and viewer**: `g` opens a chat by id; the viewer header uses the metadata title; viewer widgets collapse; hover previews show the full metadata description.
- **OpenRouter** (import only): import an OpenRouter chatroom export (`.json`, one chat per chatroom) from the archive's import dialog or with `haevn import --format openrouter`. Replies keep their model, cost and tokens, readable reasoning shows as thinking, and importing the same export again replaces the chats instead of duplicating them.
- **CLI**: `haevn list --include-metadata` (`-m`) shows each chat's description, synopsis, categories or keywords; `haevn search` shows metadata (`--no-metadata` to hide it); formatted output includes the system prompt.

- **Backup and restore**: `haevn backup <dir>` writes the whole archive into a directory, unattended (it starts the CLI daemon when none is running), and keeps your previous backup until the new one is complete; `haevn restore <dir>` restores it. A backup that overlaps a restore exits 75 (try later) and leaves the previous backup as it was.
- **Fragments**: `haevn import --format fragment <file or folder>` (with `--dry-run` and `--assign-ids`) and the archive's Import dialog (drop `.md` files or a folder, check the plan, confirm) import recovered chats from Markdown. Fragments can declare `speakers.break` and `speakers.lead`; a chat with a rough date shows it as given ("c. Mar 2024", "undated") in the archive, exports and `haevn get`, and a re-imported HAEVN Markdown export keeps it.
- **Search**: `model:` and `tag:` operators for every provider (`model:sonnet`, `tag:"creative writing"`, `-tag:work`); ChatGPT and Grok chats are found by the model each reply used, and Claude chats, after a re-sync, by the model the conversation uses. A word starting with `model:` or `tag:` is an operator; quote it to search it as text.
- `haevn logs` prints the extension's log in the terminal (`-n`, `--level`, `--context`, `--match`, `--format json`); a level means that level and above, in the Logs page too.
- `haevn get <id> --include-media -o chat.md` saves the chat's images, video, audio and files into `chat-media/` beside it (with `-f json`, as base64); `haevn get <id> --all-branches` writes every branch in one file.
- A bulk sync logs a warning naming each chat it saved nothing for (a Claude chat with no text is skipped on purpose), so `haevn logs --level warn --match "saved nothing"` lists the skips.

### Changed

- **Search engine** (rebuilds the index once): search runs on SQLite FTS5 in a file the extension keeps on disk (OPFS) instead of Lunr in memory. On a large archive the search worker uses a few MB instead of more than a gigabyte, starts at once, and keeps answering during a rebuild. Phrases are exact, accents are folded (`cafe` finds `café`), a chat whose title matches is found even when no message does, and `word^N` is accepted and ignored. A query is limited to 100 words and phrases. The extension's policy now allows WebAssembly (`'wasm-unsafe-eval'`), which SQLite needs.
- **Search** (rebuilds the index once): `--limit` and the archive count chats, not messages, and both say when more chats matched (`hasMore` in the CLI's JSON); filters apply before the limit; a hyphen, colon or plus in a query no longer changes its meaning; long chats are searchable to the end (the 100,000-character cap is gone); `~N` is capped at 2; leaving out a phrase (`-"…"`) is refused rather than reversed.
- Search snippets mark every match and show up to three passages (`haevn search --context` is per passage); the viewer opens a branched chat on its current branch.
- The Markdown export of a branched chat writes the current branch (from the first message to the chat's current message) instead of every branch interleaved by time; `haevn export --all-branches` adds the others as `## Branch N` sections (a reading format, not importable).
- The extension no longer loads fonts from Google: they ship with the extension.
- The docs, README and settings say exactly what leaves your machine: the AI platforms you sync from, and an AI metadata or embeddings endpoint only if you turn it on and set one.
- Imports report chats that failed as errors instead of counting them as skipped.
- A search during an index rebuild says the index is rebuilding instead of showing no results; the CLI's `haevn search` fails with `INDEX_REBUILDING` and asks you to retry.

- **Logs**: HAEVN's logs no longer record your chat text, titles, search queries, file names, system prompts or AI-metadata prompts, only their shapes and sizes.
- **Gemini**: bulk sync is several times faster, and Gemini chats keep Gemini's own title (at most 100 characters) instead of the start of the first prompt.
- The docs and the export dialog call the HAEVN ZIP an export, not a backup.
- `haevn get` and `haevn branches` show the text of messages sent with attachments and mark media as `[image]` and so on; `haevn branches` shows tool calls as `[tool]` rows; `haevn search` gives no message ref to a hit on a chat's title or system prompt (fetch those with `haevn get CHAT`).
- The CLI's `~/.haevn/config.json`, which holds the API key, is readable only by you (0600, in a 0700 directory), and existing files are tightened the next time the daemon starts.
- The user guide was checked against every change since v1.2.1: install from the release ZIP, connecting the CLI, a Starmap page, and a privacy page that lists every permission.

### Fixed

- **Bulk sync**: a sync interrupted by an extension restart now finishes after it resumes, and fetches again any chat that was still being saved when the extension restarted. Before, a resumed sync with fewer chats left than it started with never finished, and chats in flight at the restart were silently skipped.
- **Bulk sync**: "Sync all" shows its progress and a working Stop from the moment you press it, while it is still looking for your chats (for Gemini that step can take a while). Before, the in-progress view and Stop appeared only once the chat list was known. A sync stopped or interrupted while looking for chats is never offered for resume.
- **ChatGPT**: a chat with many large images syncs. Before, the ChatGPT tab sent the conversation and every image in one message, and a chat over Chrome's 64 MiB message limit was not saved at all. Images are now downloaded one at a time and stored as files like the other providers' (chats synced before keep their images as they are until re-synced). A bulk sync also keeps its ChatGPT tab open until the last chat's images are downloaded.
- **Sync**: a request that fails with 404 or another client error (a ChatGPT image the site no longer has, for example) is no longer retried three times; a missing file costs one request instead of about 12 s. Timeouts, network errors, 408, 429 and server errors still retry.
- **Bulk sync**: a chat with a lot of images or files (over 64 MB with its media) no longer loses its after-save step. It was always saved and indexed, but the extension dropped the message that marks it synced, counts it and updates the open archive page, and logged `BLOCKED oversized worker message`.
- **Sync**: a failed request now says which one it was and how each attempt ended (`Failed to fetch [GET https://chatgpt.com/backend-api/conversation/…: 4 attempts: TypeError 2ms, …; total 9012ms; online]`), and the failed chat's ID is in the content tab's log, so a bulk-sync failure can be traced to its chat and its cause. After a 429 or 503 the extension backs off (3, 6, 12 s, or the server's `Retry-After`, capped at 60 s) instead of retrying every 3 s.
- **Logs**: the Capture level in the logs viewer now takes effect. Before, it was saved but ignored, so DEBUG lines filled the 1,000-entry log and pushed out the warnings and errors you meant to keep; now entries below the level are not recorded, and each extension context stops producing them.
- **AI metadata and embeddings**: a chat whose generation failed three times was never tried again. "Retry failed" beside the unprocessable count (metadata and Starmap) puts only those chats back in the queue, and changing the model, the URL or the extra parameters retries them too. The reply limit is 5,000 tokens (was 2,000), a leading `<think>` block in a reply is ignored, and "Extra request parameters (JSON)" passes your host's own switches with each request (for LM Studio, `{"reasoning_effort": "none"}` turns a model's thinking off).
- **Poe**: syncing saved every turn as the model's, because Poe no longer sends the field that names the author; your turns are yours again, a cleared context still starts a new section, and a failed reply keeps Poe's reason. Chats synced before this release were not affected.
- **Claude**: newer chats hide their thinking and send short summaries; HAEVN stored an empty thinking block and dropped the summaries. It now keeps the summaries. Re-sync (forced) chats synced since about October 2026 to recover them.
- **Open WebUI** (0.12): reasoning kept in the new structured form was dropped, and a failed generation lost its error; both are kept.
- **Qwen**: sync failed for signed-in users (Qwen now wants its session token on each request), and `haevn health` called it "not signed in".
- **Gemini**: bulk sync lists all your chats again. Gemini removed the sidebar list; HAEVN reads the list the way Gemini's own page does, a hundred chats per request, without opening or scrolling anything.
- **AI Studio**: the library list failed (it read the page before the table rendered, with selectors that no longer match).
- A failed sync now shows its error in the popup and in the archive's header; both used to drop it, so a failed re-sync looked like success. Import-only chats no longer offer Open at Provider, and the Claude Code import dialog no longer lists the Claude backup format.
- The Providers view's Import opens on that provider's format; import-only chats no longer offer Sync Now; Grok appears in the Providers view; the Gallery filter lists every provider; Claude Code chats get their own icon and are no longer counted as Claude.
- SQLite no longer logs "Ignoring inability to install 'opfs' sqlite3_vfs" at every search worker start.
- A DeepSeek sign-in token that fails to parse, and a Claude Code session line that fails to parse, are no longer written to the log.
- A search worker restart during a bulk sync or import no longer leaves the chats it updated unindexed: the window to catch up is kept in the database and paid at the next start. The unused `lunrIndex` table is removed (database version 21).
- The CLI refuses a negative `--offset`, `--limit`, `--context`, `--head` or `--tail` in either form (`--offset -1` was read as page 1), and `haevn get --head/--tail` trims JSON output as it trims Markdown.
- Claude and Qwen syncs no longer download files that nothing shows, and a Qwen assistant message's generated images line up with the images downloaded for it (an attached file could take the first image's place).
- The Manifesto view no longer repaints every frame while it is open, and its animations stop when the system asks for reduced motion.
- A re-sync whose image download fails keeps the image already stored for that message, instead of replacing it with a link to the platform (which may no longer have it).
- The export dialog and the ZIP's manifest count the chats written: with some skipped, they no longer say "2 exported" for 1 ("1 chat", not "1 chats").
- Provider counts leave out deleted chats, and show the last count instead of 0 while recounting.
- Error, saved and warning boxes in settings, import, metadata and export follow the dark theme.
- Chats stored before the v17 layout change (messages inside the chat record) now move to the messages table once, at startup, in batches; nothing moved them before, so AI metadata got an empty excerpt for them. Until a chat has moved, an export skips it and says so ("N with messages not moved to the new layout yet"), and AI metadata waits for it, instead of writing it empty.
- The Starmap opens on large archives. Its embeddings crossed a message to the layout worker as JSON (about 70 MB at 2,500 chats), past Chrome's 64 MiB limit; the worker now reads them itself, and only positions and labels reach the page (about 2 MB).
- An idle archive tab no longer uses about 14% CPU: the logo's glow animated a filter on the main thread and now pulses on the compositor (and stops under reduced motion). The five-minute embedding refresh no longer loads every vector into memory to compare fingerprints.
- **Media on disk**: re-syncing a Poe, Gemini or AI Studio chat stored all its images again under new names, and nothing removed the old copies (2.3 GB of 3.6 GB on one archive). Message ids are now stable, so a re-sync overwrites. The Janitor sweeps media files that no message refers to once a day; the first sweep waits a day after the update, and `haevnDebug.mediaSweep()` shows what it would delete. It never touches a file younger than a day, a chat saved in the last day, or a chat whose media is only a link (a failed download, where the local file may be the only copy).
- A chat synced on its own is found and marked correctly by search right away, not only after a rebuild; a rebuild leaves deleted chats out of its count and says when it fails.
- The archive's "search index incomplete" notice and the metadata failure box fit the dark theme.
- The archive's search-rebuild notice follows the rebuild and clears when it ends, in the dark theme; viewer search highlighting no longer breaks links or entities; opening a chat with inline handlers no longer logs CSP errors; focus stays on a disabled branch arrow.
- A search typed with punctuation (`word,`) finds the bare word, and the prefix fallback ignores it too; snippets stay on the match in text with a capital İ.
- Search finds a word followed by punctuation (`word,` `(word)` `word.`) and words in any script; titles weigh the same in every part of the index. The search index rebuilds once after this update, and a search made during it says so.
- A paused export can be cancelled, and closing the export dialog while an export runs asks first instead of leaving exporting locked; the archive answers normally while the popup is open.
- An export no longer leaves a full copy of the archive in the extension's storage: its staging files and ZIP are deleted once the download settles, or when it fails or is cancelled, and leftovers older than a day are swept.
- Pausing a bulk export no longer drops the rest of the batch (up to 99 chats) or a chat's media from the ZIP; a paused and resumed export now finishes and downloads; cancelling, also while paused, releases the operation lock; an export or import that runs longer than 10 minutes no longer loses its completion.
- `haevn` no longer passes terminal control characters from a conversation to the terminal: text output shows them as U+FFFD, and JSON output escapes them.
- Search results in the archive no longer render a conversation's markup: snippets are escaped before their matches are marked.
- A search hit only in an assistant's reply now returns the result.
- `haevn list` and `haevn search` refuse a `--limit` or `--context` that is not a whole number, instead of silently using the default.
- A chat saved, changed or deleted while the search index rebuilds is no longer left out of the index (the rebuild pages by chat id and indexes the chats added during it).
- `haevn info --generate` no longer leaves the chat queued for a second generation, and `haevn import` queues AI metadata for the imported chats when auto-generate is on.
- `haevn import` takes the operation lock (it fails with "Another operation is running" during a bulk sync or an import), indexes small imports as it saves them so search keeps answering, seeds metadata from HAEVN exports, and exits 1 with `index=failed` if indexing could not run; `haevn info` metadata edits queue the same embedding update as the archive.
- A failed search-index rebuild is no longer silent: search says the index is incomplete, and reloading the extension rebuilds it; a rebuild can no longer be corrupted by a pending index write or a second rebuild request.
- The CLI bridge stops reconnecting when another extension takes over the daemon connection, and retries slowly after a rejected key.
- Exports release the file only after Chrome has finished downloading it.
- ChatGPT and Open WebUI imports from the archive page now reach search (the bulk-indexing step failed silently).
- Deleted chats no longer appear in search or on the starmap.
- Hard delete removes a chat's embeddings and queue rows.
- The CLI daemon no longer fails your request when an unrelated connection closes.
- Claude Code tool results export with their tool name; Qwen token counts are saved under the right field; a chat in a HAEVN ZIP without an id gets one.
- Poe keeps inline images when attachments are missing; attachment types are inferred better for thumbnails; multi-word search behaves as documented; the Grok logo shows on the dark UI.
- **Claude Code**: sessions written by current versions of Claude Code import as one conversation again. Before, the viewer showed only the last answer. Import a session again to repair it.
- **Grok**: bulk sync lists all your chats, not only the first 60.
- The archive's Delete button is reachable on every row; on rows with six actions it was cut off, and tabbing to it scrolled the list sideways.
- "Queue existing chats without metadata" and "Rebuild all" start generating at once; before, the chats were queued and nothing processed them until something else woke the queue.
- **Gemini**: generated images and images you uploaded are saved into the archive at full size, in bulk syncs too, instead of links that stopped working; the hidden "You said" label no longer appears in your messages or titles; when a picture cannot be stored, the bulk sync's summary counts it. To repair chats synced before, sync them again with "Overwrite existing" on.
- **ChatGPT**: chats keep the model's reasoning steps and the "Thought for N s" label, no longer store the empty replies ChatGPT writes between turns, and show browsing summaries as text. Re-sync a chat to update it.
- Bulk sync no longer fetches each chat twice.
- Chats missing from the archive under the "Modified Time" sort (some imports, DeepSeek) are listed again.
- Search no longer misses a chat synced after its background worker restarted, and no longer says "rebuilding" when nothing is.
- The deleted-chats cleanup waits while a restore, an import, a sync or an export runs, never removes the media of a chat one of them may have just written, and no longer removes a chat a restore or a sync brought back. A HAEVN ZIP import no longer overwrites the media of chats it skips, and an AI metadata run no longer overwrites metadata written meanwhile.
- `haevn health` no longer fails a Claude chat that sync skips because it has no text (it warns), and gives Gemini and AI Studio 120 s by default.
- `haevn branches` and `haevn get -m` work on chats with large inline images; a reply too large to send says so.
- A Markdown import whose front matter names a provider in another case (`Gemini`) is stored under the provider's id. Dropping a file beside the Import dialog's drop zone no longer opens it in the tab, and dropping more files on the fragment dialog adds them.

## [v1.2.1] - 2026-03-27

### Added

- Archive search result actions now include a direct "Edit metadata" shortcut.
- Metadata modal now shows failed queue item diagnostics with a "Reset and retry" action.

### Changed

- Metadata generation prompts are now budgeted and trimmed to avoid oversized LLM requests.
- Metadata failure events/status now include retry counters and terminal failure state.

### Fixed

- Metadata queue failures now become terminal after max retries instead of retrying forever.
- Terminal metadata failures are preserved across startup resets until explicitly reset.

## [v1.2.0] - 2026-03-26

### Added

- AI-powered chat metadata generation and management
- Descriptive metadata categories and category-aware archive filtering
- Metadata queue controls, including a rebuild-all action
- Chat hover preview popover in Options/archive views
- CLI `info` command with chat metadata management
- CLI bridge toggle and support for importing media formats
- Automated CLI npm publishing/release workflow support
- YAML frontmatter transcript output for markdown exports

### Changed

- Improved metadata conversation sampling and titles in search results
- Refined metadata queue controls and archive hover preview behavior
- Improved CLI `get` output with system prompt labeling and `--skip-system`
- Added staged lint/build git hooks to tighten pre-commit quality gates

### Fixed

- Metadata queue alarm synchronization in background scheduling
- Metadata modal category handling in settings/options flows
- Documentation fixes for search/import guidance and MDX rendering issues

## [v1.1.0] - 2026-03-23

### Added

#### CLI Integration (Major Feature)
- **WebSocket-based CLI daemon** - Query your HAEVN archive from the terminal
  - New `haevn` CLI tool with search, list, get, branches, export, and import commands
  - WebSocket daemon architecture for reliable extension communication
  - Configurable port and API key authentication
  - CLI settings UI in Options page (port configuration + API key management)
  - Self-managed daemon process independent of service worker lifecycle

#### Import Capabilities
- **CLI import command** - Ingest local conversation files into HAEVN archive
  - Support for Claude Code session transcripts (`--format claude_code`)
  - Support for PI format transcripts
  - Support for Codex format (stubbed, encrypted reasoning skipped)
  - Multiple file import with overwrite control
  - Optional index skip for bulk imports
- **Import-only providers** - New provider type for non-sync platforms
  - Claude Code provider card
  - PI provider card
  - Codex provider card

#### Search Enhancements
- **Relaxed matching** - More forgiving search with fuzzy term matching
- **Configurable snippet context** - Adjustable context window around search matches
- **Model information in results** - Shows AI model names in list and search output

#### CLI Output Improvements
- **Branch-aware metrics** - List shows branch counts and conversation complexity
- **Short message refs** - Compact message identifiers in branches/search/get output
- **Head/tail flags** - `--head N` and `--tail N` flags for get command to paginate long conversations
- **Model display** - Shows first model name alongside platform in list output
- **Include-thinking flag** - `--include-thinking` for get command with markdown thinking blocks

### Changed

#### Database Schema (Breaking Change)
- **Messages table extraction** - Migrated chat messages from monolithic storage to dedicated table
  - Eliminates service worker crashes when loading large chats (10-50 MB)
  - Two-phase lazy migration with background batch processor
  - New repository API: `getChat()` (metadata only), `getChatWithMessages()`, `getPrimaryBranchMessages()`, `getBranchMessages()`, `getChatMessagePage()`
  - Legacy fallback during migration period
  - **Note**: First startup after upgrade will trigger background migration

### Fixed

#### Bulk Sync
- **Concurrent tick race condition** - Fixed interleaved progress updates and duplicate processing
- **Stuck SYNCING indicator** - Indicator now reliably clears after cancel or completion

#### ChatGPT Platform
- **Stale authentication tokens** - Added 45-minute TTL with automatic refresh on 401 errors
- **Lost content script context** - Recovery logic re-establishes content script after SPA navigation
- **Message channel closed errors** - Automatic retry with content script re-injection

#### CLI
- **Service worker crash on large lists** - Streaming scan replaces memory-heavy toArray() for non-indexed sorts
- **List ID truncation** - Full chat IDs now displayed (was truncated to 14 chars)
- **Platform column width** - Widened to 10 chars to prevent clipping (e.g., 'openwebui')
- **Empty message rendering** - Filtered out tool calls and image-only uploads that showed as empty stubs
- **WebSocket reconnection** - Graduated retry schedule (2s/10s/20s) covering full alarm cycle
- **Header crash** - Fixed "Invalid count value" when chat ID + title exceeded 54 characters

#### Infrastructure
- **pnpm consistency** - Migrated all npm references to pnpm across GitHub Actions and scripts
- **Documentation build** - Fixed MDX syntax errors blocking documentation site builds
- **Git ignore** - Corrected gitignore patterns

### Technical

#### Architecture
- Replaced Chrome Native Messaging with WebSocket daemon (fixes lifecycle inversion)
- Added `wsBridge.ts` for outbound WebSocket client with alarm-based reconnect
- Removed `nativeMessaging.ts` and 'nativeMessaging' permission
- New message actions: `getCliSettings`, `setCliPort`, `regenerateCliApiKey`

#### Dependencies
- Added `ws` and `@types/ws` for WebSocket support
- New CLI package structure with daemon server, HTTP client, and config management

#### Documentation
- CLI user guide and developer documentation
- Import format documentation
- Track 05 spec for messages table extraction

All notable changes to HAEVN will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2025-01-XX

### Added
- Initial public release of HAEVN Chat Exporter
- Support for 10 LLM platforms: Claude, ChatGPT, Gemini, Poe, Qwen, DeepSeek, AI Studio, Grok, Open WebUI, and Claude Code (import)
- Unified local archive with canonical HAEVN.Chat format
- Full-text search across all conversations using Lunr.js
- Bulk sync from all supported platforms
- Export to multiple formats (JSON, Markdown, HTML)
- Import from various sources
- OPFS-based media storage for images and attachments
- Real-time sync status and progress tracking
- Advanced search with filters and sorting
- Conversation tree visualization for branched chats
- Gallery view for media attachments
- Statistics and analytics dashboard
- Automated cleanup with soft-delete and janitor service
- Debug portal for troubleshooting

### Technical
- Manifest V3 Chrome Extension
- TypeScript 5.9.3 with strict mode
- React 18.3 with Tailwind CSS and shadcn/ui
- Dexie for IndexedDB persistence
- Three-tier worker architecture (Service Worker → Offscreen → Web Workers)
- Event-driven UI updates
- Plugin architecture for platform providers

---

## Release Process

This project uses automated releases via GitHub Actions. To create a new release:

1. **Update version manually** in `package.json` and `src/manifest.json`
2. **Commit changes**: `git commit -am "chore: bump version to x.y.z"`
3. **Create and push tag**: 
   ```bash
   git tag -a vx.y.z -m "Release version x.y.z"
   git push origin vx.y.z
   ```
4. **GitHub Actions will**:
   - Run tests
   - Build the extension
   - Create a ZIP artifact
   - Generate changelog from commits
   - Create GitHub Release with attached ZIP
   - Update CHANGELOG.md

Or use the manual workflow dispatch from GitHub Actions UI.

---

For older releases and detailed commit history, see [GitHub Releases](https://github.com/YOUR_USERNAME/haevn/releases).
