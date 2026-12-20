"use strict";

// Usage HUD: live session cost, tokens, context window, plan limits and usage
// trends for OpenCode Desktop. This module wires host services, caches the
// server reads and hands pure derived models to the presentation layer.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const format = require("./lib/format");
const data = require("./lib/data");
const viewsModule = require("./lib/views");

const PANEL_ID = "usage";

// Freshness windows for the cached server reads (milliseconds).
const DETAIL_TTL_BUSY = 2500;
const DETAIL_TTL_IDLE = 15000;
const CONTEXT_TTL_BUSY = 2500;
const CONTEXT_TTL_IDLE = 15000;
const LIMITS_TTL = 30000;
const STATS_TTL = 15000;
const MIN_GAP = 600;
const FORCE_GAP = 400;

// Event coalescing while a turn runs (seconds).
const DEBOUNCE_BUSY = 0.9;
const DEBOUNCE_IDLE = 0.2;
const HEARTBEAT = 4;
const MAX_WATCHED = 4;

function isRunning(session) {
    if (!session) return false;
    return (
        session.busy === true ||
        session.status === "busy" ||
        session.status === "waiting-permission" ||
        session.status === "waiting-question"
    );
}

module.exports = plugin.defineWindow((ctx) => {
    const Sessions = ctx.GetService("Sessions");
    const Models = ctx.GetService("Models");
    const Server = ctx.GetService("Server");
    const Store = ctx.GetService("Store");
    const Layout = ctx.GetService("Layout");
    const Theme = ctx.GetService("Theme");
    const System = ctx.GetService("System");
    const I18n = ctx.GetService("I18n");
    const App = ctx.GetService("App");
    const Popover = ctx.GetService("Popover");

    const views = viewsModule.createViews({ ui: ui, format: format, data: data, i18n: I18n });

    // ---------------------------------------------------------------------
    // Persistent preferences
    // ---------------------------------------------------------------------

    const showPill = Store.Value("show-composer-pill", true);
    const showFooter = Store.Value("show-message-footer", true);
    const showTitlebar = Store.Value("show-titlebar-item", true);
    const rangeStore = Store.Value("stats-range", "7");

    function currentRange() {
        const value = rangeStore.Get();
        return value === "14" || value === "30" ? value : "7";
    }

    function rangeDays(range) {
        return range === "14" ? 14 : range === "30" ? 30 : 7;
    }

    // ---------------------------------------------------------------------
    // Plugin state
    // ---------------------------------------------------------------------

    const changed = ctx.CreateSignal();
    let disposed = false;

    // Per-session caches.
    const details = {}; // sid -> { data, at, loading, error, startedAt, seq }
    const contexts = {}; // sid -> { data, at, loading, error, startedAt, seq }
    const live = {}; // sid -> { cost, tokens, at }
    const refreshing = {}; // sid -> true while a manual refresh is settling

    // Global caches.
    let limitsEntry = { data: null, at: 0, loading: false, error: false, startedAt: 0, seq: 0 };
    const statsEntries = {}; // range -> { data, at, loading, error, startedAt, seq }

    // Local view state.
    const uiState = { itemsOpen: {}, hover: {}, copied: {} };
    const watched = {}; // sid -> directory
    const watchedOrder = [];
    const refreshTimers = {};
    const copiedTimers = [];
    let statsTimer = null;

    let seqCounter = 0;
    let serverConnected = true;
    let netError = false;
    let copyingTimers = {};

    let heartbeatHandle = null;
    let pillContribution = null;
    let footerContribution = null;
    let titlebarContribution = null;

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

    function isRouted(sid) {
        if (!sid) return false;
        const routed = Sessions.Routed();
        return !!(routed && routed.id === sid);
    }

    function panelIsOpen() {
        try {
            return Layout.PanelState(PANEL_ID) !== "closed";
        } catch (_err) {
            return false;
        }
    }

    function sessionVersionOf(sid) {
        const session = sid ? Sessions.Get(sid) : null;
        return session ? session.version : 0;
    }

    // ---------------------------------------------------------------------
    // Watched sessions
    // ---------------------------------------------------------------------

    function touch(sid, directory) {
        if (!sid) return;
        if (watched[sid] === undefined) {
            watchedOrder.push(sid);
            while (watchedOrder.length > MAX_WATCHED) {
                const old = watchedOrder.shift();
                delete watched[old];
            }
        }
        watched[sid] = typeof directory === "string" ? directory : "";
    }

    // ---------------------------------------------------------------------
    // Server reads
    // ---------------------------------------------------------------------

    async function getJson(path) {
        let res = null;
        try {
            res = await Server.RequestAsync("GET", path);
        } catch (err) {
            netError = true;
            return { ok: false, json: null, error: String(err || "request failed") };
        }
        if (res && res.ok) {
            netError = false;
            return { ok: true, json: res.json, error: null };
        }
        const status = res ? res.status : 0;
        if (status === 0) netError = true;
        return { ok: false, json: res ? res.json : null, error: res && res.error ? String(res.error) : "HTTP " + status };
    }

    function cancelHandle(handle) {
        if (!handle) return;
        try {
            if (typeof handle.cancel === "function") handle.cancel();
            else if (typeof task.cancel === "function") task.cancel(handle);
        } catch (_err) {
            // Cancelling an already-finished task is harmless.
        }
    }

    function runFetch(entry, path, onResult) {
        entry.loading = true;
        entry.startedAt = nowMs();
        const mySeq = ++seqCounter;
        entry.seq = mySeq;
        task.spawn(async () => {
            try {
                const out = await getJson(path);
                if (disposed || entry.seq !== mySeq) return;
                entry.loading = false;
                entry.at = nowMs();
                try {
                    onResult(out);
                } catch (err) {
                    entry.error = true;
                    console.warn("usage-hud: " + String(err));
                }
            } catch (err) {
                if (entry.seq === mySeq) {
                    entry.loading = false;
                    entry.error = true;
                }
                console.warn("usage-hud: " + String(err));
            }
        });
    }

    function ensureDetail(sid, force) {
        if (!sid || disposed) return;
        const now = nowMs();
        let entry = details[sid];
        if (!entry) {
            entry = { data: null, at: 0, loading: false, error: false, startedAt: 0, seq: 0 };
            details[sid] = entry;
        }
        if (entry.loading) return;
        if (now - entry.startedAt < (force ? FORCE_GAP : MIN_GAP)) return;
        if (!force) {
            const session = Sessions.Get(sid);
            const ttl = entry.error && !entry.data ? 10000 : isRunning(session) ? DETAIL_TTL_BUSY : DETAIL_TTL_IDLE;
            if (entry.at > 0 && now - entry.at < ttl) return;
        }
        const path = "/api/session/" + Server.EncodeUri(sid);
        runFetch(entry, path, (out) => {
            if (out.ok) {
                const parsed = data.parseDetail(out.json);
                if (parsed) {
                    entry.data = parsed;
                    entry.error = false;
                } else {
                    entry.error = true;
                }
            } else {
                entry.error = true;
            }
            bump();
            maybeFinishRefresh(sid);
        });
    }

    function ensureContext(sid, force) {
        if (!sid || disposed) return;
        const now = nowMs();
        let entry = contexts[sid];
        if (!entry) {
            entry = { data: null, at: 0, loading: false, error: false, startedAt: 0, seq: 0 };
            contexts[sid] = entry;
        }
        if (entry.loading) return;
        if (now - entry.startedAt < (force ? FORCE_GAP : MIN_GAP)) return;
        if (!force) {
            const session = Sessions.Get(sid);
            const ttl = entry.error && !entry.data ? 10000 : isRunning(session) ? CONTEXT_TTL_BUSY : CONTEXT_TTL_IDLE;
            if (entry.at > 0 && now - entry.at < ttl) return;
        }
        const path = "/api/experimental/session/" + Server.EncodeUri(sid) + "/context/usage";
        runFetch(entry, path, (out) => {
            if (out.ok) {
                const parsed = data.parseContext(out.json);
                if (parsed) {
                    entry.data = parsed;
                    entry.error = false;
                } else {
                    entry.error = true;
                }
            } else {
                entry.error = true;
            }
            bump();
            maybeFinishRefresh(sid);
        });
    }

    function ensureLimits(force) {
        if (disposed) return;
        if (limitsEntry.loading) return;
        const now = nowMs();
        if (now - limitsEntry.startedAt < (force ? FORCE_GAP : MIN_GAP)) return;
        if (!force && limitsEntry.at > 0) {
            const ttl = limitsEntry.error && !limitsEntry.data ? 10000 : LIMITS_TTL;
            if (now - limitsEntry.at < ttl) return;
        }
        const entry = limitsEntry;
        runFetch(entry, "/api/experimental/usage/limits", (out) => {
            if (out.ok) {
                const parsed = data.parseLimits(out.json);
                if (parsed) {
                    entry.data = parsed;
                    entry.error = false;
                } else {
                    entry.error = true;
                }
            } else {
                entry.error = true;
            }
            bump();
            maybeFinishRefreshAll();
        });
    }

    function ensureStats(range, force) {
        if (disposed) return;
        const r = range === "14" || range === "30" ? range : "7";
        const now = nowMs();
        let entry = statsEntries[r];
        if (!entry) {
            entry = { data: null, at: 0, loading: false, error: false, startedAt: 0, seq: 0 };
            statsEntries[r] = entry;
        }
        if (entry.loading) return;
        if (now - entry.startedAt < (force ? FORCE_GAP : MIN_GAP)) return;
        if (!force && entry.at > 0) {
            const ttl = entry.error && !entry.data ? 12000 : STATS_TTL;
            if (now - entry.at < ttl) return;
        }
        const days = rangeDays(r);
        const start = new Date(now);
        start.setHours(0, 0, 0, 0);
        start.setDate(start.getDate() - (days - 1));
        const from = start.getTime();
        const to = now;
        const path = "/api/experimental/session/stats?from=" + String(from) + "&to=" + String(to);
        runFetch(entry, path, (out) => {
            if (out.ok) {
                const parsed = data.parseStats(out.json);
                if (parsed) {
                    entry.data = parsed;
                    entry.error = false;
                } else {
                    entry.error = true;
                }
            } else {
                entry.error = true;
            }
            bump();
            maybeFinishRefreshAll();
        });
    }

    // Kick stale reads after the current render or event batch commits.
    function ensureSoon(sid, directory, opts) {
        if (!sid) return;
        touch(sid, directory);
        const o = opts || {};
        try {
            task.defer(() => {
                if (disposed) return;
                try {
                    ensureDetail(sid, false);
                    ensureContext(sid, false);
                    if (o.limits) ensureLimits(false);
                    if (o.stats) ensureStats(o.range || currentRange(), false);
                } catch (err) {
                    console.warn("usage-hud: " + String(err));
                }
            });
        } catch (_err) {
            // Scheduling is best-effort; the heartbeat still refreshes the data.
        }
    }

    // ---------------------------------------------------------------------
    // Manual refresh bookkeeping
    // ---------------------------------------------------------------------

    function anyLoadingFor(sid) {
        const detail = sid ? details[sid] : null;
        const context = sid ? contexts[sid] : null;
        if (detail && detail.loading) return true;
        if (context && context.loading) return true;
        if (limitsEntry.loading) return true;
        for (const r in statsEntries) {
            if (Object.prototype.hasOwnProperty.call(statsEntries, r) && statsEntries[r] && statsEntries[r].loading) return true;
        }
        return false;
    }

    function maybeFinishRefresh(sid) {
        if (!sid || !refreshing[sid]) return;
        if (anyLoadingFor(sid)) return;
        delete refreshing[sid];
        bump();
    }

    function maybeFinishRefreshAll() {
        for (const sid in refreshing) {
            if (Object.prototype.hasOwnProperty.call(refreshing, sid)) maybeFinishRefresh(sid);
        }
    }

    function refreshAll(sid, directory) {
        if (!sid) return;
        touch(sid, directory);
        refreshing[sid] = true;
        bump();
        ensureDetail(sid, true);
        ensureContext(sid, true);
        ensureLimits(true);
        ensureStats(currentRange(), true);
        maybeFinishRefresh(sid);
    }

    // ---------------------------------------------------------------------
    // Event coalescing
    // ---------------------------------------------------------------------

    function scheduleSessionRefresh(sid, seconds) {
        if (!sid || disposed) return;
        if (refreshTimers[sid]) return;
        refreshTimers[sid] = task.delay(seconds, () => {
            delete refreshTimers[sid];
            if (disposed) return;
            ensureDetail(sid, true);
            ensureContext(sid, true);
            if (panelIsOpen()) ensureStats(currentRange(), true);
        });
    }

    function scheduleStatsRefresh(seconds) {
        if (disposed) return;
        if (statsTimer) return;
        statsTimer = task.delay(seconds, () => {
            statsTimer = null;
            if (disposed) return;
            ensureStats(currentRange(), true);
        });
    }

    // ---------------------------------------------------------------------
    // Derived session model consumed by the presentation layer
    // ---------------------------------------------------------------------

    function tokensFromContext(context) {
        if (!context || !Array.isArray(context.steps)) return null;
        for (let i = context.steps.length - 1; i >= 0; i--) {
            const step = context.steps[i];
            const normalized = data.normalizeTokens(step);
            if (data.tokensTotal(normalized) > 0) return normalized;
        }
        return null;
    }

    function modelFor(sid, directory, opts) {
        const o = opts || {};
        const view = o.view || null;
        const now = nowMs();
        const session = sid ? Sessions.Get(sid) : null;
        const detailEntry = sid ? details[sid] : null;
        const contextEntry = sid ? contexts[sid] : null;
        const liveEntry = sid ? live[sid] : null;
        const detail = detailEntry && detailEntry.data ? detailEntry.data : null;
        const context = contextEntry && contextEntry.data ? contextEntry.data : null;

        let latestStep = data.fromHostUsage(session ? session.usage : null);
        if (!latestStep || data.tokensTotal(latestStep) <= 0) latestStep = tokensFromContext(context);
        const hostTokens = latestStep || data.normalizeTokens(null);

        // Cumulative session tokens: prefer the richest of detail, live events
        // and the host's latest step.
        let cumulative = null;
        let tokensEstimated = false;
        if (detail && data.tokensTotal(detail.tokens) > 0) cumulative = detail.tokens;
        if (liveEntry && liveEntry.tokens && data.tokensTotal(liveEntry.tokens) > 0) {
            if (!cumulative || data.tokensTotal(liveEntry.tokens) >= data.tokensTotal(cumulative)) cumulative = liveEntry.tokens;
        }
        if (!cumulative) {
            cumulative = hostTokens;
            tokensEstimated = data.tokensTotal(hostTokens) > 0;
        }
        const tokens = data.normalizeTokens(cumulative);

        const cost = Math.max(
            data.num(session ? session.cost : 0),
            liveEntry ? data.num(liveEntry.cost) : 0,
            detail ? data.num(detail.cost) : 0
        );

        const contextModel = context && context.window ? context.window.model : null;
        const detailModel = detail ? detail.model : null;
        const providerId =
            (session && session.providerId) ||
            (session && session.usageProviderId) ||
            (detailModel && detailModel.providerID) ||
            (contextModel && contextModel.providerID) ||
            "";
        const modelId =
            (session && session.modelId) ||
            (session && session.usageModelId) ||
            (detailModel && detailModel.id) ||
            (contextModel && contextModel.id) ||
            "";

        let info = data.modelInfo(Models, providerId, modelId);
        let contextInfo = data.modelInfo(Models, contextModel ? contextModel.providerID : "", contextModel ? contextModel.id : "");
        if ((!contextInfo || !(contextInfo.contextLimit > 0)) && info) contextInfo = info;
        const contextLimit = contextInfo && typeof contextInfo.contextLimit === "number" ? contextInfo.contextLimit : 0;
        const labelInfo = info || contextInfo;
        let modelLabel = "";
        if (labelInfo) {
            if (labelInfo.modelName) modelLabel = labelInfo.modelName;
            else if (labelInfo.providerName) modelLabel = labelInfo.providerName;
        }
        if (!modelLabel && modelId) modelLabel = modelId;
        const modelPaid = info && typeof info.paid === "boolean" ? info.paid : undefined;

        const derived = data.deriveContext(context, hostTokens, contextLimit);
        const buckets = data.summarizeBuckets(context);
        const items = data.summarizeItems(context, 8);

        const range = currentRange();
        const days = rangeDays(range);
        const statsEntry = statsEntries[range] || null;
        const statsData = statsEntry ? statsEntry.data : null;

        const detailLoading = !detailEntry || detailEntry.loading || (detailEntry.at === 0 && !detailEntry.error);
        const contextLoading = !contextEntry || contextEntry.loading || (contextEntry.at === 0 && !contextEntry.error);
        const limitsLoading = limitsEntry.loading === true;
        const statsLoading = !!statsEntry && statsEntry.loading === true;
        const syncing = !!(
            (sid && refreshing[sid]) ||
            detailLoading ||
            contextLoading ||
            limitsLoading ||
            statsLoading
        );

        const status = data.statusOf(session);
        const width = typeof o.width === "number" ? o.width : 0;
        let narrow = o.narrow === true;
        let compact = o.compact === true;
        if (width > 0) {
            narrow = narrow || width < 320;
            compact = compact || width < 280;
        } else if (o.surface === "panel") {
            try {
                narrow = Layout.Narrow();
            } catch (_err) {
                narrow = false;
            }
        }

        let dark = false;
        let reducedMotion = false;
        if (view) {
            dark = view.dark === true;
            reducedMotion = view.reducedMotion === true;
        } else {
            try {
                dark = Theme.IsDark() === true;
            } catch (_err) {
                dark = false;
            }
            try {
                reducedMotion = App.ReducedMotion() === true;
            } catch (_err) {
                reducedMotion = false;
            }
        }

        return {
            noSession: !sid,
            sid: sid || "",
            directory: directory || (session && session.directory) || "",
            modelLabel: modelLabel,
            modelPaid: modelPaid,
            cost: cost,
            tokens: tokens,
            tokensTotal: data.tokensTotal(tokens),
            tokensEstimated: tokensEstimated,
            latestStep: latestStep,
            derived: derived,
            buckets: buckets,
            items: items,
            itemsOpen: !!(sid && uiState.itemsOpen[sid] === true),
            limits: limitsEntry.data,
            limitsLoading: !limitsEntry.data && !limitsEntry.error,
            limitsError: limitsEntry.error === true,
            stats: statsData,
            statsLoading: !statsData && !(statsEntry && statsEntry.error),
            statsError: !!(statsEntry && statsEntry.error) && !statsData,
            range: range,
            days: days,
            activity: data.buildActivity(statsData, days, now),
            topModels: statsData ? data.summarizeModels(statsData, Models, 4) : [],
            hoverIndex: sid && typeof uiState.hover[sid] === "number" ? uiState.hover[sid] : -1,
            now: now,
            copied: !!(sid && uiState.copied[sid] === true),
            syncing: syncing,
            status: status,
            busy: !!(session && (session.busy === true || session.status === "busy")),
            offline: !serverConnected || netError,
            narrow: narrow,
            compact: compact,
            dark: dark,
            reducedMotion: reducedMotion,
        };
    }

    // ---------------------------------------------------------------------
    // Actions handed to the views
    // ---------------------------------------------------------------------

    function copySummary(sid) {
        if (!sid) return;
        const session = Sessions.Get(sid);
        const directory = session && typeof session.directory === "string" ? session.directory : watched[sid] || "";
        const m = modelFor(sid, directory, {});
        const detail = details[sid] && details[sid].data ? details[sid].data : null;
        const liveEntry = live[sid] || null;
        const lines = data.buildSummaryLines({
            session: session,
            detail: detail,
            liveTokens: liveEntry ? liveEntry.tokens : null,
            tokens: m.tokens,
            latestStep: m.latestStep,
            cost: m.cost,
            derived: m.derived,
            limits: limitsEntry.data,
            modelName: m.modelLabel,
            i18n: I18n,
        });
        try {
            System.CopyText(lines.join("\n"));
        } catch (_err) {
            return;
        }
        uiState.copied[sid] = true;
        bump();
        if (copyingTimers[sid]) {
            cancelHandle(copyingTimers[sid]);
        }
        copyingTimers[sid] = task.delay(1.8, () => {
            delete copyingTimers[sid];
            if (uiState.copied[sid]) {
                delete uiState.copied[sid];
                bump();
            }
        });
    }

    function makeActions(sid, directory) {
        return {
            refresh: function () {
                refreshAll(sid, directory);
            },
            copy: function () {
                copySummary(sid);
            },
            setItemsOpen: function (open) {
                if (!sid) return;
                uiState.itemsOpen[sid] = open === true;
                bump();
            },
            setRange: function (value) {
                if (value !== "7" && value !== "14" && value !== "30") return;
                if (currentRange() === value) return;
                rangeStore.Set(value);
                ensureStats(value, false);
                bump();
            },
            setHover: function (index) {
                if (!sid) return;
                const next = typeof index === "number" && index >= 0 ? index : -1;
                const prev = typeof uiState.hover[sid] === "number" ? uiState.hover[sid] : -1;
                if (prev === next) return;
                uiState.hover[sid] = next;
                bump();
            },
            openUsageUrl: function (url) {
                if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
                try {
                    System.OpenExternal(url);
                } catch (_err) {
                    // ignored
                }
            },
            openPanel: function () {
                try {
                    Popover.Close();
                } catch (_err) {
                    // ignored
                }
                try {
                    Layout.OpenPanel(PANEL_ID, { transition: "default" });
                } catch (_err) {
                    // ignored
                }
            },
        };
    }

    // ---------------------------------------------------------------------
    // Host event subscriptions
    // ---------------------------------------------------------------------

    function eventData(event) {
        if (!event || !event.data) return null;
        const payload = event.data;
        if (payload.data && typeof payload.data === "object" && typeof payload.data.sessionID === "string") return payload.data;
        return payload;
    }

    Sessions.RoutedChanged.Connect((session) => {
        if (disposed) return;
        if (session && session.id) {
            touch(session.id, session.directory);
            ensureDetail(session.id, false);
            ensureContext(session.id, false);
            if (panelIsOpen()) ensureStats(currentRange(), false);
        }
        ensureLimits(false);
        bump();
    });

    Sessions.Changed.Connect((session) => {
        if (disposed || !session || !session.id) return;
        const sid = session.id;
        const tracked = watched[sid] !== undefined || isRouted(sid);
        if (!tracked) return;
        if (isRunning(session)) {
            scheduleSessionRefresh(sid, DEBOUNCE_BUSY);
            if (panelIsOpen()) scheduleStatsRefresh(1.5);
        } else {
            scheduleSessionRefresh(sid, DEBOUNCE_IDLE);
            if (panelIsOpen()) scheduleStatsRefresh(0.5);
        }
        bump();
    });

    Server.OnEvent("session.usage.updated").Connect((event) => {
        if (disposed) return;
        const payload = eventData(event);
        if (!payload || typeof payload.sessionID !== "string") return;
        const sid = payload.sessionID;
        const prev = live[sid];
        live[sid] = {
            cost: Math.max(data.num(payload.cost), prev ? prev.cost : 0),
            tokens: payload.tokens ? data.normalizeTokens(payload.tokens) : prev ? prev.tokens : null,
            at: nowMs(),
        };
        if (watched[sid] !== undefined || isRouted(sid)) {
            scheduleSessionRefresh(sid, DEBOUNCE_BUSY);
            if (panelIsOpen()) scheduleStatsRefresh(1.5);
            bump();
        }
    });

    Server.OnEvent("session.idle").Connect((event) => {
        if (disposed) return;
        const payload = eventData(event);
        const sid = payload && typeof payload.sessionID === "string" ? payload.sessionID : "";
        if (sid && (watched[sid] !== undefined || isRouted(sid))) {
            scheduleSessionRefresh(sid, DEBOUNCE_IDLE);
            if (panelIsOpen()) scheduleStatsRefresh(0.5);
        }
    });

    Server.OnEvent("session.compaction.ended").Connect((event) => {
        if (disposed) return;
        const payload = eventData(event);
        const sid = payload && typeof payload.sessionID === "string" ? payload.sessionID : "";
        if (sid && (watched[sid] !== undefined || isRouted(sid))) scheduleSessionRefresh(sid, 0.3);
    });

    Server.Connected.Connect((connected) => {
        const up = connected === true;
        if (serverConnected === up) return;
        serverConnected = up;
        if (up) {
            netError = false;
            const routed = Sessions.Routed();
            if (routed && routed.id) {
                ensureDetail(routed.id, true);
                ensureContext(routed.id, true);
            }
            ensureLimits(true);
            if (panelIsOpen()) ensureStats(currentRange(), true);
        }
        bump();
    });

    Models.Changed.Connect(() => {
        bump();
    });

    Theme.Changed.Connect(() => {
        bump();
    });

    I18n.Changed.Connect(() => {
        bump();
    });

    App.LocaleChanged.Connect(() => {
        bump();
    });

    App.ReducedMotionChanged.Connect(() => {
        bump();
    });

    function refreshChrome() {
        if (disposed) return;
        if (pillContribution && typeof pillContribution.Refresh === "function") {
            try {
                pillContribution.Refresh();
            } catch (_err) {
                // ignored
            }
        }
        if (titlebarContribution && typeof titlebarContribution.Refresh === "function") {
            try {
                titlebarContribution.Refresh();
            } catch (_err) {
                // ignored
            }
        }
        if (footerContribution && typeof footerContribution.Refresh === "function") {
            try {
                footerContribution.Refresh();
            } catch (_err) {
                // ignored
            }
        }
        bump();
    }

    showPill.Changed.Connect(refreshChrome);
    showFooter.Changed.Connect(refreshChrome);
    showTitlebar.Changed.Connect(refreshChrome);
    rangeStore.Changed.Connect(() => {
        if (disposed) return;
        ensureStats(currentRange(), false);
        bump();
    });

    ctx.Disposing.Connect(() => {
        disposed = true;
        if (heartbeatHandle) {
            cancelHandle(heartbeatHandle);
            heartbeatHandle = null;
        }
        for (const sid in refreshTimers) {
            if (Object.prototype.hasOwnProperty.call(refreshTimers, sid)) {
                cancelHandle(refreshTimers[sid]);
            }
        }
        if (statsTimer) {
            cancelHandle(statsTimer);
            statsTimer = null;
        }
        for (const sid in copyingTimers) {
            if (Object.prototype.hasOwnProperty.call(copyingTimers, sid)) {
                cancelHandle(copyingTimers[sid]);
            }
        }
    });

    // ---------------------------------------------------------------------
    // Heartbeat: keeps visible surfaces fresh even without server events
    // ---------------------------------------------------------------------

    function heartbeat() {
        if (disposed) return;
        const panelOpen = panelIsOpen();
        for (const sid in watched) {
            if (!Object.prototype.hasOwnProperty.call(watched, sid)) continue;
            const session = Sessions.Get(sid);
            if (!session) continue;
            ensureDetail(sid, false);
            ensureContext(sid, false);
        }
        if (panelOpen) {
            ensureLimits(false);
            ensureStats(currentRange(), false);
        } else if (limitsEntry.at === 0) {
            ensureLimits(false);
        }
        heartbeatHandle = task.delay(HEARTBEAT, heartbeat);
    }

    // ---------------------------------------------------------------------
    // Contributions: panel, composer pill, title bar, message footer, commands
    // ---------------------------------------------------------------------

    pillContribution = ctx.AddComposerPill({
        id: "usage",
        order: 25,
        show: (props) => {
            if (!showPill.Get()) return null;
            const sid = props && typeof props.sessionId === "string" ? props.sessionId : "";
            const directory = props && typeof props.directory === "string" ? props.directory : "";
            if (!sid) return null;
            const session = Sessions.Get(sid);
            if (!session && !(details[sid] && details[sid].data)) return null;
            ensureSoon(sid, directory, null);
            const m = modelFor(sid, directory, { surface: "pill" });
            const costText = format.currency(I18n, m.cost);
            const tokensText = format.compact(m.derived.measured);
            const hasLimit = m.derived.hasLimit;
            const percentText = format.percentValue(m.derived.percent);
            const label = hasLimit
                ? I18n.T("pill.label", { cost: costText, tokens: tokensText, percent: percentText })
                : I18n.T("pill.labelNoLimit", { cost: costText, tokens: tokensText });
            const title = hasLimit
                ? I18n.T("pill.tooltip", { cost: costText, tokens: tokensText, percent: percentText })
                : I18n.T("pill.tooltipNoLimit", { cost: costText, tokens: tokensText });
            let tone;
            if (m.busy) tone = "accent";
            else if (m.derived.tone === "danger") tone = "danger";
            else if (m.derived.tone === "warning") tone = "warning";
            return { label: label, icon: "hud", tone: tone, title: title };
        },
        renderMenu: (view, props) => {
            const sid = props && typeof props.sessionId === "string" ? props.sessionId : "";
            const directory = props && typeof props.directory === "string" ? props.directory : "";
            const version = [
                sid,
                changed.Version(),
                safeThemeId(),
                view.dark ? "dark" : "light",
                view.reducedMotion ? "rm" : "full",
                safeLocale(),
                String(sessionVersionOf(sid)),
                String(showFooter.Version()),
                String(showPill.Version()),
            ].join(":");
            return view.Memo("usage-pill-menu", version, () => {
                ensureSoon(sid, directory, { limits: true });
                const m = modelFor(sid, directory, { view: view, surface: "pill-menu", width: 332 });
                return views.renderPillMenu(view, m, makeActions(sid, directory));
            });
        },
    });

    footerContribution = ctx.AddSlot({
        id: "usage-footer",
        at: "session.message.footer",
        render: (view, props) => {
            if (!showFooter.Get()) return null;
            if (!props || !props.messageId) return null;
            const input = data.num(props.inputTokens);
            const output = data.num(props.outputTokens);
            const reasoning = data.num(props.reasoningTokens);
            const cacheRead = data.num(props.cacheReadTokens);
            const cacheWrite = data.num(props.cacheWriteTokens);
            const cost = data.num(props.cost);
            const steps = data.num(props.steps);
            const completed = props.completed !== false;
            if (input + output + reasoning + cacheRead + cacheWrite === 0 && cost === 0 && steps === 0) return null;
            return views.renderFooter(view, {
                input: input,
                output: output,
                reasoning: reasoning,
                cacheRead: cacheRead,
                cacheWrite: cacheWrite,
                cost: cost,
                steps: steps,
                completed: completed,
                reducedMotion: view.reducedMotion === true,
            });
        },
    });

    titlebarContribution = ctx.AddTitlebarItem({
        id: "usage",
        alwaysInTitlebar: true,
        show: () => {
            if (!showTitlebar.Get()) return null;
            const routed = Sessions.Routed();
            if (!routed || !routed.id) return null;
            const sid = routed.id;
            const directory = routed.directory || "";
            ensureSoon(sid, directory, null);
            const m = modelFor(sid, directory, { surface: "titlebar" });
            const costText = format.currency(I18n, m.cost);
            let label = costText;
            let detail = costText;
            if (m.derived.hasLimit) {
                const pct = format.percentValue(m.derived.percent);
                label = costText + " · " + pct;
                detail =
                    costText +
                    " · " +
                    I18n.T("context.usedOf", {
                        used: format.number(I18n, m.derived.measured, 0),
                        limit: format.number(I18n, m.derived.limit, 0),
                    }) +
                    " (" +
                    pct +
                    ")";
            }
            let pressed = false;
            try {
                const state = Layout.PanelState(PANEL_ID);
                pressed = state === "visible" || state === "selected";
            } catch (_err) {
                pressed = false;
            }
            return {
                label: label,
                title: I18n.T("titlebar.title", { label: detail }),
                icon: "hud",
                pressed: pressed,
            };
        },
        run: () => {
            try {
                Layout.TogglePanel(PANEL_ID, { transition: "default" });
            } catch (_err) {
                // ignored
            }
        },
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

    ctx.AddPanel({
        id: PANEL_ID,
        title: I18n.T("title"),
        description: I18n.T("panelDescription"),
        icon: "hud",
        order: 30,
        mobile: { title: I18n.T("title"), order: 40, kind: "menu", icon: "hud", cached: true },
        onFocus: (props) => {
            if (disposed) return;
            const sid = props && typeof props.sessionId === "string" ? props.sessionId : "";
            const directory = props && typeof props.directory === "string" ? props.directory : "";
            if (sid) {
                touch(sid, directory);
                ensureDetail(sid, false);
                ensureContext(sid, false);
            }
            ensureLimits(false);
            ensureStats(currentRange(), false);
        },
        render: (view, props) => {
            const sid = props && typeof props.sessionId === "string" ? props.sessionId : "";
            const directory = props && typeof props.directory === "string" ? props.directory : "";
            const range = currentRange();
            if (sid) ensureSoon(sid, directory, { limits: true, stats: true, range: range });
            else {
                task.defer(() => {
                    if (disposed) return;
                    ensureLimits(false);
                    ensureStats(currentRange(), false);
                });
            }
            const session = sid ? Sessions.Get(sid) : null;
            const version = [
                sid,
                changed.Version(),
                safeThemeId(),
                view.dark ? "dark" : "light",
                view.reducedMotion ? "rm" : "full",
                safeLocale(),
                range,
                String(rangeStore.Version()),
                String(showPill.Version()),
                String(showFooter.Version()),
                String(showTitlebar.Version()),
                String(props && props.width),
                String(props && props.height),
                props && props.compact ? "compact" : "wide",
                props && props.placement ? props.placement : "side",
                String(session ? session.version : 0),
                String(session ? session.messagesVersion : 0),
            ].join(":");
            return view.Memo("usage-panel", version, () => {
                const opts = {
                    view: view,
                    surface: "panel",
                    width: props && typeof props.width === "number" ? props.width : 0,
                    compact: !!(props && props.compact === true),
                    placement: props && props.placement ? props.placement : "side",
                };
                const m = modelFor(sid, directory, opts);
                return views.renderPanel(view, m, makeActions(sid, directory));
            });
        },
    });

    // ---------------------------------------------------------------------
    // Commands and settings
    // ---------------------------------------------------------------------

    ctx.AddCommand({
        id: "toggle",
        title: I18n.T("commands.toggleTitle"),
        description: I18n.T("commands.toggleDescription"),
        keywords: "usage hud dashboard tokens cost context limits trends analytics",
        section: "session",
        bind: "mod+shift+u",
        slash: { name: "usage-hud" },
        requiresSession: true,
        run: () => {
            const routed = Sessions.Routed();
            if (!routed) return false;
            try {
                Layout.TogglePanel(PANEL_ID, { transition: "default" });
            } catch (_err) {
                return false;
            }
        },
    });

    ctx.AddCommand({
        id: "refresh",
        title: I18n.T("commands.refreshTitle"),
        description: I18n.T("commands.refreshDescription"),
        keywords: "usage hud refresh reload sync tokens cost limits",
        section: "session",
        slash: { name: "usage-refresh" },
        requiresSession: true,
        run: () => {
            const routed = Sessions.Routed();
            if (!routed) return false;
            refreshAll(routed.id, routed.directory || "");
        },
    });

    ctx.AddSetting({
        id: "show-composer-pill",
        title: I18n.T("settings.pill.title"),
        description: I18n.T("settings.pill.description"),
        keywords: "usage hud pill composer tokens cost context",
        render: (view) =>
            ui.switch({
                key: "usage-hud-setting-pill",
                label: I18n.T("settings.pill.title"),
                checked: showPill.Get() === true,
                onChange: view.Handler((event) => {
                    showPill.Set(event.checked === true);
                }),
            }),
    });

    ctx.AddSetting({
        id: "show-message-footer",
        title: I18n.T("settings.footer.title"),
        description: I18n.T("settings.footer.description"),
        keywords: "usage hud footer message turn tokens cost",
        render: (view) =>
            ui.switch({
                key: "usage-hud-setting-footer",
                label: I18n.T("settings.footer.title"),
                checked: showFooter.Get() === true,
                onChange: view.Handler((event) => {
                    showFooter.Set(event.checked === true);
                }),
            }),
    });

    ctx.AddSetting({
        id: "show-titlebar-item",
        title: I18n.T("settings.titlebar.title"),
        description: I18n.T("settings.titlebar.description"),
        keywords: "usage hud titlebar title bar cost context",
        render: (view) =>
            ui.switch({
                key: "usage-hud-setting-titlebar",
                label: I18n.T("settings.titlebar.title"),
                checked: showTitlebar.Get() === true,
                onChange: view.Handler((event) => {
                    showTitlebar.Set(event.checked === true);
                }),
            }),
    });

    // ---------------------------------------------------------------------
    // Initial load
    // ---------------------------------------------------------------------

    const initial = Sessions.Routed();
    if (initial && initial.id) {
        touch(initial.id, initial.directory);
        ensureDetail(initial.id, false);
        ensureContext(initial.id, false);
    }
    ensureLimits(false);
    if (panelIsOpen()) ensureStats(currentRange(), false);
    heartbeatHandle = task.delay(HEARTBEAT, heartbeat);
});
