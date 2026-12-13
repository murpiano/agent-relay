<p align="center"><img src="resources/logo/codex-claude-ui-logo.png" alt="Agent Chat" width="128"></p>

# Agent Chat

<p><img src="docs/screenshot-english.png" alt="English interface preview with a sample conversation" width="100%"></p>

*Earlier shared-chat interface. Current versions open the official agent interfaces.*

---

Find your coding conversations in one sidebar in desktop VS Code. Open the original Codex or Claude Code interface and carry conversation history to the other agent.

[![CI](https://github.com/murpiano/codex-claude-ui/actions/workflows/ci.yml/badge.svg)](https://github.com/murpiano/codex-claude-ui/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/murpiano/codex-claude-ui?color=informational)](https://github.com/murpiano/codex-claude-ui/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-informational)](LICENSE)

[Download](https://github.com/murpiano/codex-claude-ui/releases/latest)

[Features](#what-you-can-do)&emsp;[Install](#install)&emsp;[Configuration](#configuration)&emsp;[Limitations](#rough-edges)

## What you can do

- Open conversations in the official Codex and Claude Code interfaces.
- Use their original input fields, menus, plugins, voice and file controls where available in your installed version and account.
- Browse native conversations and previously saved shared chats in one searchable sidebar.
- Continue a conversation with another agent by attaching its available history to a new native draft.
- Search sessions, filter by workspace, and organize supported sessions into folders.
- Export and import previously saved shared conversations, including available images.
- Choose English, Russian, or your VS Code language for the Agent Chat sidebar.

## How it works

**New session** asks which agent to open. Selecting a conversation opens its official interface. To switch agents, open the conversation's **…** menu and choose **Continue in Codex** or **Continue in Claude**. Alternatively, run **Agent Chat: Continue with Another Agent** from the Command Palette, select the source conversation, then the destination agent.

A transfer reads the available source history, saves it as a local Markdown attachment, and opens a new native chat. When its input is visible, click **Attach history** in the notification and keep that chat selected until `conversation.md` appears. Review the attachment, type your next request, and send it yourself. Agent Chat does not send automatically. Codex transfers open its sidebar because its add-file command targets that surface; Claude transfers open an editor tab. This creates a new native session, rather than merging the two agents' session databases. Existing sessions remain unchanged.

The official extensions own the input, file picker, plugins, model selection, permissions and other native controls. Their availability depends on your installed extension, account and environment. Agent Chat neither embeds nor recreates those controls. Each agent keeps its own login, project instructions and private memory; hidden reasoning is not transferred. History and tool results are quoted context, not permission to repeat actions.

Previously saved shared conversations remain in extension storage on the workspace host (inside WSL for a WSL workspace). Transfers and extracted historical images are stored there too. Sending a transferred conversation shares its content with the destination agent's configured provider. Source files are referenced by local path; they must remain accessible. History snapshots are not live synchronization between native windows. Refresh the sidebar to discover newly created sessions.

The earlier [adapter API](docs/agent-adapters.md) remains available for compatibility. Native-window switching currently supports the official Codex and Claude Code extensions only. Command integration was checked against Codex 26.1021.22027 and Claude Code 2.1.346; future extension changes may require updates. Live Claude responses require an authenticated account and have not been verified here.

This is an independent project, unaffiliated with OpenAI or Anthropic.

## Install

[Download](https://github.com/murpiano/codex-claude-ui/releases/latest)

### For users

1. Install the official [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt) and [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code) extensions in the same VS Code window. Sign in to each agent you intend to use. For WSL workspaces, install the workspace extensions in WSL.
2. Install [Agent Chat from Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=murpiano.codex-claude-ui). For WSL workspaces, install the extension in WSL.
3. Open a trusted workspace. Run **Agent Chat: New chat** from the Command Palette, or open **Agent Chat: Sessions** in the activity bar.
4. Choose an agent to open its native interface. Use its own input and file controls. To continue elsewhere, open the source conversation’s **…** menu in Agent Chat and choose **Continue in Codex** or **Continue in Claude**. Once the new input is visible, click **Attach history** in the notification. Check that `conversation.md` appears before sending your next request.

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
- Native extension commands and account permissions can change. Extension updates may require compatibility changes.
- Claude handoffs are covered by simulated integration tests; authenticated Claude inference has not been verified for this release.
- Native chats open in their original extension. History is read again for each transfer; previously saved shared copies are not continuously synchronized.
- Agents retain separate memory, context limits, model settings, and usage quotas. The account panel currently reports Codex usage only.
- Shared chats support rename, duplicate, export, and removal from the sidebar. Folder management currently uses Codex.
- Chat exports include conversation content and available images. Review an export before sharing it.

---

<a href="https://github.com/murpiano"><img src="resources/murpiano-signature.gif" alt="Authored by murpiano" height="95"></a>
