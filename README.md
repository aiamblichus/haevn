# HAEVN

<div align="center">

![HAEVN Logo](./assets/banner.png)

A Chrome extension and CLI that keep your AI conversations from nine web platforms, and five more file-based sources, in one local archive. Full-text search, AI metadata, a starmap view, unattended backup and terminal access.

[![Chrome Extension](https://img.shields.io/badge/Chrome-Extension-4285F4?logo=google-chrome&logoColor=white)](https://github.com/aiamblichus/haevn/releases/latest)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**Own your AI conversation history. Search across platforms. Back up unattended. Restore exactly. Never lose context.**

</div>

---

## Overview

HAEVN is a Chrome Manifest V3 extension that syncs AI conversations from multiple LLM platforms into a unified local archive. It preserves the full context of your interactions—including branching conversations, multi-modal content, and metadata—using a canonical `HAEVN.Chat` format.

### Why HAEVN?

- **🔒 Privacy First**: Your archive is stored locally in your browser (IndexedDB + OPFS). HAEVN runs no servers and no analytics. Requests go to the AI platforms you sync from, and to an AI endpoint only if you turn on AI metadata or starmap embeddings.
- **🌐 Multi-Platform**: Syncs from 9 AI platforms and imports from 5 more sources, in a single interface.
- **🔍 Full-Text Search**: Find any conversation instantly with search on SQLite FTS5 (WebAssembly), kept in a file in the browser's private storage (OPFS).
- **📦 Export Anywhere**: Export many chats as a HAEVN ZIP, or one chat as HAEVN JSON, HAEVN Markdown or Pi session JSONL. Migrate or analyze your conversations. For backups, use `haevn backup`.
- **🌳 Branch Support**: Preserves conversation trees, not just linear chats.
- **🖼️ Media Handling**: Images, documents, code execution results—all preserved.

---

## Supported Platforms

| Platform                                 | Single Sync | Bulk Sync | Method      |
| ---------------------------------------- | ----------- | --------- | ----------- |
| [Claude](https://claude.ai)              | ✅          | ✅        | API         |
| [ChatGPT](https://chatgpt.com)           | ✅          | ✅        | API         |
| [Gemini](https://gemini.google.com)      | ✅          | ✅        | Navigation  |
| [Poe](https://poe.com)                   | ✅          | ✅        | API         |
| [DeepSeek](https://chat.deepseek.com)    | ✅          | ✅        | API         |
| [Qwen](https://chat.qwen.ai)             | ✅          | ✅        | API         |
| [AI Studio](https://aistudio.google.com) | ✅          | ✅        | Navigation  |
| [Grok](https://grok.com)                 | ✅          | ✅        | API         |
| [Open WebUI](http://localhost:8080)      | ✅          | ✅        | API         |
| Claude Code                              | ❌          | ❌        | Import only |
| Codex                                    | ❌          | ❌        | Import only |
| Pi                                       | ❌          | ❌        | Import only |
| OpenRouter                               | ❌          | ❌        | Import only |
| Fragments (Markdown files)               | ❌          | ❌        | Import only |

---

## Features

### 🔄 Sync

- **Single Chat Sync**: Click the extension icon on any supported AI platform to save the current conversation
- **Bulk Sync**: Sync your entire conversation history from any platform with progress tracking and resume capability
- **Smart Detection**: Automatically detects which platform you're on and uses the appropriate extractor

### 🔍 Search

- **Full-Text Search**: Search across all your conversations instantly
- **Message-Level Results**: See exactly which messages match your query with context snippets
- **Streaming Results**: Results appear as they're found, no waiting for complete searches

### 📦 Export

- **Multiple Formats**: HAEVN ZIP for the whole archive; HAEVN JSON, HAEVN Markdown and Pi session JSONL for single chats
- **Bulk Export**: Select multiple chats, or use Export All, and export them as a single ZIP file
- **Preserve Structure**: Branching conversations and media references maintained

### 📥 Import

- **HAEVN Archives**: Import previously exported HAEVN ZIP files
- **Platform Backups**: Import from ChatGPT, Claude and Open WebUI exports, and from Claude Code, Codex, Pi and OpenRouter files
- **Duplicate Detection**: Smart handling of existing conversations
- **HAEVN Markdown and fragments**: YAML-frontmatter Markdown for transcripts, and fragment files for recovered chats

See the docs site for the exact spec: `Reference → Data Formats → HAEVN Markdown import format`.

### 🏷️ AI Metadata

- **Auto-generate**: Titles, descriptions, synopses, categories, and keywords via any OpenAI-compatible LLM. Each chat's excerpt is sent to the endpoint you set.
- **Local-model friendly**: Works with Ollama and LM Studio for privacy-first enrichment
- **Custom categories**: Define your own topic taxonomy with names and descriptions — the AI classifies every chat into them
- **Category filtering**: Browse your archive by topic using the Category dropdown
- **Queue management**: Background processing with live status, retry on failure, and a Rebuild All option
- **Manual overrides**: Edit metadata per-chat from the UI or via `haevn info` in the CLI

### 🗂️ Archive Management

- **Soft Delete**: Deleted chats can be brought back with Undo for five minutes, then they are removed for good
- **Provider Stats**: See conversation counts per platform
- **Storage Overview**: Track your archive size and media usage
- **Hover preview**: Hover over any row in the archive to see a quick preview of the first few messages

---

## Installation

HAEVN is not on the Chrome Web Store yet.

### From Release (Recommended for Users)

1. **Download the latest release**
   - Go to [Releases](https://github.com/aiamblichus/haevn/releases/latest)
   - Download `haevn-extension-vX.Y.Z.zip`

2. **Unzip the file** into a folder you will keep (Chrome ties the extension, and your archive, to the folder's path)

   ```bash
   unzip haevn-extension-vX.Y.Z.zip -d haevn-extension
   ```

3. **Load in Chrome**
   - Open `chrome://extensions/`
   - Enable "Developer mode" (top right)
   - Click "Load unpacked"
   - Select the extracted folder

### From Source (Development)

1. **Clone the repository**

   ```bash
   git clone https://github.com/aiamblichus/haevn.git
   cd haevn
   ```

2. **Install dependencies**

   ```bash
   pnpm install
   ```

3. **Build the extension**

   ```bash
   pnpm run build
   ```

4. **Load in Chrome**
   - Open `chrome://extensions/`
   - Enable "Developer mode" (top right)
   - Click "Load unpacked"
   - Select the `dist/` folder

### Development Workflow

```bash
# Build after code changes
pnpm run build

# Reload the extension: click the reload icon on its card in chrome://extensions

# Run tests
pnpm test

# Lint code
pnpm run lint
pnpm run lint:fix  # Auto-fix issues
```

---

## Usage

### Quick Start

1. **Navigate to a supported AI platform** (e.g., chatgpt.com, claude.ai)
2. **Click the HAEVN extension icon** in your toolbar
3. **Click SYNC** to save the conversation
4. **Open the Archive** (Options page) to view, search, and manage your saved chats

### Bulk Sync

1. Open the HAEVN Options page (right-click extension icon → Options)
2. Choose **Providers** in the left sidebar
3. Click **SYNC ALL** on a platform's card (or **SYNC ALL** in the popup)
4. Watch the progress as your entire history is synced
5. If interrupted, you'll be offered to resume

### Search

1. Open the Archive (Options page)
2. Use the search bar at the top
3. Results stream in real-time as you type
4. Click any result to open the full conversation in the viewer

### Export

1. In the Archive, select chats using checkboxes (or click **Export All**)
2. Click **Export Selected**
3. One chat: choose HAEVN JSON, HAEVN Markdown, Pi session JSONL or a ZIP. Two or more: the export is a HAEVN ZIP
4. The download begins automatically

### HAEVN CLI

HAEVN also includes a terminal CLI for fast retrieval and scripting.

```bash
# Install
npm install --global @haevn/cli

# Connect: switch on the CLI bridge in the extension's Settings, then
haevn daemon --api-key <key-from-Settings>   # leave it running

# Help
haevn --help

# List chats with message + branch counts
haevn list -p chatgpt -l 10 --sort messageCount

# Search with configurable snippet context
haevn search "consciousness emergence poetry" -l 8 -c 180

# Inspect branch structure (short refs shown by default)
haevn branches <chatId>

# The chats nearest to one, by their stored embeddings
haevn similar <chatId> --limit 10

# Fetch a specific branch by short ref
haevn get <chatId> -m <messageRef>

# View or edit metadata for a chat
haevn info <chatId>
haevn info <chatId> --title "Better Title" --categories "Coding,DevTools"
haevn info <chatId> --generate   # AI-generate metadata
```

CLI highlights:
- **Short message refs** (12-char hash) for readable message addressing.
- **Branch-aware listing** (`msgs`, `br`, and branched chat indicator).
- **Context control** in search (`--context`).
- **Safer payloads** for `get` by default (media omitted unless explicitly requested).
- **Metadata management** via `haevn info` — view, edit, or AI-generate metadata per chat.
- **Provider health** via `haevn health` — a read-only check that each web provider you are signed in to still syncs.
- **Backup and restore** via `haevn backup <dir>` and `haevn restore <dir>` — the whole archive into a folder, unattended, and back exactly (needs Chrome open).
- **Logs** via `haevn logs` — the extension's recent log entries, with no chat text.

See [CLI README](./cli/README.md) for full setup and command reference.

---

## Architecture

HAEVN uses a three-tier architecture to work within Chrome MV3 constraints:

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│   Service       │     │   Offscreen      │     │   Web Workers   │
│   Worker        │────▶│   Document       │────▶│   (7 workers)   │
│   (Background)  │     │   (Worker Host)  │     │                 │
└─────────────────┘     └──────────────────┘     └─────────────────┘
```

### Key Components

| Component          | Location                                    | Purpose                                     |
| ------------------ | ------------------------------------------- | ------------------------------------------- |
| **Message Router** | `src/background/handlers/`                  | Type-safe message dispatch                  |
| **Provider Layer** | `src/providers/`                            | Platform-specific extraction/transformation |
| **Persistence**    | `src/services/`                             | IndexedDB (Dexie) + OPFS for media          |
| **Worker Pool**    | `src/offscreen/`                            | Search, stats, export, import, sync, starmap workers |
| **UI Layer**       | `src/options/`, `src/viewer/`, `src/popup/` | React SPAs for user interaction             |

### Data Flow

```
Raw Platform Data
       ↓
   Extractor (fetch)
       ↓
   Transformer (normalize)
       ↓
   HAEVN.Chat (canonical format)
       ↓
   Persistence → Indexing → Export
```

### Canonical Format

All conversations are normalized to the `HAEVN.Chat` format, which supports:

- **Tree structure**: Branching conversations with parent/child relationships
- **Multi-modal content**: Text, images, audio, video, documents
- **Rich metadata**: Timestamps, model info, token usage, sync status
- **Extensibility**: Vendor-specific details preserved

See `src/model/haevn_model.ts` for the complete type definitions.

---

## Tech Stack

| Category        | Technology                        |
| --------------- | --------------------------------- |
| **Language**    | TypeScript 5.9 (strict mode)      |
| **Build**       | esbuild (30s full rebuild)        |
| **Runtime**     | Chrome Extension MV3              |
| **Frontend**    | React 18, Tailwind CSS, shadcn/ui |
| **Persistence** | Dexie (IndexedDB), OPFS (media)   |
| **State**       | Event-driven messaging            |
| **Search**      | SQLite FTS5 (WebAssembly, OPFS file, Web Worker) |
| **Testing**     | Vitest, fake-indexeddb            |
| **Linting**     | Biome 2.3                         |

---

## Project Structure

```
haevn/
├── src/
│   ├── background/       # Service worker, handlers, orchestration
│   ├── providers/        # Platform-specific extractors/transformers
│   ├── services/         # Persistence, search, caching
│   ├── offscreen/        # Worker host and message routing
│   ├── options/          # Archive UI (React SPA)
│   ├── viewer/           # Chat viewer (React SPA)
│   ├── popup/            # Extension popup
│   ├── content/          # Content script (injected into platforms)
│   ├── model/            # HAEVN.Chat type definitions
│   └── utils/            # Shared utilities
├── tests/                # Unit and integration tests
├── cli/                  # The haevn command-line tool
├── docs/                 # The user guide (Astro Starlight)
├── dist/                 # Built extension (load in Chrome)
└── assets/               # Static assets
```

---

## Debugging

### Debug Portal

Open the Options page and use the browser console to access `haevnDebug`:

```javascript
// View recent logs
haevnDebug.getLogs(100, { match: "Sync" });

// Enable debug logging
haevnDebug.setLogLevel(0);

// Search the archive
haevnDebug.search("your query");

// Get a specific chat
haevnDebug.getChat("chat-id");

// Rebuild search index
haevnDebug.rebuildIndex();

// Check OPFS storage
haevnDebug.opfs.usage();
```

### Logs Page

Navigate to `chrome-extension://<EXTENSION_ID>/logs.html` for structured background logs.

---

## Contributing

Contributions are welcome! Here's how to get started:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Make your changes following the code style (Biome enforces this)
4. Run tests (`pnpm test`) and lint (`pnpm run lint`)
5. Commit your changes (`git commit -m 'Add amazing feature'`)
6. Push to the branch (`git push origin feature/amazing-feature`)
7. Open a Pull Request

### Adding a New Platform

1. Create `src/providers/{platform}/` with:
   - `extractor.ts` - Implements `Extractor<TRaw>`
   - `transformer.ts` - Implements `Transformer<TRaw>`
   - `model.ts` - Platform-specific types
   - `provider.ts` - Provider registration
2. Register it in `registerAllProviders()` (`src/providers/index.ts`) and give its definition `hosts` (or `importOnly: true`)
3. Add host permissions in `src/manifest.json`
4. Update `src/utils/platform.ts` for detection
5. Add platform icon in `src/icons/`

---

## Releases & Versioning

HAEVN uses [Semantic Versioning](https://semver.org/) with automated releases via GitHub Actions.

### Download Releases

Download the latest release from [GitHub Releases](https://github.com/aiamblichus/haevn/releases/latest):

- **`haevn-extension-vX.Y.Z.zip`** - Ready-to-load extension package

### Creating Releases

For maintainers: write the release's section of `CHANGELOG.md` (rename `[Unreleased]` to `[vX.Y.Z] - date`), then run the helper, which bumps the version, checks that section, commits, tags and offers to push:

```bash
pnpm run release:patch  # Bug fixes (1.0.0 → 1.0.1)
pnpm run release:minor  # New features (1.0.0 → 1.1.0)
pnpm run release:major  # Breaking changes (1.0.0 → 2.0.0)
```

The release notes are that changelog section. The CLI is published to npm from a `cli-vX.Y.Z` tag.

See [docs/RELEASE.md](docs/RELEASE.md) for detailed release documentation.

---

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---

## Acknowledgments

- Built with [shadcn/ui](https://ui.shadcn.com/) components
- Search powered by [SQLite](https://sqlite.org/) FTS5
- Icons from respective platform brands

---

<div align="center">

**Made with ❤️ for the AI community**

[Report Bug](https://github.com/aiamblichus/haevn/issues) · [Request Feature](https://github.com/aiamblichus/haevn/issues)

</div>
