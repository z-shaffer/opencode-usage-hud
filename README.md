# Usage HUD (OpenCode Desktop plugin)

A polished OpenCode Desktop **V2 GUI plugin** that shows live OpenCode usage while you code.

It adds a session-aware usage dashboard (panel), a compact composer pill, a titlebar readout, and per-turn usage in assistant message footers. Data is pulled live from the local OpenCode server and refreshed on session/usage events.

## What it shows

- **Session cost** (USD) and **cumulative tokens** (input/output/reasoning/cache read/cache write)
- **Context window** usage (measured tokens vs model limit, % used, auto-compaction trigger, compaction count)
- **Latest step** token breakdown and cache-hit rate
- **Context composition** (stacked bucket breakdown + largest context items)
- **Plan limits** (OpenCode Go rolling/weekly/monthly meters and budgets, when available)
- **Usage trends** (7/14/30 day steps/cost/tokens/sessions + top models) from session stats
- Live/offline status, manual refresh, and one-click “copy usage summary”

## OpenCode Desktop support

- Plugin contract: **1.22** (OpenCode Desktop V2 GUI plugin API)
- Verified to load on OpenCode Desktop **v2.6.5** via `--plugin-dir`

## Install (local plugin folder)

1. Copy this folder to your OpenCode desktop plugins directory as `usage-hud`:

   - Windows: `%APPDATA%\rune-opencode.stable\plugins\usage-hud\`
   - (The folder should contain `plugin.toml` and `init.js`.)

2. Restart OpenCode Desktop.

### Dev / temporary load

You can also load it directly without copying:

```powershell
& "$env:LOCALAPPDATA\Programs\ai.opencode.desktop\opencode-desktop.exe" --plugin-dir "C:\path\to\opencode-usage-hud"
```

## Usage

- **Panel:** open the “Usage HUD” panel (or use the command palette / keybind).
- **Command:** `Usage HUD: Toggle dashboard` (default bind `mod+shift+u`, slash `/usage-hud`).
- **Command:** `Usage HUD: Refresh usage data` (slash `/usage-refresh`).
- **Settings (Plugins):** toggle the composer pill, per-turn footer, and titlebar readout.

## Data sources (local OpenCode server, read-only)

The plugin reads (GET only) from the server the desktop is connected to:

- `/api/session/{id}` (session detail: cost/tokens/model)
- `/api/experimental/session/{id}/context/usage` (measured context window/buckets/steps)
- `/api/experimental/usage/limits` (Go limits/budgets)
- `/api/experimental/session/stats?from=&to=` (usage trends)

It also listens to server events like `session.usage.updated`, `session.idle`, and `session.compaction.ended` to refresh live.

## Privacy

- No writes, no external network calls, no privileged capabilities.
- Reads usage from your local OpenCode server and renders it inside the desktop app.
- “Open usage page” only opens the workspace usage URL reported by the server (when present).

## Development notes

- Plain CommonJS JavaScript (`init.js` + `lib/*.js`), no build step.
- UI uses OpenCode semantic theme tokens (`ui.*`) so it matches light/dark themes.
- Custom icons live in `icons/` and are referenced by name (e.g. `hud`, `coin`, `tokens`).

## License

MIT (see `LICENSE`).
