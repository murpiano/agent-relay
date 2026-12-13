<p align="center"><img src="resources/logo/codex-claude-ui-logo.png" alt="Agent Chat" width="128"></p>

# Agent Chat

<p><img src="docs/screenshot-english.png" alt="English interface preview with a sample conversation" width="100%"></p>

*English interface preview with a sample conversation.*

---

Keep one conversation while switching between coding agents in desktop VS Code. Find your chats in one sidebar and continue with Codex, Claude Code, or an agent connected through an adapter.

[![CI](https://github.com/murpiano/codex-claude-ui/actions/workflows/ci.yml/badge.svg)](https://github.com/murpiano/codex-claude-ui/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/murpiano/codex-claude-ui?color=informational)](https://github.com/murpiano/codex-claude-ui/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-informational)](LICENSE)

[Download](https://github.com/murpiano/codex-claude-ui/releases/latest)

[Features](#what-you-can-do)&emsp;[Install](#install)&emsp;[Configuration](#configuration)&emsp;[Limitations](#rough-edges)

## What you can do

- Switch agents within a chat while keeping the conversation and file references.
- Browse Codex, Claude Code, and shared chats in one searchable sidebar.
- Open independent chats in editor tabs and restore saved conversations.
- Search sessions, filter by workspace, organize folders, rename and duplicate chats.
- Export and import conversations, including available image attachments.
- Attach files and images, select a model and reasoning effort, and stop a running turn.
- Answer approval requests and questions directly in the conversation.
- Switch between compact answers and detailed progress, and inspect account usage.
- Choose English, Russian, or your VS Code language without restarting chats.

## How it works

Agent Chat keeps a local copy of each opened conversation and a separate native session ID for each participating agent. Switching agents sends the missing conversation segment as quoted context on your next message. Returning to an agent resumes its session. New agents receive the available shared history; transfers over 250,000 characters stop with an error instead of silently dropping messages.

Codex runs through its local app-server. Claude Code runs through the Claude Agent SDK and your installed Claude executable. Each agent keeps its own login, model access, tools, permissions, project instructions, and native memory. Agent Chat does not merge private memory files or transfer hidden reasoning. Tool results in the history are context, not permission to repeat an action.

Shared chats and imported images are stored in VS Code extension storage on the workspace host (inside WSL for a WSL workspace). Prompts, transferred history, and selected attachments go to the agent you choose and its configured provider. Switching can therefore send earlier conversation content to a different provider. Exports contain chat content and available images; native session bindings are removed. Review exports before sharing.

Additional agents can join through the [adapter API](docs/agent-adapters.md). They need an adapter that implements their protocol and authentication; arbitrary CLI programs are not connected automatically.

This is an independent project, unaffiliated with OpenAI or Anthropic.

## Install

[Download](https://github.com/murpiano/codex-claude-ui/releases/latest)

### For users

1. Install and sign in to the agent you want to use: [Codex CLI](https://github.com/openai/codex), [Claude Code](https://code.claude.com/docs/en/overview), or an adapter-provided agent. Install it where the workspace runs, inside WSL for Remote WSL.
2. Install [Agent Chat from Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=murpiano.codex-claude-ui). For WSL workspaces, install the extension in WSL.
3. Open a trusted workspace. Run **Agent Chat: New chat** from the Command Palette, or open **Agent Chat: Sessions** in the activity bar.
4. Select an agent beside the model selector, enter a request, and send it. Switch agents between turns to continue the same chat. Use the attachment control or `Ctrl+Shift+F` in the chat to select files.

The same VSIX installs without an internet connection; the selected agent determines network and account requirements. Marketplace installations receive updates through VS Code. For offline installations, update by installing a newer VSIX. Remove the extension through VS Code's Extensions view; native agent sessions remain separate. Export shared chats before removing extension data.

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

VS Code 1.94 or newer, a trusted local filesystem workspace, and at least one configured agent. Codex requires an authenticated CLI with `app-server` support. Claude requires its own authenticated Claude Code installation; the extension can use the executable bundled with the official Claude Code extension. No Claude account is needed to use Codex. The Windows Explorer picker requires Windows PowerShell; WSL path conversion requires `wslpath`. Browser-only VS Code is unsupported.

## Configuration

| Setting | Default | Purpose |
|---|---|---|
| `codexConversation.language` | `auto` | Follow VS Code, or select `en` (English) / `ru` (Russian). |
| `codexConversation.executable` | `codex` | Codex executable available to the extension host. |
| `codexConversation.claudeExecutable` | empty | Claude executable path; otherwise use the official Claude Code extension executable or `claude` from PATH. |

Open the gear in **Agent Chat: Sessions**, then select **Language → English / Русский / Follow VS Code**. The choice is saved and applies immediately to the sidebar and all open chats. Conversation content and model responses are not translated. Command Palette entries follow the VS Code display language.

The same settings page controls compact/detailed progress and answer list markers. Each chat offers an agent selector, approval controls, and the models exposed by the selected adapter. Reasoning effort is available for Codex. Full access allows the selected agent to run with fewer restrictions; choose the permission mode appropriate to your workspace.

## Testing

```bash
npm run check
npm run check:js
npm test
npm run package
npm audit --omit=dev
```

CI checks TypeScript, browser-script syntax, translation coverage, conversation persistence, agent handoffs, permission routing, cancellation, image export/import, production dependencies, and VSIX packaging. These checks do not replace testing inside a real VS Code extension host.

## Rough edges

- Experimental release. Windows with Remote WSL is the development environment; native Windows, Linux, and macOS have not been verified for this release.
- Model responses, external tool output, and operating-system dialogs keep their original language.
- Agent protocols and account permissions can change. CLI changes may require adapter updates.
- Claude handoffs are covered by simulated integration tests; authenticated Claude inference has not been verified for this release.
- Native chats are imported when opened. Changes made later outside Agent Chat are not continuously synchronized into the shared copy.
- Agents retain separate memory, context limits, model settings, and usage quotas. The account panel currently reports Codex usage only.
- Shared chats support rename, duplicate, export, and removal from the sidebar. Folder management currently uses Codex.
- Chat exports include conversation content and available images. Review an export before sharing it.

---

<a href="https://github.com/murpiano"><img src="resources/murpiano-signature.gif" alt="Authored by murpiano" height="95"></a>
