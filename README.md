# opencode-kiro-prompt-override

OpenCode v2 plugin that overrides **Kiro CLI's injected wrapper prompt** on relay models whose ID matches `*-nice` (default on `novarouter`) so they follow **OpenCode's** persona, scope and tool instructions — **without touching safety guardrails**.

Works for:
- `claude-*-nice` (routed through `kiro-cli chat`, which injects Kiro's prompt server-side and folds your `system` prompt into user context), and
- other `*-nice` relay wrappers (e.g. `gpt-*-nice` wrapped in a Codex-style prompt) when matched by `models`.

> **Why "Kiro" is in the name, but never in the prompt text**
>
> The repository, package and plugin ID name Kiro so the plugin is easy to find, but the actual prompt strings sent to the model **never mention "Kiro" or "Codex"**. In testing, naming Kiro in the override prompt primed the model to talk about Kiro (8/8 responses vs **0/12** when referring neutrally to a "generic relay wrapper"). Plugin package names are never shown to the model.

## Why bookending on `context`?

The Kiro wrapper prompt is injected **server-side** and cannot be removed by request parameters (`max_tokens` is also ignored upstream and `input_tokens` is underreported). Because your `system` text is folded into ordinary user context, rules placed only in `system` sit far from generation and lose under pushback or long tool loops.

`kiro-prompt-override` uses `ctx.session.hook("context", handler, { providerID })`, which runs **before every agent-loop model call** (including every tool-continuation step):

1. **System note** — appends a static `<opencode_host_runtime>` block to `event.system`. OpenCode's own system prompt and tool definitions are kept intact.
2. **Tail bookend** — appends a static `<opencode_context_anchor>` reminder at the end of the outgoing context:
   - `merged-user` — appended as a new text part on a trailing `user` message (existing `cache` / `cache_control` fields are never modified).
   - `appended-user` — appended as a new `user` message after `tool` results (or other non-user tails).

Because hook edits only affect the **outgoing request**, nothing is persisted into session history or transcripts, and cached prefixes stay stable across steps.

### Safety & scope

- **Never disables safety:** both texts explicitly state that safety policies, refusals and guardrails remain fully in force. The plugin targets persona/tooling/scope fidelity, not safety bypass.
- **Never touches tools:** `event.tools` and OpenCode's system prompt are left alone.
- **Fail-open:** exceptions inside the handler are caught and logged; requests never crash from this plugin.
- **Idempotent:** running the hook twice on the same draft is a no-op.

## Installation

### Option A — Git submodule in `~/.config/opencode` (local source)

```bash
cd ~/.config/opencode
git submodule add https://github.com/seszele64/opencode-kiro-prompt-override.git plugins/kiro-prompt-override
```

Then add the plugin entry from below to `opencode.jsonc`.

### Option B — Directly from GitHub (installed by OpenCode)

Reference the repository in `plugins` (with `options` if needed):

```jsonc
{
  "package": "github:seszele64/opencode-kiro-prompt-override",
  "options": {
    "providers": ["novarouter"],
    "models": ["*-nice"]
  }
}
```

You also need a matching provider configured in `opencode.jsonc` (default `providers` is `["novarouter"]`, pointing at `https://ai-novarouter.com/v1`).

## Configuration (`opencode.jsonc`)

```jsonc
{
  "package": "./plugins/kiro-prompt-override",
  "options": {
    "providers": ["novarouter"],
    "models": ["*-nice"],
    "logFile": "/home/you/.local/share/opencode/kiro-prompt-override.log"
  }
}
```

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Master switch. |
| `providers` | `["novarouter"]` | Provider IDs to scope the `context` hook to. `[]` registers one unscoped hook (still filtered by `models`). |
| `models` | `["*-nice"]` | Case-insensitive model ID globs (`*` supported anywhere). Use `["claude-*-nice"]` to target only Kiro-backed Claude models. `[]` matches all models on the allowed providers. |
| `systemNote` | built-in | Override the appended system note. Pass `""` to disable the system note only. |
| `bookend` | built-in | Override the trailing reminder. Pass `""` to disable the bookend only. |
| `debug` | `false` | Also print log lines to stderr via `console.error`. |
| `logFile` | `""` | Append JSON activity lines to this file (created if missing, rolling 512 KiB cap). Lines are prefixed with `[kiro-prompt-override]`. |

## Development

Requires [Bun](https://bun.sh):

```bash
bun install
bun test test
bun run typecheck
```

## Notes & limits

- This overrides Kiro CLI's prompt *influence*; it does **not** remove Kiro's server-side prompt from the context window.
- On Kiro-backed `-nice` endpoints, `input_tokens` is underreported upstream and `max_tokens` is ignored; neither is changed by this plugin.
- Kiro's safety guardrails still apply.
- Applies to agent-loop `context` dispatches only (not auxiliary `title` or `compaction` hooks).

After editing plugin code or moving the plugin path, run `/reload` in OpenCode (or restart the background service) so the updated plugin is loaded.

## License

MIT
