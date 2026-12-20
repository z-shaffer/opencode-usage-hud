"use strict";

// Pure normalization for the OpenCode usage limits payload. Nothing in here
// touches services or UI nodes, so every rule can be reasoned about on its own.

var format = require("./format");

function num(value) {
    var n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseMeter(raw) {
    if (!raw || typeof raw !== "object") return null;
    return {
        percent: format.clamp(num(raw.percent), 0, 100),
        limited: raw.limited === true,
        resetsAt: num(raw.resetsAt),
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

/** Whether parsed limits carry at least one Go meter to display. */
function hasLimits(limits) {
    if (!limits || typeof limits !== "object") return false;
    var go = limits.go;
    return !!(go && (go.rolling || go.weekly || go.monthly));
}

module.exports = {
    num: num,
    parseMeter: parseMeter,
    parseLimits: parseLimits,
    isSignedOut: isSignedOut,
    hasLimits: hasLimits,
};
