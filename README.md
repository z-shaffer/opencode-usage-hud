# Usage limits (OpenCode Desktop plugin)

A compact, live usage limits card anchored at the bottom of the OpenCode Desktop sidebar. It shows your OpenCode Go allowance windows at a glance:

- **5-hour window**
- **Weekly**
- **Monthly**

Each meter shows its label and percent used, a themed progress bar, and a reset countdown on its own full-width line such as “Resets in 23h 29m” or “Resets in 21d 21h”. When a limit is reached, a tinted full-width callout shows “Limit reached” and the countdown; both lines wrap onto more lines in a narrow sidebar instead of being cut off with an ellipsis. The card follows the active light/dark theme, uses the app's semantic color tokens, and stays hidden when neither OpenCode Console nor an active OpenCode Go credential provides Go limits to show.

## OpenCode Desktop support

- Plugin contract: **1.22** (OpenCode Desktop V2 GUI plugin API)
- Uses the `sidebar.footer` slot (since 1.21)
- Verified to load on OpenCode Desktop **v2.6.5** via `--plugin-dir`

## Install (local plugin folder)

1. Copy this folder to your OpenCode desktop plugins directory as `usage-limits` (or keep the existing `usage-hud` folder name):

   - Windows: `%APPDATA%\rune-opencode.stable\plugins\usage-hud\`
   - The folder should contain `plugin.toml` and `init.js`.

2. Restart OpenCode Desktop.

### Dev / temporary load

You can also load it directly without copying:

```powershell
& "$env:LOCALAPPDATA\Programs\ai.opencode.desktop\opencode-desktop.exe" --plugin-dir "C:\path\to\opencode-usage-hud"
```

## Behavior

- **Placement:** rendered in the bottom-left corner at the bottom of the sidebar (`sidebar.footer`).
- **Live updates:** polls every 25 seconds and refreshes on server reconnect, session routing changes, credential/integration updates, completed executions, and window focus. The countdown ticks at each minute boundary even between polls.
- **Narrow panels:** the reset countdown lives on its own line under the bar (not inline beside the label), and the limit callout wraps rather than truncating, so the time until a limit clears stays readable at narrow sidebar widths.
- **Resilient:** transient network/HTTP errors keep the last known values on screen and mark the status dot amber. A signed-out response hides the card.
- **Workspace scoped:** asks the server for limits for the active workspace directory (`/api/experimental/usage/limits?location[directory]=...`). If that endpoint has no Go meters (for example, Desktop is not signed in to OpenCode Console), the card falls back to the active OpenCode Go API key's usage.
- **Command:** `Usage limits: Refresh` (slash `/usage-refresh`) reloads the limits immediately.
- **Open usage page:** when the server provides a workspace usage URL, a small button in the card header opens it in the system browser.

## Data sources (read-only)

- `GET /api/experimental/usage/limits?location%5Bdirectory%5D=<encoded workspace directory>` — workspace info and the `go.rolling`, `go.weekly`, `go.monthly` meters (`percent`, `limited`, `resetsAt`).
- `GET /api/credential` — read only to find the active `opencode-go` API key when the limits endpoint has no Go meters.
- `GET https://opencode.ai/zen/go/v1/usage` — fetches the Go meters with that key when needed.

## Privacy

- No writes to your server or account. The `network` capability is declared in `plugin.toml` solely for the fallback Go usage request.
- The API key is read from the local OpenCode server in memory, sent only to `opencode.ai`, and never stored or logged by the plugin.
- “Open usage page” only opens the `usageURL` reported by the server for the signed-in workspace.

## Development notes

- Plain CommonJS JavaScript (`init.js` + `lib/*.js`), no build step.
- `lib/data.js` normalizes the limits payload; `lib/format.js` handles percent/countdown notation; `lib/views.js` builds the card with `ui.*` nodes.
- Uses OpenCode semantic theme tokens so it matches light and dark themes, with a breathing live dot, animated metric digits, and limit-state color/label feedback.
- Custom icon lives in `icons/limits.svg`.

## License

MIT (see `LICENSE`).
