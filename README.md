# Codex Conversation

Keep Codex conversations in separate VS Code editor tabs, with a searchable session sidebar and file attachments. Designed for desktop VS Code, with a Windows Explorer picker when working through WSL.

[![CI](https://github.com/murpiano/codex-claude-ui/actions/workflows/ci.yml/badge.svg)](https://github.com/murpiano/codex-claude-ui/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/murpiano/codex-claude-ui?color=informational)](https://github.com/murpiano/codex-claude-ui/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-informational)](LICENSE)

[Download](https://github.com/murpiano/codex-claude-ui/releases/latest)

[Features](#what-you-can-do)&emsp;[Install](#install)&emsp;[Configuration](#configuration)&emsp;[Limitations](#rough-edges)

## What you can do

- Open independent chats in editor tabs and restore saved conversations.
- Search sessions, filter by workspace, organize folders, rename and duplicate chats.
- Export and import conversations, including available image attachments.
- Attach files and images, select a model and reasoning effort, and stop a running turn.
- Answer approval requests and questions directly in the conversation.
- Switch between compact answers and detailed progress, and inspect account usage.

## How it works

The extension starts your locally installed Codex CLI through `codex app-server --stdio`. Authentication, model access, tool execution, and conversation storage belong to that CLI. The extension adds a session sidebar and a chat interface; it does not bundle Codex or require the official Codex VS Code extension.

This is an independent project, unaffiliated with OpenAI or Anthropic.

## Install

[Download](https://github.com/murpiano/codex-claude-ui/releases/latest)

### For users

1. Install and sign in to [Codex CLI](https://github.com/openai/codex) in the environment where your VS Code workspace runs. For Remote WSL, install it inside WSL.
2. Install [Codex Conversation from Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=murpiano.codex-claude-ui). For WSL workspaces, install the extension in WSL.
3. Open a trusted workspace. Run **Codex Conversation: Новый чат** from the Command Palette, or open **Codex: Sessions** in the activity bar.
4. Enter a request and send it. Use the attachment control or `Ctrl+Shift+F` in the chat to select files.

The same VSIX installs without an internet connection; Codex conversations require network access and a supported account. Update by installing a newer VSIX. Remove the extension through VS Code's Extensions view; Codex's own saved sessions remain separate.

For offline installation, download the `.vsix` from GitHub Releases and run **Extensions: Install from VSIX...** in VS Code.

### For developers

Requires Node.js 24 and npm.

```bash
git clone https://github.com/murpiano/codex-claude-ui.git
cd codex-claude-ui
npm ci
npm run package
```

Compiled code is written to `dist/`; the installable `.vsix` is written to the project root.

## Requirements

VS Code 1.94 or newer, a trusted local filesystem workspace, and an authenticated Codex CLI with `app-server` support. The Windows Explorer picker requires Windows PowerShell; WSL path conversion requires `wslpath`. Browser-only VS Code is unsupported.

## Configuration

| Setting | Default | Purpose |
|---|---|---|
| `codexConversation.executable` | `codex` | CLI executable available to the extension host; use an absolute path if needed. |

The sidebar settings control compact/detailed progress and answer list markers. Each chat offers approval, model, and reasoning-effort controls. Full access allows Codex to run with fewer restrictions; choose the permission mode appropriate to your workspace.

## Testing

```bash
npm run check
npm run check:js
npm run package
npm audit --omit=dev
```

CI checks TypeScript, browser-script syntax, production dependencies, and VSIX packaging. These checks do not replace testing inside a real VS Code extension host.

## Rough edges

- Experimental release. Windows with Remote WSL is the development environment; native Windows, Linux, and macOS have not been verified for this release.
- Some commands and messages are Russian; others are English. There is no language selector.
- Features depend on the installed Codex app-server protocol and account permissions. CLI changes may require extension updates.
- Chat exports include conversation content and available images. Review an export before sharing it.

---

<a href="https://github.com/murpiano"><img src="resources/murpiano-signature.gif" alt="Authored by murpiano" height="95"></a>
