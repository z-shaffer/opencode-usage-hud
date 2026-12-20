"use strict";

// Pure formatting helpers for the usage limits card. Countdown notation
// follows Desktop's own usage dialog so the card reads like the built-in UI.

function toNumber(value) {
    var n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function clamp(value, min, max) {
    var n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
}

function percentValue(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) n = 0;
    return Math.round(n) + "%";
}

function translate(i18n, key, args, fallback) {
    if (i18n && typeof i18n.T === "function") {
        try {
            var known = true;
            if (typeof i18n.Has === "function") {
                try {
                    known = i18n.Has(key);
                } catch (_hasErr) {
                    known = true;
                }
            }
            if (known) {
                var text = i18n.T(key, args);
                if (typeof text === "string" && text.length > 0) return text;
            }
        } catch (_err) {
            // fall through to the built-in wording
        }
    }
    return fallback;
}

/**
 * Compact countdown notation: 5 days 3 hours -> "5d 3h"; 23h 29m; 45m.
 */
function durationText(i18n, untilMs, nowMs) {
    var at = Number(untilMs);
    var now = typeof nowMs === "number" ? nowMs : Date.now();
    if (!Number.isFinite(at) || at <= 0) return "";
    var minutes = Math.max(1, Math.floor((at - now) / 60000));
    if (minutes >= 1440) {
        var days = Math.floor(minutes / 1440);
        var dayHours = Math.floor((minutes % 1440) / 60);
        return translate(
            i18n,
            "limits.duration.days",
            { days: days, hours: dayHours },
            days + "d " + dayHours + "h"
        );
    }
    if (minutes >= 60) {
        var hours = Math.floor(minutes / 60);
        var mins = minutes % 60;
        return translate(
            i18n,
            "limits.duration.hours",
            { hours: hours, minutes: mins },
            hours + "h " + mins + "m"
        );
    }
    return translate(i18n, "limits.duration.minutes", { minutes: minutes }, minutes + "m");
}

/**
 * "Resets in 23h 29m" label for a Unix-ms reset timestamp. Empty when the
 * payload carries no reset timestamp.
 */
function resetText(i18n, resetsAt, nowMs) {
    var at = Number(resetsAt);
    var now = typeof nowMs === "number" ? nowMs : Date.now();
    if (!Number.isFinite(at) || at <= 0) return "";
    if (at <= now) return translate(i18n, "limits.resetsSoon", {}, "Resets any moment");
    var duration = durationText(i18n, at, now);
    return translate(i18n, "limits.resetsIn", { duration: duration }, "Resets in " + duration);
}

module.exports = {
    toNumber: toNumber,
    clamp: clamp,
    percentValue: percentValue,
    durationText: durationText,
    resetText: resetText,
};
