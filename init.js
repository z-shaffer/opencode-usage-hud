"use strict";

// Usage limits: a live, compact card at the bottom of the OpenCode Desktop
// sidebar showing the OpenCode Go 5-hour, weekly and monthly allowance windows
// for the signed-in workspace. This module owns the server reads,
// polling/event refresh and lifecycle; lib/ holds the pure data normalization,
// formatting and presentation builders.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const format = require("./lib/format");
const data = require("./lib/data");
const viewsModule = require("./lib/views");

const LIMITS_PATH = "/api/experimental/usage/limits";
const LIMITS_TTL = 25000;
const LIMITS_POLL_SECONDS = 25;
const MIN_GAP = 600;
const FORCE_GAP = 400;
const REQUEST_TIMEOUT_SECONDS = 15;
const EVENT_REFRESH_DELAY = 1.2;

module.exports = plugin.defineWindow((ctx) => {
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Theme = ctx.GetService("Theme");
    const System = ctx.GetService("System");
    const I18n = ctx.GetService("I18n");

    let Composer = null;
    let App = null;
    try {
        Composer = ctx.GetService("Composer");
    } catch (_err) {
        Composer = null;
    }
    try {
        App = ctx.GetService("App");
    } catch (_err) {
        App = null;
    }

    const views = viewsModule.createViews({ ui: ui, format: format, i18n: I18n });

    // ---------------------------------------------------------------------
    // Plugin state
    // ---------------------------------------------------------------------

    const changed = ctx.CreateSignal();
    let disposed = false;
    let seqCounter = 0;
    let serverConnected = true;
    let netError = false;

    const limitsEntry = {
        data: null,
        at: 0,
        loading: false,
        error: false,
        startedAt: 0,
        seq: 0,
        directory: "",
    };

    let pollHandle = null;
    let limitsRefreshTimer = null;
    let tickHandle = null;
    let tickDueMs = null;

    function nowMs() {
        try {
            return System.Now();
        } catch (_err) {
            return Date.now();
        }
    }

    function bump() {
        if (disposed) return;
        try {
            changed.Fire();
        } catch (_err) {
            // Never let a redraw request break a background fetch.
        }
    }

    function cancelHandle(handle) {
        if (!handle) return;
        try {
            if (typeof handle.cancel === "function") handle.cancel();
            else task.cancel(handle);
        } catch (_err) {
            // Cancelling an already-finished task is harmless.
        }
    }

    // ---------------------------------------------------------------------
    // Location for the limits lookup
    // ---------------------------------------------------------------------

    function currentDirectory(explicit) {
        if (typeof explicit === "string" && explicit.length > 0) return explicit;
        if (Composer) {
            try {
                const active = Composer.Directory();
                if (typeof active === "string" && active.length > 0) return active;
            } catch (_err) {
                // Fall back to the routed session below.
            }
        }
        const routed = Sessions.Routed();
        if (routed && typeof routed.directory === "string" && routed.directory.length > 0) {
            return routed.directory;
        }
        return "";
    }

    function limitsPath(directory) {
        if (!directory) return LIMITS_PATH;
        return LIMITS_PATH + "?location%5Bdirectory%5D=" + Server.EncodeUri(directory);
    }

    // ---------------------------------------------------------------------
    // Server reads
    // ---------------------------------------------------------------------

    function runFetch(entry, path, onResult) {
        entry.loading = true;
        entry.startedAt = nowMs();
        const mySeq = ++seqCounter;
        entry.seq = mySeq;
        const spawn = () => {
            task.spawn(async () => {
                let shouldBump = false;
                try {
                    let res = null;
                    let requestError = null;
                    try {
                        res = await Server.RequestAsync("GET", path, null, { timeout: REQUEST_TIMEOUT_SECONDS });
                    } catch (err) {
                        requestError = err;
                    }
                    if (disposed || entry.seq !== mySeq) return;
                    entry.loading = false;
                    entry.at = nowMs();
                    let out;
                    if (!res) {
                        netError = true;
                        out = { ok: false, json: null, error: String(requestError || "request failed") };
                    } else if (res.ok) {
                        netError = false;
                        out = { ok: true, json: res.json, error: null };
                    } else {
                        const status = res.status || 0;
                        if (status === 0) netError = true;
                        out = {
                            ok: false,
                            json: res.json || null,
                            error: res.error ? String(res.error) : "HTTP " + status,
                        };
                    }
                    onResult(out);
                    shouldBump = true;
                } catch (err) {
                    if (!disposed && entry.seq === mySeq) {
                        entry.loading = false;
                        entry.at = nowMs();
                        entry.error = true;
                        shouldBump = true;
                    }
                    console.warn("usage-limits: " + String(err));
                }
                if (shouldBump) {
                    try {
                        scheduleCountdown();
                    } catch (_err) {
                        // The countdown is a nicety; never break the update.
                    }
                    bump();
                }
            });
        };
        try {
            spawn();
        } catch (err) {
            entry.loading = false;
            entry.at = nowMs();
            entry.error = true;
            console.warn("usage-limits: " + String(err));
            bump();
        }
    }

    function ensureLimits(force, explicitDirectory) {
        if (disposed) return;
        const directory = currentDirectory(explicitDirectory);
        const now = nowMs();
        const directoryChanged = directory !== limitsEntry.directory;

        if (limitsEntry.loading) {
            if (!directoryChanged) return;
            // Supersede the in-flight read for the previous directory.
            limitsEntry.seq = ++seqCounter;
            limitsEntry.loading = false;
        }

        const gap = force || directoryChanged ? FORCE_GAP : MIN_GAP;
        if (now - limitsEntry.startedAt < gap) {
            if (force || directoryChanged) scheduleLimitsRefresh(0.5);
            return;
        }
        if (!force && !directoryChanged && limitsEntry.at > 0) {
            const ttl = limitsEntry.error && !limitsEntry.data ? 10000 : LIMITS_TTL;
            if (now - limitsEntry.at < ttl) return;
        }

        limitsEntry.directory = directory;
        const entry = limitsEntry;
        runFetch(entry, limitsPath(directory), (out) => {
            if (out.ok) {
                if (data.isSignedOut(out.json)) {
                    entry.data = null;
                    entry.error = false;
                } else {
                    const parsed = data.parseLimits(out.json);
                    if (parsed) {
                        entry.data = parsed;
                        entry.error = false;
                    } else {
                        // Unexpected shape: treat as a transient failure and keep
                        // the last good values rather than blanking the card.
                        entry.error = true;
                    }
                }
            } else {
                // Network/HTTP failure: keep the last good values on screen.
                entry.error = true;
            }
        });
    }

    // ---------------------------------------------------------------------
    // Refresh scheduling
    // ---------------------------------------------------------------------

    function scheduleLimitsRefresh(seconds) {
        if (disposed || limitsRefreshTimer) return;
        limitsRefreshTimer = task.delay(seconds, () => {
            limitsRefreshTimer = null;
            if (disposed) return;
            try {
                ensureLimits(true);
            } catch (err) {
                console.warn("usage-limits: " + String(err));
            }
        });
    }

    function pollLimits() {
        if (disposed) return;
        try {
            ensureLimits(true);
        } catch (err) {
            console.warn("usage-limits: " + String(err));
        }
        pollHandle = task.delay(LIMITS_POLL_SECONDS, pollLimits);
    }

    function clearLimits() {
        limitsEntry.seq = ++seqCounter;
        limitsEntry.loading = false;
        limitsEntry.data = null;
        limitsEntry.at = 0;
        limitsEntry.startedAt = 0;
        limitsEntry.error = false;
        clearCountdown();
        bump();
    }

    function onAccountChanged() {
        if (disposed) return;
        clearLimits();
        ensureLimits(true);
    }

    // ---------------------------------------------------------------------
    // Countdown ticker: redraw at minute boundaries so "Resets in 23h 29m"
    // ticks down even between network polls.
    // ---------------------------------------------------------------------

    function nextCountdownDue(limits, now) {
        if (!limits || !limits.go) return null;
        const meters = [limits.go.rolling, limits.go.weekly, limits.go.monthly];
        let earliest = null;
        for (let i = 0; i < meters.length; i++) {
            const meter = meters[i];
            if (!meter || !(meter.resetsAt > 0)) continue;
            const diff = meter.resetsAt - now;
            if (diff <= 0) continue;
            let waitMs;
            if (diff > 60000) {
                const rem = diff % 60000;
                waitMs = rem === 0 ? 60000 : rem + 1;
            } else {
                waitMs = diff + 1;
            }
            const due = now + waitMs;
            if (earliest === null || due < earliest) earliest = due;
        }
        return earliest;
    }

    function clearCountdown() {
        cancelHandle(tickHandle);
        tickHandle = null;
        tickDueMs = null;
    }

    function scheduleCountdown() {
        if (disposed) return;
        const now = nowMs();
        const due = nextCountdownDue(limitsEntry.data, now);
        if (due === null) {
            clearCountdown();
            return;
        }
        if (tickHandle && tickDueMs === due) return;
        clearCountdown();
        tickDueMs = due;
        const delayS = Math.max(0.01, (due - now) / 1000);
        tickHandle = task.delay(delayS, () => {
            tickHandle = null;
            tickDueMs = null;
            if (disposed) return;
            let resetReached = false;
            const limits = limitsEntry.data;
            if (limits && limits.go) {
                const nowAfter = nowMs();
                const meters = [limits.go.rolling, limits.go.weekly, limits.go.monthly];
                for (let i = 0; i < meters.length; i++) {
                    const meter = meters[i];
                    if (meter && meter.resetsAt > 0 && meter.resetsAt <= nowAfter + 1000) {
                        resetReached = true;
                    }
                }
            }
            bump();
            if (resetReached) scheduleLimitsRefresh(1.0);
            scheduleCountdown();
        });
    }

    // ---------------------------------------------------------------------
    // Derived model handed to the presentation layer
    // ---------------------------------------------------------------------

    function modelFor(view) {
        const entry = limitsEntry;
        const hasLimits = data.hasLimits(entry.data);
        return {
            limits: hasLimits ? entry.data : null,
            now: nowMs(),
            stale: entry.error === true && hasLimits,
            offline: !serverConnected || netError,
            dark: view ? view.dark === true : false,
            reducedMotion: view ? view.reducedMotion === true : false,
        };
    }

    function makeActions() {
        return {
            openUsageUrl: function (url) {
                if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
                try {
                    System.OpenExternal(url);
                } catch (_err) {
                    // Ignored: opening the external usage page is best-effort.
                }
            },
        };
    }

    // ---------------------------------------------------------------------
    // Host event subscriptions
    // ---------------------------------------------------------------------

    function eventSessionId(event) {
        if (!event || !event.data) return "";
        const payload = event.data;
        const body =
            payload && typeof payload === "object" && payload.sessionID == null ? payload.data : payload;
        if (!body || typeof body !== "object") return "";
        return typeof body.sessionID === "string" ? body.sessionID : "";
    }

    Sessions.RoutedChanged.Connect((session) => {
        if (disposed) return;
        ensureLimits(false, session && typeof session.directory === "string" ? session.directory : "");
        bump();
    });

    Server.Connected.Connect((connected) => {
        const up = connected === true;
        if (serverConnected === up) return;
        serverConnected = up;
        if (up) {
            netError = false;
            ensureLimits(true);
        }
        bump();
    });

    Server.OnEvent("credential.switched").Connect(onAccountChanged);
    Server.OnEvent("credential.updated").Connect(onAccountChanged);
    Server.OnEvent("integration.updated").Connect(onAccountChanged);

    Server.OnEvent("session.execution.succeeded").Connect((event) => {
        if (disposed) return;
        if (!eventSessionId(event)) return;
        scheduleLimitsRefresh(EVENT_REFRESH_DELAY);
    });

    Server.OnEvent("session.usage.updated").Connect((event) => {
        if (disposed) return;
        if (!eventSessionId(event)) return;
        scheduleLimitsRefresh(EVENT_REFRESH_DELAY);
    });

    try {
        ctx.FocusChanged.Connect((focused) => {
            if (disposed) return;
            if (focused === true) scheduleLimitsRefresh(0.2);
        });
    } catch (_err) {
        // FocusChanged is optional; polling still keeps the card fresh.
    }

    Theme.Changed.Connect(() => bump());
    I18n.Changed.Connect(() => bump());
    if (App && App.ReducedMotionChanged) App.ReducedMotionChanged.Connect(() => bump());

    ctx.Disposing.Connect(() => {
        disposed = true;
        cancelHandle(pollHandle);
        pollHandle = null;
        cancelHandle(limitsRefreshTimer);
        limitsRefreshTimer = null;
        clearCountdown();
    });

    function safeThemeId() {
        try {
            const theme = Theme.Current();
            return theme && theme.id ? String(theme.id) : "";
        } catch (_err) {
            return "";
        }
    }

    function safeLocale() {
        try {
            const loc = I18n.Locale();
            return loc && loc.id ? String(loc.id) : "";
        } catch (_err) {
            return "";
        }
    }

    // ---------------------------------------------------------------------
    // Contribution: compact card in the sidebar footer
    // ---------------------------------------------------------------------

    ctx.AddSlot({
        id: "usage-limits",
        at: "sidebar.footer",
        order: 10,
        render: (view, props) => {
            if (disposed) return null;
            const directory = props && typeof props.directory === "string" ? props.directory : "";
            const version = [
                String(changed.Version()),
                safeThemeId(),
                view.dark ? "dark" : "light",
                view.reducedMotion ? "rm" : "full",
                safeLocale(),
                directory,
            ].join(":");
            return view.Memo("usage-limits-sidebar", version, () => {
                try {
                    task.defer(() => {
                        if (disposed) return;
                        try {
                            ensureLimits(false, directory);
                        } catch (err) {
                            console.warn("usage-limits: " + String(err));
                        }
                    });
                } catch (_err) {
                    // Scheduling is best-effort; polling still refreshes the card.
                }
                const m = modelFor(view);
                return views.renderSidebarLimits(view, m, makeActions());
            });
        },
    });

    // ---------------------------------------------------------------------
    // Command
    // ---------------------------------------------------------------------

    ctx.AddCommand({
        id: "refresh",
        title: I18n.T("commands.refreshTitle"),
        description: I18n.T("commands.refreshDescription"),
        keywords: "usage limits refresh reload opencode go console sidebar",
        slash: { name: "usage-refresh" },
        run: () => {
            ensureLimits(true, currentDirectory());
        },
    });

    // ---------------------------------------------------------------------
    // Initial load + periodic refresh
    // ---------------------------------------------------------------------

    ensureLimits(false);
    pollHandle = task.delay(LIMITS_POLL_SECONDS, pollLimits);
});
