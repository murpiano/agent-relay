<h1><img src="resources/logo/agent-relay-logo.png" alt="" width="48" valign="middle"> Agent Relay</h1>

<p><img src="docs/sessions-en.png" alt="Agent Relay sessions and agent chooser" width="49.6%"><img src="docs/screenshot-gap.png" width="4" height="1" alt=""><img src="docs/settings-readme.png" alt="Agent Relay language and agent settings" width="49.6%"></p>

---

Agent Relay keeps your coding conversations in one sidebar in desktop VS Code on Windows with WSL. Open native agent tabs, connect installed CLI agents or API providers, and continue conversations with shared text context.

[![CI](https://github.com/murpiano/agent-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/murpiano/agent-relay/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/murpiano/agent-relay)](https://github.com/murpiano/agent-relay/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-informational)](LICENSE)

[Download](https://github.com/murpiano/agent-relay/releases/latest)&emsp;[Marketplace](https://marketplace.visualstudio.com/items?itemName=murpiano.codex-claude-ui)

[What you can do](#what-you-can-do)&emsp;[Install](#install)&emsp;[Rough edges](#rough-edges)

## What you can do

Browse and search native and saved conversations, filter by workspace, and organize supported chats into folders. Click the Agent Relay logo beside a chat to choose an agent.

- **Native tabs:** Open Codex and Claude Code with their original controls. Link their sessions to share finished text answers before the next prompt.
- **CLI chats:** Use Gemini CLI, Kimi Code CLI, Grok CLI, or configure another installed command-line agent. Gemini resumes sessions created by Agent Relay; other CLI connections receive the visible conversation as text on each turn.
- **API connections:** Add Gemini, Kimi, Grok, DeepSeek, OpenRouter, Ollama, or another OpenAI-compatible endpoint. Load models from the provider or enter their IDs, and choose which ones appear in the chat picker.
- **Files and allowances:** Press **Ctrl+Shift+F** or the header **+** to stage files, check remaining allowances when available, and open supported native account screens with **Detail**.

Choose English or Russian for Agent Relay. Native agents and API providers keep their own accounts, capabilities and charges.

## How it works

### Native conversations and shared context

`src/extension.ts` reads local conversation history and opens the selected session in its native extension. Switching to the other native agent creates or opens a linked session. The original conversation remains available.

Shared context uses hooks managed by `src/contextSetup.ts` and the session links in `src/nativeContext.ts`. Review the hook notice, approve the Codex commands through **/hooks** when requested, and reopen the paired sessions. Finished text exchanges are supplied before the next prompt. An answer still being generated is not yet shared. The two tabs keep their own visible messages, tools, files, permissions and private memory; they are not identical copies of one transcript.

### Files and connections

`src/resources.ts` stages files in **`.AGENT_RELAY` in the current workspace**, not a chat-specific cloud store. Originals are preserved; conflicting filenames receive a suffix. Open that folder from the native agent's attachment picker. Image paste uses the Windows clipboard. Reopening a chat in another repository does not move its staged files there.

`src/gemini.ts` runs the configured Gemini CLI executable in headless streaming mode. The CLI supplies authentication and tool execution; Agent Relay maps its permission setting to Gemini's approval modes. Set `codexConversation.geminiExecutable` if `gemini` is not on PATH. Existing Gemini session history is not imported.

Other CLI connections use an executable and a JSON array of arguments. They receive visible conversation text and local attachment paths through standard input or the `{prompt}` / `{promptFile}` argument placeholders, then return a plain-text answer. Sign in through the CLI itself; do not put credentials in its arguments. **Ask** requires approval for the entire invocation, and **Full access** skips that approval. The CLI controls its own tools; Agent Relay does not review individual actions inside that invocation.

`src/apiAgents.ts` uses VS Code SecretStorage for API keys and sends requests to the configured endpoint. Generic API connections support messages and attachments without file-editing or terminal tools. The dedicated DeepSeek connection also supports workspace tools with permission controls. Local Ollama can work without a cloud account. The selected provider determines network requirements, supported formats and charges.

### Usage and native settings

`src/usage.ts` normalizes provider values for the sidebar, which shows remaining allowance, not usage consumed. **–** means the provider has no applicable window or has not supplied a value. OpenRouter reports the available API-key budget in USD when configured; it is not a token estimate or necessarily the total account balance. Unsupported providers show **–**.

**Detail** opens native Codex settings or Claude's account interface on supported versions. `src/nativeCompatibility.ts` adds compatibility commands to recognized native-extension builds with rollback backups; unknown versions fall back to their standard VS Code settings. Native-extension updates can require a compatibility update. Agent Relay is developed independently of OpenAI and Anthropic.

## Install

[Download](https://github.com/murpiano/agent-relay/releases/latest)

### For users

1. Install [Agent Relay from Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=murpiano.codex-claude-ui), or download the VSIX and use **Extensions: Install from VSIX…**.
2. Open **Settings → Agents → Add agent** and choose a native integration, an installed CLI, or an API provider. For native tabs, install and sign in to [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt) or [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code). For Gemini, Kimi or Grok CLI, install and authenticate the CLI in the same workspace environment; set `codexConversation.geminiExecutable` for Gemini if needed. In a WSL workspace, install the workspace extensions and CLI in WSL. API connections use the provider's API key; local servers may work without one.
3. Open a trusted workspace and select Agent Relay in the activity bar. Choose **New session**, or click the logo beside an existing conversation and select an agent.
4. After updating, run **Developer: Reload Window** if the old interface remains visible.

The same VSIX supports installation with or without internet; using a cloud agent still needs its connection. Marketplace installations update through VS Code. Offline installations update by installing a newer VSIX. The technical extension ID remains **`murpiano.codex-claude-ui`**, preserving existing installations and settings.

Uninstall through the Extensions view. Native chats and staged files remain on disk. Disabling or removing an agent in Agent Relay does not delete its conversations. Shared-context hooks and native compatibility backups are not removed automatically.

### For developers

Requires Node.js 24 and npm.

```bash
git clone https://github.com/murpiano/agent-relay.git
cd agent-relay
npm ci
npm run package
```

Compiled code is written to `dist/`; the VSIX is written to the project root.

## System access

| What it touches | Why |
|---|---|
| Workspace files | Stages selected files in `.AGENT_RELAY` when you add them to a chat. |
| VS Code extension storage | Saves Agent Relay conversations and settings on the workspace host. |
| VS Code SecretStorage | Stores keys for configured API connections. |
| Network | Sends prompts and attachments to the selected API endpoint; native agents use their own connections. |
| Native extension files | Adds compatibility commands to recognized builds when opening supported account details, with rollback backups. |
| CLI processes | Runs the configured executable in the workspace; the CLI uses its own account and tool permissions. |

## Requirements

VS Code 1.94 or newer and a trusted local filesystem workspace. Windows with Remote WSL is the verified working environment; browser-only VS Code is unsupported. Native agents require their own installed extension and authentication. Codex needs a CLI with `app-server` support. Shared-context hooks need Node.js on the workspace host. The Windows file picker requires PowerShell, and WSL path conversion uses `wslpath`.

## Configuration

| Setting | Default | Purpose |
|---|---|---|
| `codexConversation.language` | `auto` | Follow VS Code, or select `en` / `ru` for Agent Relay, including its sidebar title. |
| `codexConversation.executable` | `codex` | Codex executable; the installed native extension executable is used when available. |
| `codexConversation.claudeExecutable` | empty | Claude executable override; otherwise use the installed extension executable. |
| `codexConversation.geminiExecutable` | `gemini` | Gemini CLI executable on the workspace host. |

The sidebar gear opens language and agent settings. Codex follows the selected language; Claude follows the VS Code display language. Conversation content and model responses are not translated. Command Palette labels follow VS Code's display language.

| What | Where |
|---|---|
| Staged files | `<workspace>/.AGENT_RELAY/` |
| Saved Agent Relay conversations | VS Code extension global storage on the workspace host, in `conversations/` |
| API keys | VS Code SecretStorage |

## Testing

```bash
npm run check
npm run check:js
npm test
npm run package
npm audit --omit=dev
```

CI checks types, browser-script syntax, translations, conversation persistence, shared-context handling, usage normalization and packaging. Browser checks cover the sidebar and settings in English and Russian. Authenticated Claude inference is not covered by the current end-to-end verification.

## Rough edges

- Experimental software. Native Windows and macOS have not been verified for this release.
- Shared context transfers finished text, not live token streams, hidden reasoning, native tool state or attachments between tabs. It depends on trusted hooks in both agents.
- Native-extension updates can change commands, history formats and account screens. Compatibility currently covers Codex 26.1007/26.1021 and Claude Code 2.1.346/2.1.347.
- An OpenAI-compatible endpoint does not imply a compatible balance API. Unavailable limits display **–**.
- CLI presets require a compatible, installed CLI. Custom CLI connections return plain text and replay visible history; they do not import the CLI's existing sessions or expose its individual permission prompts.
- File formats and image-paste behavior depend on the receiving agent. Staged files stay in the workspace where they were added.
- Chat exports and transferred history can contain project information. Review them before sharing with another provider.

---

<a href="https://github.com/murpiano"><img src="resources/murpiano-signature.gif" alt="Authored by murpiano" height="95"></a>
