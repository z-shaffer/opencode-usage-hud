"use strict";

// Pure formatting helpers for the Usage HUD. Number/text formatting that follows
// the interface language goes through I18n where useful; these helpers keep the
// compact token notation and relative reset times consistent across every surface.

function toNumber(value) {
    var n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function clamp(value, min, max) {
    var n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
}

function int(n) {
    return String(Math.round(toNumber(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function trimFixed(text) {
    if (text.indexOf(".") < 0) return text;
    return text.replace(/0+$/, "").replace(/\.$/, "");
}

/**
 * Compact token notation with uppercase units: 999 -> "999", 12345 -> "12.3K",
 * 1234567 -> "1.23M", 6900000000 -> "6.9B".
 */
function compact(value) {
    var n = toNumber(value);
    if (n < 1000) return String(Math.round(n));
    var units = [
        [1e12, "T"],
        [1e9, "B"],
        [1e6, "M"],
        [1e3, "K"],
    ];
    for (var i = 0; i < units.length; i++) {
        var unit = units[i][0];
        if (n >= unit) {
            var scaled = n / unit;
            var digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
            return trimFixed(scaled.toFixed(digits)) + units[i][1];
        }
    }
    return String(Math.round(n));
}

function number(i18n, value, maxFraction) {
    var n = toNumber(value);
    if (i18n && typeof i18n.Number === "function") {
        try {
            return i18n.Number(n, { maxFraction: typeof maxFraction === "number" ? maxFraction : 0 });
        } catch (_err) {
            // fall through to the plain formatter
        }
    }
    return int(n);
}

function currency(i18n, value) {
    var n = toNumber(value);
    var maxFraction = n > 0 && n < 0.01 ? 4 : n > 0 && n < 1 ? 3 : 2;
    if (i18n && typeof i18n.Number === "function") {
        try {
            return i18n.Number(n, { style: "currency", currency: "USD", maxFraction: maxFraction });
        } catch (_err) {
            // fall through to the plain formatter
        }
    }
    return "$" + n.toFixed(maxFraction);
}

function percent(ratio) {
    var n = Number(ratio);
    if (!Number.isFinite(n)) n = 0;
    return Math.round(n * 100) + "%";
}

function percentValue(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) n = 0;
    return Math.round(n) + "%";
}

function widthPercent(pct, minVisible) {
    var n = clamp(pct, 0, 100);
    if (n > 0 && typeof minVisible === "number") n = Math.max(minVisible, n);
    return n.toFixed(1) + "%";
}

/**
 * "Resets in 2 hours" style label for a Unix-ms reset timestamp.
 */
function resetText(i18n, resetsAt, nowMs) {
    var at = Number(resetsAt);
    var now = typeof nowMs === "number" ? nowMs : Date.now();
    var t = function (key, args) {
        return i18n ? i18n.T(key, args) : key;
    };
    if (!Number.isFinite(at) || at <= 0) return t("limits.resetsSoon");
    var delta = at - now;
    if (delta <= 60000) return t("limits.resetsSoon");
    var unit = "minute";
    var value = 1;
    if (delta >= 2 * 86400000) {
        unit = "day";
        value = Math.max(1, Math.round(delta / 86400000));
    } else if (delta >= 2 * 3600000) {
        unit = "hour";
        value = Math.max(1, Math.round(delta / 3600000));
    } else {
        unit = "minute";
        value = Math.max(1, Math.round(delta / 60000));
    }
    var relative = i18n && typeof i18n.RelativeTime === "function" ? i18n.RelativeTime(value, unit) : "in " + value + " " + unit + (value === 1 ? "" : "s");
    return t("limits.resets", { when: relative });
}

function dateKey(date) {
    var d = date instanceof Date ? date : new Date(date);
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
}

/** Local midnight timestamp for a YYYY-MM-DD date key. */
function dayMs(dateKeyText) {
    if (typeof dateKeyText !== "string") return 0;
    var parts = dateKeyText.split("-");
    if (parts.length !== 3) return 0;
    var y = Number(parts[0]);
    var m = Number(parts[1]);
    var d = Number(parts[2]);
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return 0;
    return new Date(y, m - 1, d).getTime();
}

function shortDate(i18n, ms) {
    if (i18n && typeof i18n.Date === "function") {
        try {
            return i18n.Date(ms, "monthDay");
        } catch (_err) {
            // fall through
        }
    }
    var d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return "";
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function dateTime(i18n, ms) {
    if (i18n && typeof i18n.Date === "function") {
        try {
            return i18n.Date(ms, "dateTime");
        } catch (_err) {
            // fall through
        }
    }
    var d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return "";
    return d.toLocaleString("en-US");
}

function initials(text) {
    var words = String(text || "")
        .replace(/[^A-Za-z0-9]+/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (words.length === 0) return "?";
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
}

module.exports = {
    toNumber: toNumber,
    clamp: clamp,
    int: int,
    compact: compact,
    number: number,
    currency: currency,
    percent: percent,
    percentValue: percentValue,
    widthPercent: widthPercent,
    resetText: resetText,
    dateKey: dateKey,
    dayMs: dayMs,
    shortDate: shortDate,
    dateTime: dateTime,
    initials: initials,
};
