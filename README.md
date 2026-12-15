<p align="center"><img src="resources/logo/agent-relay-logo.png" alt="AgentRelay" width="128"></p>

# AgentRelay

<p><img src="docs/screenshot-english.png" alt="AgentRelay conversation sidebar and native Codex usage settings in VS Code" width="100%"></p>

---

AgentRelay brings coding conversations together in one sidebar in desktop VS Code on Windows with WSL. Open Codex and Claude Code in their own tabs, continue with another agent, or connect models through an OpenAI-compatible API.

[![CI](https://github.com/murpiano/agentrelay/actions/workflows/ci.yml/badge.svg)](https://github.com/murpiano/agentrelay/actions/workflows/ci.yml)
[![Release](https://img.shields.io/badge/release-v0.6.0-informational)](https://github.com/murpiano/agentrelay/releases/tag/v0.6.0)
[![License: MIT](https://img.shields.io/badge/license-MIT-informational)](LICENSE)

[Download](https://github.com/murpiano/agentrelay/releases/tag/v0.6.0)&emsp;[Marketplace](https://marketplace.visualstudio.com/items?itemName=murpiano.codex-claude-ui)

[Features](#what-you-can-do)&emsp;[Install](#install)&emsp;[Configuration](#configuration)&emsp;[Limitations](#rough-edges)

## What you can do

- Browse and search Codex, Claude Code and saved API conversations in one sidebar; filter by workspace and organize supported chats into folders.
- Click the AgentRelay logo beside a chat to choose an agent. Native Codex and Claude Code open in editor tabs with their original composers and controls.
- Link Codex and Claude Code sessions so finished text answers become context for the other agent's next question, after enabling the shared-context hooks.
- Connect OpenRouter, Ollama and other OpenAI-compatible endpoints. Enable or disable connections and individual API models without deleting chats.
- Press **Ctrl+Shift+F** or the header **+** to choose files. AgentRelay copies them into **`.AGENT_RELAY`** in the current workspace and excludes that folder from Git. Attach them using the agent's own file picker; selected images can also be pasted on Windows/WSL.
- See remaining **5h / 7d** allowances and supported provider budgets. Open native account settings with **Detail**. Choose English or Russian for AgentRelay.

## Screenshots

<p><img src="docs/settings.png" alt="AgentRelay language and connected-agent settings" width="100%"></p>

Screenshots use sample conversation titles. Agent controls and account options depend on the installed native extensions and your account.

## How it works

### Native conversations and shared context

AgentRelay reads local conversation history and opens the selected session in its native extension. Switching to the other native agent creates or opens a linked session. The original conversation remains available.

Shared context requires hooks in Codex and Claude Code. Review the hook notice, approve the Codex commands through **/hooks** when requested, and reopen the paired sessions. Finished text exchanges are supplied before the next prompt. An answer still being generated is not yet shared. The two tabs keep their own visible messages, tools, files, permissions and private memory; they are not identical copies of one transcript.

### Files and connections

Files added through AgentRelay go to **`.AGENT_RELAY` in the current workspace**, not a chat-specific cloud store. Originals are preserved; conflicting filenames receive a suffix. Open that folder from the native agent's attachment picker. Image paste uses the Windows clipboard. Reopening a chat in another repository does not move its staged files there.

API connections use VS Code SecretStorage for keys and the configured endpoint for requests. These conversations support messages and attachments; native agent tools are not provided to API models. Local Ollama can work without a cloud account. The selected provider determines network requirements, supported formats and charges.

### Usage and native settings

The sidebar shows remaining allowance, not usage consumed. **–** means the provider has no applicable window or has not supplied a value. OpenRouter reports the available API-key budget in USD when configured; it is not a token estimate or necessarily the total account balance. Unsupported providers show **–**.

**Detail** opens native Codex settings or Claude's account interface on supported versions. Compatibility commands are added to recognized native-extension builds with rollback backups; unknown versions fall back to their standard VS Code settings. Native-extension updates can require a compatibility update. AgentRelay is independent of OpenAI and Anthropic.

## Install

[Download](https://github.com/murpiano/agentrelay/releases/tag/v0.6.0)

### For users

1. Install [AgentRelay from Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=murpiano.codex-claude-ui), or download the VSIX and use **Extensions: Install from VSIX…**.
2. Install and sign in to [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt), [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), or configure an API connection in **Settings → Agents → Add agent**. Only the agents you use need an account. In a WSL workspace, install the workspace extensions in WSL.
3. Open a trusted workspace and select AgentRelay in the activity bar. Choose **New session**, or click the logo beside an existing conversation and select an agent.
4. After updating, run **Developer: Reload Window** if the old interface remains visible.

The same VSIX supports installation with or without internet; using a cloud agent still needs its connection. Marketplace installations update through VS Code. Offline installations update by installing a newer VSIX. The technical extension ID remains **`murpiano.codex-claude-ui`**, preserving existing installations and settings.

Uninstall through the Extensions view. Native chats and staged files remain on disk. Disabling or removing an agent in AgentRelay does not delete its conversations. Shared-context hooks and native compatibility backups are not removed automatically.

### For developers

Requires Node.js 24 and npm.

```bash
git clone https://github.com/murpiano/agentrelay.git
cd agentrelay
npm ci
npm run package
```

Compiled code is written to `dist/`; `codex-claude-ui-0.6.0.vsix` is written to the project root.

## Requirements

VS Code 1.94 or newer and a trusted local filesystem workspace. Windows with Remote WSL is the verified working environment; browser-only VS Code is unsupported. Native agents require their own installed extension and authentication. Codex needs a CLI with `app-server` support. Shared-context hooks need Node.js on the workspace host. The Windows file picker requires PowerShell, and WSL path conversion uses `wslpath`.

## Configuration

| Setting | Default | Purpose |
|---|---|---|
| `codexConversation.language` | `auto` | Follow VS Code, or select `en` / `ru` for AgentRelay, including its sidebar title. |
| `codexConversation.executable` | `codex` | Codex executable; the installed native extension executable is used when available. |
| `codexConversation.claudeExecutable` | empty | Claude executable override; otherwise use the installed extension executable. |

The sidebar gear opens language and agent settings. Codex follows the selected language; Claude follows the VS Code display language. Conversation content and model responses are not translated. Command Palette labels follow VS Code's display language.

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
- File formats and image-paste behavior depend on the receiving agent. Staged files stay in the workspace where they were added.
- Chat exports and transferred history can contain project information. Review them before sharing with another provider.

---

<a href="https://github.com/murpiano"><img src="resources/murpiano-signature.gif" alt="Authored by murpiano" height="95"></a>
