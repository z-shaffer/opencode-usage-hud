"use strict";

// Pure normalization for the OpenCode usage limits payload. Nothing in here
// touches services or UI nodes, so every rule can be reasoned about on its own.

var format = require("./format");

function num(value) {
    var n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseTimestamp(value) {
    if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 0;
    if (typeof value === "string" && value.length > 0) {
        var numeric = Number(value);
        if (Number.isFinite(numeric) && numeric > 0) return numeric;
        var parsed = Date.parse(value);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    return 0;
}

function parseMeter(raw) {
    if (!raw || typeof raw !== "object") return null;
    return {
        percent: format.clamp(num(raw.percent), 0, 100),
        limited: raw.limited === true || raw.status === "rate-limited",
        resetsAt: parseTimestamp(raw.resetsAt),
    };
}

/**
 * Parses the `data` payload of `GET /api/experimental/usage/limits`
 * (Desktop's `UsageLimits.Info`): the signed-in Console workspace and the
 * OpenCode Go 5-hour, weekly and monthly allowance windows. The compact
 * sidebar card only displays the Go windows; other fields are ignored.
 */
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
    return { workspace: workspace, go: go };
}

/**
 * Whether a successful (2xx) limits response is the server's explicit
 * "signed out" payload. The endpoint returns `null` or `{"data": null}` when
 * the location is not signed in to OpenCode Console.
 */
function isSignedOut(json) {
    if (json === null || json === undefined) return true;
    if (typeof json !== "object") return false;
    if (json.data === null) return true;
    if (json.workspace == null && json.data == null) return true;
    return false;
}

/**
 * Parses the direct OpenCode Go usage response
 * (`GET https://opencode.ai/zen/go/v1/usage`): `{ usage: { rolling, weekly,
 * monthly } }`, where `resetsAt` is an ISO timestamp and `status` can be
 * `"rate-limited"`. Returned in the same shape as parseLimits().
 */
function parseDirectGoUsage(json) {
    if (!json || typeof json !== "object") return null;
    var root = json.data && typeof json.data === "object" ? json.data : json;
    var usage = root.usage && typeof root.usage === "object" ? root.usage : root;
    var go = {
        rolling: parseMeter(usage.rolling),
        weekly: parseMeter(usage.weekly),
        monthly: parseMeter(usage.monthly),
    };
    if (!go.rolling && !go.weekly && !go.monthly) return null;
    return { workspace: null, go: go };
}

/**
 * Extracts the active OpenCode Go API key from the local server's credential
 * inventory (`GET /api/credential`). Returns an empty string when no active
 * key is stored.
 */
function activeGoKey(json) {
    if (!json || typeof json !== "object") return "";
    var list = Array.isArray(json.data)
        ? json.data
        : Array.isArray(json)
          ? json
          : json.credentials && Array.isArray(json.credentials)
            ? json.credentials
            : [];
    for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (!item || typeof item !== "object") continue;
        if (item.integrationID !== "opencode-go" || item.active !== true) continue;
        var value = item.value;
        if (!value || typeof value !== "object" || value.type !== "key") continue;
        if (typeof value.key === "string" && value.key.length > 0) return value.key;
    }
    return "";
}

/** Whether parsed limits carry at least one Go meter to display. */
function hasLimits(limits) {
    if (!limits || typeof limits !== "object") return false;
    var go = limits.go;
    return !!(go && (go.rolling || go.weekly || go.monthly));
}

module.exports = {
    num: num,
    parseTimestamp: parseTimestamp,
    parseMeter: parseMeter,
    parseLimits: parseLimits,
    parseDirectGoUsage: parseDirectGoUsage,
    activeGoKey: activeGoKey,
    isSignedOut: isSignedOut,
    hasLimits: hasLimits,
};
