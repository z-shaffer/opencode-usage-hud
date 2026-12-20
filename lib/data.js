"use strict";

// Pure normalization and derivation over the OpenCode server payloads. Nothing
// in here touches services or UI nodes, so every rule can be reasoned about and
// unit tested on its own.

var format = require("./format");

function num(value) {
    var n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function finite(value) {
    var n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

function normalizeTokens(raw) {
    if (!raw || typeof raw !== "object") {
        return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
    }
    var cache = raw.cache && typeof raw.cache === "object" ? raw.cache : {};
    return {
        input: num(raw.input),
        output: num(raw.output),
        reasoning: num(raw.reasoning),
        cacheRead: num(raw.cacheRead !== undefined ? raw.cacheRead : cache.read),
        cacheWrite: num(raw.cacheWrite !== undefined ? raw.cacheWrite : cache.write),
    };
}

function tokensTotal(tokens) {
    if (!tokens) return 0;
    return num(tokens.input) + num(tokens.output) + num(tokens.reasoning) + num(tokens.cacheRead) + num(tokens.cacheWrite);
}

function cacheTotal(tokens) {
    if (!tokens) return 0;
    return num(tokens.cacheRead) + num(tokens.cacheWrite);
}

/** Latest step usage from a host Session object. */
function fromHostUsage(usage) {
    if (!usage || typeof usage !== "object") return null;
    return normalizeTokens(usage);
}

function parseDetail(json) {
    var d = json && typeof json === "object" && json.data !== undefined ? json.data : json;
    if (!d || typeof d !== "object") return null;
    var model = null;
    if (d.model && typeof d.model === "object") {
        model = {
            id: String(d.model.id || ""),
            providerID: String(d.model.providerID || d.model.providerId || ""),
            variant: d.model.variant != null ? String(d.model.variant) : "",
        };
    }
    var location = null;
    if (d.location && typeof d.location === "object" && typeof d.location.directory === "string") {
        location = { directory: d.location.directory };
    }
    return {
        id: String(d.id || ""),
        title: typeof d.title === "string" ? d.title : "",
        cost: num(d.cost),
        tokens: normalizeTokens(d.tokens),
        model: model,
        outcome: typeof d.outcome === "string" ? d.outcome : "",
        location: location,
        time: d.time && typeof d.time === "object" ? d.time : null,
    };
}

function parseContext(json) {
    var d = json && typeof json === "object" && json.data !== undefined ? json.data : json;
    if (!d || typeof d !== "object") return null;
    var w = d.window && typeof d.window === "object" ? d.window : {};
    var model = null;
    if (w.model && typeof w.model === "object") {
        model = {
            id: String(w.model.id || ""),
            providerID: String(w.model.providerID || w.model.providerId || ""),
            variant: w.model.variant != null ? String(w.model.variant) : "",
        };
    }
    var buckets = [];
    if (Array.isArray(d.buckets)) {
        for (var i = 0; i < d.buckets.length; i++) {
            var b = d.buckets[i];
            if (!b || typeof b !== "object") continue;
            var tokens = num(b.tokens);
            if (tokens <= 0) continue;
            var items = [];
            if (Array.isArray(b.items)) {
                for (var j = 0; j < b.items.length; j++) {
                    var it = b.items[j];
                    if (!it || typeof it !== "object") continue;
                    items.push({
                        id: String(it.id || ""),
                        label: String(it.label || it.id || ""),
                        tokens: num(it.tokens),
                        chars: num(it.chars),
                    });
                }
            }
            buckets.push({
                id: String(b.id || "other"),
                tokens: tokens,
                count: num(b.count),
                items: items,
            });
        }
    }
    var steps = [];
    if (Array.isArray(d.steps)) {
        for (var k = 0; k < d.steps.length; k++) {
            var s = d.steps[k];
            if (!s || typeof s !== "object") continue;
            steps.push({
                seq: num(s.seq),
                messageID: String(s.messageID || ""),
                prompt: num(s.prompt),
                input: num(s.input),
                output: num(s.output),
                reasoning: num(s.reasoning),
                cacheRead: num(s.cacheRead),
                cacheWrite: num(s.cacheWrite),
                delta: finite(s.delta),
                primary: String(s.primary || ""),
                label: String(s.label || ""),
            });
        }
    }
    return {
        sessionID: String(d.sessionID || ""),
        throughSeq: num(d.throughSeq),
        compacted: d.compacted === true,
        compactionCount: num(d.compactionCount),
        estimatedTotal: num(d.estimatedTotal),
        window: {
            measured: num(w.measured),
            limit: num(w.limit),
            compactionTrigger: num(w.compactionTrigger),
            reserve: num(w.reserve),
            lastOutput: num(w.lastOutput),
            lastReasoning: num(w.lastReasoning),
            model: model,
        },
        cache: d.cache && typeof d.cache === "object" ? d.cache : null,
        media: d.media && typeof d.media === "object" ? d.media : null,
        buckets: buckets,
        steps: steps,
    };
}

function parseMeter(raw) {
    if (!raw || typeof raw !== "object") return null;
    return {
        percent: format.clamp(num(raw.percent), 0, 100),
        limited: raw.limited === true,
        resetsAt: num(raw.resetsAt),
    };
}

function parseLimits(json) {
    var d = json && typeof json === "object" && json.data !== undefined ? json.data : json;
    if (!d || typeof d !== "object") return null;
    var workspace = null;
    if (d.workspace && typeof d.workspace === "object") {
        workspace = {
            id: String(d.workspace.id || ""),
            name: String(d.workspace.name || ""),
            usageURL: typeof d.workspace.usageURL === "string" ? d.workspace.usageURL : "",
        };
    }
    var go = null;
    if (d.go && typeof d.go === "object") {
        go = {
            rolling: parseMeter(d.go.rolling),
            weekly: parseMeter(d.go.weekly),
            monthly: parseMeter(d.go.monthly),
        };
    }
    var budgets = [];
    if (Array.isArray(d.budgets)) {
        for (var i = 0; i < d.budgets.length; i++) {
            var b = d.budgets[i];
            if (!b || typeof b !== "object") continue;
            var limit = num(b.limit);
            if (limit <= 0) continue;
            var models = [];
            if (Array.isArray(b.models)) {
                for (var j = 0; j < b.models.length; j++) {
                    var m = b.models[j];
                    if (!m || typeof m !== "object") continue;
                    models.push({
                        providerID: String(m.providerID || m.providerId || ""),
                        modelID: String(m.modelID || m.modelId || m.id || ""),
                        name: String(m.name || m.modelID || m.id || ""),
                        spent: num(m.spent),
                    });
                }
            }
            var vendors = [];
            if (Array.isArray(b.vendors)) {
                for (var k = 0; k < b.vendors.length; k++) {
                    if (b.vendors[k] != null) vendors.push(String(b.vendors[k]));
                }
            }
            budgets.push({
                id: String(b.id || "budget-" + i),
                limit: limit,
                spent: num(b.spent),
                scope: typeof b.scope === "string" ? b.scope : "each",
                per: typeof b.per === "string" ? b.per : "set",
                coverage: typeof b.coverage === "string" ? b.coverage : "all",
                models: models,
                vendors: vendors,
                picked: b.picked === true,
                shared: b.shared === true,
                resetsAt: num(b.resetsAt),
            });
        }
    }
    return { workspace: workspace, go: go, budgets: budgets };
}

function parseStats(json) {
    var d = json && typeof json === "object" && json.data !== undefined ? json.data : json;
    if (!d || typeof d !== "object") return null;
    var tokens = normalizeTokens(d.tokens);
    var activity = [];
    if (Array.isArray(d.activity)) {
        for (var i = 0; i < d.activity.length; i++) {
            var a = d.activity[i];
            if (!a || typeof a.date !== "string") continue;
            activity.push({ date: a.date, steps: num(a.steps) });
        }
    }
    var models = [];
    if (Array.isArray(d.models)) {
        for (var j = 0; j < d.models.length; j++) {
            var m = d.models[j];
            if (!m || !m.model || typeof m.model !== "object") continue;
            models.push({
                model: {
                    id: String(m.model.id || ""),
                    providerID: String(m.model.providerID || m.model.providerId || ""),
                    variant: m.model.variant != null ? String(m.model.variant) : "",
                },
                steps: num(m.steps),
                tokens: normalizeTokens(m.tokens),
                cost: num(m.cost),
            });
        }
    }
    var range = null;
    if (d.range && typeof d.range === "object") {
        range = { from: num(d.range.from), to: num(d.range.to) };
    }
    return {
        range: range,
        sessions: num(d.sessions),
        subagents: num(d.subagents),
        prompts: num(d.prompts),
        steps: num(d.steps),
        tokens: tokens,
        cost: num(d.cost),
        activeDays: num(d.activeDays),
        streak: num(d.streak),
        activity: activity,
        models: models,
    };
}

function modelInfo(models, providerId, modelId) {
    if (!models || !providerId || !modelId) return null;
    try {
        var info = models.Get(providerId, modelId);
        return info || null;
    } catch (_err) {
        return null;
    }
}

function modelName(models, providerId, modelId, fallback) {
    var info = modelInfo(models, providerId, modelId);
    if (info && typeof info.modelName === "string" && info.modelName.length > 0) return info.modelName;
    if (typeof modelId === "string" && modelId.length > 0) return modelId;
    return fallback || "";
}

var STATUS = {
    working: { key: "working", dot: "accent", variant: "accent", tone: "accent" },
    needsInput: { key: "needsInput", dot: "status-warning", variant: "warning", tone: "warning" },
    error: { key: "error", dot: "status-danger", variant: "danger", tone: "danger" },
    idle: { key: "idle", dot: "text-weaker", variant: "neutral", tone: undefined },
    offline: { key: "offline", dot: "text-weaker", variant: "neutral", tone: undefined },
};

function statusOf(session) {
    if (!session) return STATUS.offline;
    var st = session.status;
    if (st === "waiting-permission" || st === "waiting-question") return STATUS.needsInput;
    if (st === "error") return STATUS.error;
    if (st === "busy" || session.busy === true) return STATUS.working;
    return STATUS.idle;
}

function downsample(values, max) {
    if (!Array.isArray(values)) return [];
    if (values.length <= max) return values.slice();
    var out = [];
    for (var i = 0; i < max; i++) {
        var idx = Math.round((i * (values.length - 1)) / (max - 1));
        out.push(values[idx]);
    }
    return out;
}

/**
 * Context window state derived from the detailed context endpoint, with the
 * host session's latest step as an estimate while the detail is loading.
 */
function deriveContext(context, hostTokens, modelLimit) {
    var w = context && context.window ? context.window : null;
    var limit = w && w.limit > 0 ? w.limit : num(modelLimit);
    var measuredRaw = w && w.measured > 0 ? w.measured : 0;
    var hasMeasured = !!context && !!w && measuredRaw > 0;
    var fallback = hostTokens ? tokensTotal(hostTokens) : 0;
    var measured = hasMeasured ? measuredRaw : fallback;
    var estimated = !hasMeasured && fallback > 0;
    var ratio = limit > 0 ? measured / limit : 0;
    var percent = limit > 0 ? Math.min(999, ratio * 100) : 0;
    var trigger = w && w.compactionTrigger > 0 ? w.compactionTrigger : 0;
    var triggerRatio = trigger > 0 && limit > 0 ? trigger / limit : 0.85;
    var tone = "accent";
    if (hasMeasured || (limit > 0 && measured > 0)) {
        if (ratio >= 0.95) tone = "danger";
        else if (trigger > 0 ? measured >= trigger : ratio >= triggerRatio) tone = "warning";
    }
    var progressColor = tone === "danger" ? "status-danger" : tone === "warning" ? "status-warning" : "accent";
    var badgeVariant = tone === "danger" ? "danger" : tone === "warning" ? "warning" : "accent";
    var steps = context && Array.isArray(context.steps) ? context.steps : [];
    var growth = [];
    for (var i = 0; i < steps.length; i++) {
        if (steps[i].prompt > 0) growth.push(steps[i].prompt);
    }
    return {
        hasMeasured: hasMeasured,
        hasContext: !!context,
        measured: measured,
        limit: limit,
        hasLimit: limit > 0,
        trigger: trigger,
        reserve: w ? w.reserve : 0,
        lastOutput: w ? w.lastOutput : 0,
        lastReasoning: w ? w.lastReasoning : 0,
        ratio: ratio,
        percent: percent,
        tone: tone,
        progressColor: progressColor,
        badgeVariant: badgeVariant,
        estimated: estimated,
        compacted: !!(context && (context.compacted || context.compactionCount > 0)),
        compactionCount: context ? context.compactionCount : 0,
        growth: downsample(growth, 36),
        stepCount: steps.length,
        model: w ? w.model : null,
        cache: context ? context.cache : null,
    };
}

var BUCKET_COLORS = {
    baseline: "text-muted",
    codemode: "accent",
    files: "avatar-cyan",
    shell: "avatar-orange",
    agents: "avatar-pink",
    agents_global: "avatar-pink",
    agents_local: "avatar-pink",
    media: "avatar-yellow",
    compaction: "avatar-red",
    notices: "status-warning",
    skills: "status-info",
    mcp: "avatar-green",
    cm_catalog: "avatar-blue",
    reasoning: "avatar-purple",
    chat: "status-success",
    other: "text-weaker",
};

function bucketColor(id) {
    return BUCKET_COLORS[id] || BUCKET_COLORS.other;
}

function summarizeBuckets(context) {
    if (!context || !Array.isArray(context.buckets) || context.buckets.length === 0) {
        return { total: 0, buckets: [] };
    }
    var sum = 0;
    for (var i = 0; i < context.buckets.length; i++) sum += context.buckets[i].tokens;
    var total = sum > 0 ? sum : num(context.estimatedTotal);
    var buckets = [];
    for (var j = 0; j < context.buckets.length; j++) {
        var b = context.buckets[j];
        if (b.tokens <= 0) continue;
        buckets.push({
            id: b.id,
            tokens: b.tokens,
            count: b.count,
            pct: total > 0 ? (b.tokens / total) * 100 : 0,
            color: bucketColor(b.id),
        });
    }
    buckets.sort(function (a, b) {
        return b.tokens - a.tokens;
    });
    return { total: total, buckets: buckets };
}

function summarizeItems(context, max) {
    if (!context || !Array.isArray(context.buckets)) return [];
    var out = [];
    for (var i = 0; i < context.buckets.length; i++) {
        var b = context.buckets[i];
        var items = b.items || [];
        for (var j = 0; j < items.length; j++) {
            var it = items[j];
            if (it.tokens <= 0) continue;
            out.push({
                id: b.id + ":" + it.id + ":" + out.length,
                label: it.label || it.id || b.id,
                tokens: it.tokens,
                color: bucketColor(b.id),
                bucketId: b.id,
            });
        }
    }
    out.sort(function (a, b) {
        return b.tokens - a.tokens;
    });
    return out.slice(0, max || 8);
}

/** Last `days` local calendar days ending today, with step counts. */
function buildActivity(stats, days, nowMs) {
    var map = {};
    if (stats && Array.isArray(stats.activity)) {
        for (var i = 0; i < stats.activity.length; i++) {
            map[stats.activity[i].date] = stats.activity[i].steps;
        }
    }
    var now = new Date(typeof nowMs === "number" ? nowMs : Date.now());
    var out = [];
    for (var back = days - 1; back >= 0; back--) {
        var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
        var key = format.dateKey(d);
        var steps = num(map[key]);
        out.push({
            date: key,
            day: d.getDate(),
            label: String(d.getDate()),
            steps: steps,
            ms: d.getTime(),
        });
    }
    return out;
}

function summarizeModels(stats, models, max) {
    var map = {};
    var order = [];
    if (stats && Array.isArray(stats.models)) {
        for (var i = 0; i < stats.models.length; i++) {
            var entry = stats.models[i];
            var providerID = entry.model.providerID;
            var modelID = entry.model.id;
            var key = providerID + ":" + modelID;
            var total = tokensTotal(entry.tokens);
            if (!map[key]) {
                map[key] = {
                    key: key,
                    providerID: providerID,
                    modelId: modelID,
                    name: modelName(models, providerID, modelID, modelID || "?"),
                    steps: 0,
                    tokens: 0,
                    cost: 0,
                };
                order.push(key);
            }
            map[key].steps += entry.steps;
            map[key].tokens += total;
            map[key].cost += entry.cost;
        }
    }
    var list = [];
    for (var j = 0; j < order.length; j++) list.push(map[order[j]]);
    list.sort(function (a, b) {
        return b.tokens - a.tokens || b.cost - a.cost;
    });
    var peak = 0;
    for (var k = 0; k < list.length; k++) peak = Math.max(peak, list[k].tokens);
    var out = [];
    var lim = Math.min(list.length, max || 4);
    for (var m = 0; m < lim; m++) {
        var item = list[m];
        out.push({
            key: item.key,
            providerID: item.providerID,
            modelId: item.modelId,
            name: item.name,
            steps: item.steps,
            tokens: item.tokens,
            cost: item.cost,
            pct: peak > 0 ? (item.tokens / peak) * 100 : 0,
        });
    }
    return out;
}

function buildSummaryLines(opts) {
    var session = opts.session;
    var detail = opts.detail;
    var detailTokens = detail ? detail.tokens : null;
    var liveTokens = opts.liveTokens ? normalizeTokens(opts.liveTokens) : null;
    var cumulative = opts.tokens ? normalizeTokens(opts.tokens) : detailTokens || liveTokens || null;
    if (cumulative && liveTokens && tokensTotal(liveTokens) > tokensTotal(cumulative)) cumulative = liveTokens;
    if (!opts.tokens && cumulative && detailTokens && tokensTotal(detailTokens) > tokensTotal(cumulative)) cumulative = detailTokens;
    var tokens = cumulative ? normalizeTokens(cumulative) : fromHostUsage(session && session.usage);
    var total = tokensTotal(tokens || {});
    var cost =
        opts.cost !== undefined
            ? num(opts.cost)
            : Math.max(num(session ? session.cost : 0), detail ? num(detail.cost) : 0);
    var derived = opts.derived;
    var lines = [];
    var title = session && session.title ? session.title : detail && detail.title ? detail.title : "Session";
    lines.push("Usage HUD — " + title);
    if (opts.modelName) lines.push("Model: " + opts.modelName);
    lines.push("Session cost: " + format.currency(opts.i18n, cost));
    lines.push(
        "Total tokens: " +
            format.number(opts.i18n, total, 0) +
            " (input " +
            format.number(opts.i18n, tokens ? tokens.input : 0, 0) +
            ", output " +
            format.number(opts.i18n, tokens ? tokens.output : 0, 0) +
            ", reasoning " +
            format.number(opts.i18n, tokens ? tokens.reasoning : 0, 0) +
            ", cache read " +
            format.number(opts.i18n, tokens ? tokens.cacheRead : 0, 0) +
            ", cache write " +
            format.number(opts.i18n, tokens ? tokens.cacheWrite : 0, 0) +
            ")"
    );
    var hostTokens = opts.latestStep ? normalizeTokens(opts.latestStep) : fromHostUsage(session && session.usage);
    if (hostTokens && tokensTotal(hostTokens) > 0) {
        lines.push(
            "Latest step: input " +
                format.number(opts.i18n, hostTokens.input, 0) +
                ", output " +
                format.number(opts.i18n, hostTokens.output, 0) +
                ", reasoning " +
                format.number(opts.i18n, hostTokens.reasoning, 0) +
                ", cache read " +
                format.number(opts.i18n, hostTokens.cacheRead, 0) +
                ", cache write " +
                format.number(opts.i18n, hostTokens.cacheWrite, 0)
        );
    }
    if (derived && derived.measured > 0) {
        var ctxLine = "Context: " + format.number(opts.i18n, derived.measured, 0);
        if (derived.limit > 0) {
            ctxLine += " / " + format.number(opts.i18n, derived.limit, 0) + " (" + format.percentValue(derived.percent) + ")";
        }
        if (derived.estimated) ctxLine += " [estimated]";
        lines.push(ctxLine);
    }
    if (opts.limits && opts.limits.go) {
        var go = opts.limits.go;
        var parts = [];
        var keys = ["rolling", "weekly", "monthly"];
        for (var i = 0; i < keys.length; i++) {
            var meter = go[keys[i]];
            if (!meter) continue;
            parts.push(keys[i] + " " + format.percentValue(meter.percent) + (meter.limited ? " (limited)" : ""));
        }
        if (parts.length > 0) lines.push("Plan limits: " + parts.join(", "));
    }
    if (session && session.id) lines.push("Session: " + session.id);
    return lines;
}

module.exports = {
    num: num,
    normalizeTokens: normalizeTokens,
    tokensTotal: tokensTotal,
    cacheTotal: cacheTotal,
    fromHostUsage: fromHostUsage,
    parseDetail: parseDetail,
    parseContext: parseContext,
    parseLimits: parseLimits,
    parseStats: parseStats,
    modelInfo: modelInfo,
    modelName: modelName,
    statusOf: statusOf,
    deriveContext: deriveContext,
    bucketColor: bucketColor,
    summarizeBuckets: summarizeBuckets,
    summarizeItems: summarizeItems,
    buildActivity: buildActivity,
    summarizeModels: summarizeModels,
    buildSummaryLines: buildSummaryLines,
    STATUS: STATUS,
};
