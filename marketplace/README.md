Agent Relay keeps your coding conversations in one sidebar in desktop VS Code on Windows with WSL. Open native agent tabs, connect installed CLI agents or API providers, and continue conversations with shared text context.

<p><img src="https://raw.githubusercontent.com/murpiano/agent-relay/main/docs/sessions-en.png" alt="Agent Relay sessions and agent chooser" width="49.6%"><img src="https://raw.githubusercontent.com/murpiano/agent-relay/main/docs/screenshot-gap.png" width="4" height="1" alt=""><img src="https://raw.githubusercontent.com/murpiano/agent-relay/main/docs/settings-readme.png" alt="Agent Relay language and agent settings" width="49.6%"></p>

## What you can do

- **Find conversations:** Browse and search native and saved API chats, filter by workspace, and organize supported sessions into folders.
- **Continue with another agent:** Open Codex or Claude Code in its native tab. Linked sessions share finished text answers before the next prompt.
- **Connect CLI agents:** Use Gemini CLI, Kimi Code CLI, Grok CLI, or configure another installed command-line agent. Gemini resumes Agent Relay sessions; other CLI connections replay visible text history on each turn.
- **Connect API providers:** Choose Gemini, Kimi, Grok, DeepSeek, OpenRouter, Ollama, or another OpenAI-compatible endpoint. Load the model list or enter IDs manually. API keys stay in VS Code SecretStorage.
- **Bring files and check allowances:** Stage files in the current workspace for the agent's picker, and see remaining limits when a provider supplies them.

## Get started

1. Install Agent Relay in desktop VS Code and open a trusted workspace.
2. Open **Settings → Agents → Add agent** and choose a native integration, an installed CLI, or an API provider. Native tabs require [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt) or [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code). Gemini, Kimi and Grok CLI must be installed and authenticated on the workspace host. API connections use the provider's API key; local servers may work without one.
3. Open Agent Relay in the activity bar. Choose **New session** or select an agent beside an existing conversation.

Only the agents you use need to be installed. In a WSL workspace, install their workspace extensions in WSL.

## Compatibility and data

VS Code 1.94 or newer and a trusted local filesystem workspace are required. Windows with Remote WSL is the verified environment; native Windows and macOS have not been verified for this release. Browser-only VS Code is unsupported.

Staged files are copied to `.AGENT_RELAY` in the current workspace. API requests and attachments go to the endpoint you configure. Native agents use their own accounts and connections. Shared context transfers finished text answers, not live streams, tool state, or attachments between native tabs.

Generic API connections discuss messages and attachments without file-editing or terminal tools; the dedicated DeepSeek connection also supports workspace tools. For other CLI agents, **Ask** approves the whole invocation and **Full access** skips that approval. The CLI controls its internal tool permissions; Agent Relay does not review each action inside it.

[Download](https://github.com/murpiano/agent-relay/releases/latest)&emsp;[Full guide](https://github.com/murpiano/agent-relay#readme)&emsp;[Issues](https://github.com/murpiano/agent-relay/issues)

Agent Relay is developed independently of OpenAI and Anthropic.
