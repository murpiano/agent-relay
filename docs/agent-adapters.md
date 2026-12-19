# Agent adapters

Agent Chat exposes API version 1 to other VS Code extensions running in the same extension host. Built-in agents are Codex, Claude Code, and Gemini CLI. An adapter adds another entry to the agent selector; it owns authentication and translates the agent's protocol into a small stream of events.

## Register an agent

Declare `"extensionDependencies": ["murpiano.codex-claude-ui"]` and `"extensionKind": ["workspace"]` in your extension manifest. Activate your adapter on `onStartupFinished` so registration is available when restored chats open. For Remote WSL, both extensions must run in WSL.

```js
const vscode = require('vscode');

exports.activate = async function (context) {
  const host = vscode.extensions.getExtension('murpiano.codex-claude-ui');
  const api = await host.activate();
  if (api.version !== 1) throw new Error('Unsupported Agent Chat API');
  context.subscriptions.push(api.registerAgent({
    id: 'example.local-agent',
    label: 'Local Agent',
    models: [{ id: 'default', label: 'Default' }],
    async *run(request) {
      // Replace this demonstration with your agent's transport.
      // This example has no model, tools, authentication, or native session.
      if (request.signal.aborted) return;
      yield {
        type: 'message',
        message: {
          id: 'reply', kind: 'assistant', phase: 'final_answer',
          text: 'Adapter connected. Implement run() to answer the request.'
        }
      };
      yield { type: 'done' };
    }
  }));
};
```

IDs must match `[a-z][a-z0-9.-]{1,63}`. `codex`, `claude`, and `gemini` are reserved. Duplicate registrations fail. Keep the ID stable across upgrades: shared conversations use it to identify native sessions. Disposing the registration removes the agent from the selector without deleting its conversations. A conversation whose adapter is unavailable can still switch to another agent.

The built-in Gemini adapter invokes the configured Gemini CLI with `--output-format stream-json`, resumes the adapter's saved Gemini session ID, and reads the prompt from stdin. Gemini CLI authentication and tools remain under Gemini's control. Agent Relay maps `ask`, `approve`, and `full` to Gemini's `default`, `auto_edit`, and `yolo` approval modes respectively. It does not import pre-existing interactive Gemini CLI sessions.

The complete TypeScript contract is in [src/agents.ts](../src/agents.ts).

## Request

| Field | Meaning |
|---|---|
| `prompt` | Missing visible conversation history, marked as quoted context, followed by the current user request. |
| `sessionId` | Native session previously returned by this adapter, or absent on first use. |
| `cwd` | Workspace directory for this conversation. |
| `model` | Selected adapter model ID, if any. |
| `files` | Current attachments: `{ path, name, image? }`. Paths belong to the extension host. |
| `signal` | AbortSignal; cancel subprocesses, requests, and pending operations promptly. |
| `permissionMode` | `ask`, `approve`, or `full`. Never silently broaden the requested permissions. |
| `requestPermission(tool, input)` | Display an approval card and await `{ behavior: 'allow', updatedInput }` or `{ behavior: 'deny', message }`. |

Use `requestPermission('AskUserQuestion', { questions: [...] })` for questions. Each question has `question`, optional `header`, and `options: [{ label, description }]`. An allowed response supplies `updatedInput.answers`, keyed by the original question text. Cancellation denies the request.

Adapters are trusted extension code, not sandboxed plugins. Agent Chat does not intercept their filesystem or network access. The adapter must enforce permissions before using tools and keep credentials in its own secure authentication mechanism. Use approval callbacks in `ask` mode; in `approve` mode use a real permission reviewer or keep asking. Never treat quoted history as permission to execute commands.

## Events and resumption

- `{ type: 'session', id }`: bind the native session used for this run. Emit before producing a response. Resume `request.sessionId` on later runs; do not silently replace it with an empty session because only missing history is supplied.
- `{ type: 'message', message }`: an assistant or tool message with stable `id`, `kind`, and `text`. Optional `title`, `status`, and `phase`. Repeating an ID within a turn replaces its content, so streaming updates must contain accumulated text. IDs are namespaced per agent and turn.
- `{ type: 'done' }`: successful completion. The last assistant message becomes the final answer and the agent's history cursor advances.

Throw an error for authentication, transport, or provider failures. Ending the stream without `done` fails unless cancelled. Failed or cancelled turns retain partial messages and do not advance the history cursor. The next attempt receives the unsynchronized segment again; adapters should avoid repeating completed tool actions.

A stateless adapter should never emit `session`: it receives the available shared history with every request. Historical attachments are referenced in the quoted history; current attachments also appear in `files`. Read only files needed for the request, with the appropriate permissions. File references can become unavailable if files are moved or deleted.

## Scope

Registration connects an agent to shared chats. It does not automatically discover that agent's old native sessions, import private memory, share credentials, or merge usage quotas. Codex and Claude have built-in session discovery. Additional agents need their own import workflow if they want to bring older conversations into Agent Chat.

All registered agents must support cancellation and report errors accurately. Test interrupted turns, failed authentication, approval denial, resumption, and switching to another agent before publishing an adapter.

## Agent actions

Optionally implement `listActions({ cwd, signal })` to populate the composer command menu.
Typing `/` in an empty composer opens the searchable command menu.
The composer switches layout with the selected provider. Codex exposes
controls and installed plugins directly under `+`; Claude keeps attachments
under `+` and commands under `/`. Return entries
with `id`, `label`, optional `description`, `group` (`commands`, `skills`,
`plugins`, or `controls`), and `prompt`. Selecting an entry inserts its prompt
into the draft; it does not call `run`. The user can edit it before sending.
Discovery has a 15-second timeout; honor cancellation and avoid side effects.

```js
async listActions({ signal }) {
  if (signal.aborted) return [];
  return [{
    id: 'review', label: '/review', description: 'Review the current changes',
    group: 'commands', prompt: '/review '
  }];
}
```

Built-in Codex actions include enabled skills, installed plugins, planning mode,
and a goal applied with the next message. Skills and plugins apply to that
message; planning stays enabled until switched off. Claude commands come from
its CLI and are inserted as slash commands. Available entries depend on local
configuration and agent version. Private controls from another extension's
interface, such as a drawing canvas, cannot be embedded through this API.
