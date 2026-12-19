Agent Relay brings Codex, Claude Code, Gemini CLI, and connected AI conversations into one sidebar in desktop VS Code. Find a session, continue it in its native agent, or use an OpenAI-compatible connection without switching between separate chat lists.

<img src="https://raw.githubusercontent.com/murpiano/agent-relay/main/docs/sessions-en.png" alt="Agent Relay sidebar with sessions and agent choices" width="100%">

## What you can do

- **Find conversations:** Browse and search native and saved API chats, filter by workspace, and organize supported sessions into folders.
- **Continue with another agent:** Open Codex or Claude Code in its native tab. Linked sessions share finished text answers before the next prompt.
- **Chat with Gemini CLI:** Run Gemini CLI in streaming headless mode, preserve its session ID, and continue the same session from Agent Relay.
- **Connect your own endpoint:** Add an OpenAI-compatible service such as OpenRouter or a local Ollama instance. API keys stay in VS Code SecretStorage.
- **Bring files and check allowances:** Stage files in the current workspace for the agent's picker, and see remaining limits when a provider supplies them.

## Get started

1. Install Agent Relay in desktop VS Code and open a trusted workspace.
2. Install and sign in to [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt), [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), or [Gemini CLI](https://github.com/google-gemini/gemini-cli), or add an API connection under **Settings → Agents → Add agent**. Gemini CLI must be available in the workspace environment.
3. Open Agent Relay in the activity bar. Choose **New session** or select an agent beside an existing conversation.

Only the agents you use need to be installed. In a WSL workspace, install their workspace extensions in WSL.

## Compatibility and data

VS Code 1.94 or newer and a trusted local filesystem workspace are required. Windows with Remote WSL is the verified environment; native Windows and macOS have not been verified for this release. Browser-only VS Code is unsupported.

Staged files are copied to `.AGENT_RELAY` in the current workspace. API requests and attachments go to the endpoint you configure. Native agents use their own accounts and connections. Shared context transfers finished text answers, not live streams, tool state, or attachments between native tabs.

[Full guide](https://github.com/murpiano/agent-relay#readme) · [GitHub releases](https://github.com/murpiano/agent-relay/releases) · [Issues](https://github.com/murpiano/agent-relay/issues)

Agent Relay is developed independently of OpenAI and Anthropic.
