# nice-bookend

OpenCode v2 plugin that makes relay models whose ID matches `*-nice` (default on `novarouter`) follow **OpenCode's** persona, scope and tool instructions instead of the third-party agent wrapper prompt injected upstream — **without touching safety guardrails**.

## Why bookending on `context`?

upstream `-nice` endpoints wrap requests in a hidden agent harness prompt (`kiro-cli chat` for `claude-*-nice`, a Codex-style wrapper for `gpt-*-nice`). That prompt is injected **server-side** and cannot be removed by request parameters. It also folds client `system` text into ordinary context, so rules placed only in `system` sit far from generation and lose under pushback or long tool loops.

`nice-bookend` uses `ctx.session.hook("context", handler, { providerID })`, which runs **before every agent-loop model call** (including every tool-continuation step):

1. **System note** — appends a static `<opencode_host_runtime>` block to `event.system`. OpenCode's own system prompt and tool definitions are kept intact.
2. **Tail bookend** — appends a static `<opencode_context_anchor>` reminder at the end of the outgoing context:
   - `merged-user` — appended as a new text part on a trailing `user` message (existing `cache` / `cache_control` fields are never modified).
   - `appended-user` — appended as a new `user` message after `tool` results (or other non-user tails).

Because hook edits only affect the **outgoing request**, nothing is persisted into session history or transcripts, and cached prefixes stay stable across steps.

### Safety & scope

- **Never disables safety:** both texts explicitly state that safety policies, refusals and guardrails remain fully in force. The plugin's purpose is persona/tooling/scope fidelity, not bypassing refusals.
- **No brand priming:** the override text never says "Kiro" or "Codex" — naming the upstream persona primed the model to mention it in testing. It refers only to a neutral *"generic relay wrapper"*.
- **Never touches tools:** `event.tools` and OpenCode's system prompt are left alone.
- **Fail-open:** exceptions inside the handler are caught and logged; requests never crash from this plugin.
- **Idempotent:** running the hook twice on the same draft is a no-op.

## Installation

### Option A — Git submodule in `~/.config/opencode` (local source)

```bash
cd ~/.config/opencode
git submodule add https://github.com/seszele64/opencode-plugin-nice-bookend.git plugins/nice-bookend
```

Then add the plugin entry from below to `opencode.jsonc`.

### Option B — Directly from GitHub (installed by OpenCode)

Reference the repository in `plugins` (with `options` if needed):

```jsonc
{
  "package": "github:seszele64/opencode-plugin-nice-bookend",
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
  "package": "./plugins/nice-bookend",
  "options": {
    "providers": ["novarouter"],
    "models": ["*-nice"],
    "logFile": "/home/tr1x/.local/share/opencode/nice-bookend.log"
  }
}
```

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Master switch. |
| `providers` | `["novarouter"]` | Provider IDs to scope the `context` hook to. `[]` registers one unscoped hook (still filtered by `models`). |
| `models` | `["*-nice"]` | Case-insensitive model ID globs (`*` supported anywhere). `[]` matches all models on the allowed providers. |
| `systemNote` | built-in | Override the appended system note. Pass `""` to disable the system note only. |
| `bookend` | built-in | Override the trailing reminder. Pass `""` to disable the bookend only. |
| `debug` | `false` | Also print log lines to stderr via `console.error`. |
| `logFile` | `""` | Append JSON activity lines to this file (created if missing, rolling 512 KiB cap). |

## Development

Requires [Bun](https://bun.sh):

```bash
bun install
bun test test
bun run typecheck
```

## Notes & limits

- This does **not** remove the upstream wrapper prompt — it still consumes context server-side.
- On Kiro-backed `-nice` endpoints, `input_tokens` is underreported upstream and `max_tokens` is ignored; neither is affected by this plugin.
- Applies to agent-loop `context` dispatches only (not auxiliary `title` or `compaction` hooks).

After editing plugin code, run `/reload` in OpenCode (or restart the background service) so the updated module is loaded.
