"use strict";

// Presentation layer for the sidebar usage limits card. Every builder here is
// a pure function of the view context, the derived limits model and a tiny
// action object; nothing reads or mutates plugin state directly.

function createViews(deps) {
    var ui = deps.ui;
    var format = deps.format;
    var I18n = deps.i18n;

    function t(key, args) {
        return I18n.T(key, args);
    }

    function arr(items) {
        var out = [];
        for (var i = 0; i < items.length; i++) {
            if (items[i] !== null && items[i] !== undefined && items[i] !== false) out.push(items[i]);
        }
        return out;
    }

    // ---------------------------------------------------------------------
    // Shared atoms
    // ---------------------------------------------------------------------

    function pulseDot(color, pulsing, reducedMotion, help) {
        return ui.box(
            {
                key: "pulse",
                w: 10,
                h: 10,
                radius: 5,
                fill: color,
                opacity: 0.24,
                center: true,
                help: help,
            },
            [
                ui.box({
                    key: "pulse-core",
                    w: 6,
                    h: 6,
                    radius: 3,
                    fill: color,
                    loop: pulsing && !reducedMotion ? "blink:1.6:0.32" : undefined,
                }),
            ]
        );
    }

    function iconChip(icon, opts) {
        var o = opts || {};
        var size = o.size || 24;
        var props = {
            key: o.key,
            w: size,
            h: size,
            radius: o.radius || 7,
            center: true,
            border: "border-weak",
            gradient: o.gradient,
            angle: 135,
        };
        return ui.box(props, [
            ui.icon(icon, { size: o.iconSize || Math.round(size * 0.54), color: o.color || "icon-base" }),
        ]);
    }

    function actionButton(view, opts) {
        var size = opts.size || 22;
        return ui.box(
            {
                key: opts.key,
                role: "button",
                label: opts.label,
                help: opts.help || opts.label,
                helpSide: "top",
                w: size,
                h: size,
                radius: opts.radius || 7,
                center: true,
                fill: "surface-1",
                border: "border-weak",
                hover: "surface-hover",
                press: "surface-press",
                hoverGroup: true,
                hoverTransition: "default",
                pressScale: 0.95,
                onPress: opts.onPress,
            },
            [
                ui.icon(opts.icon, {
                    size: opts.iconSize || 12,
                    color: opts.color || "icon-base",
                    hoverGroupColor: "text-strong",
                }),
            ]
        );
    }

    function toneOf(percent, limited) {
        if (limited) {
            return { bar: "danger", dot: "status-danger", text: "status-danger" };
        }
        if (percent >= 85) {
            return { bar: "warning", dot: "status-warning", text: "status-warning" };
        }
        return { bar: "accent", dot: "accent", text: "text-strong" };
    }

    // ---------------------------------------------------------------------
    // Meter row: label + percent, themed bar, then the reset countdown on its
    // own full-width line so a narrow sidebar never clips it. A limited meter
    // gets a tinted full-width callout with its countdown, wrapping instead of
    // truncating when the panel is tighter than the text.
    // ---------------------------------------------------------------------

    function limitedCallout(reset) {
        var lines = [
            ui.text(t("limits.limited"), {
                key: "meter-limited-label",
                w: "full",
                size: 9.5,
                weight: "semibold",
                color: "status-danger-strong",
                wrap: true,
            }),
        ];
        if (reset) {
            lines.push(
                ui.text(reset, {
                    key: "meter-limited-reset",
                    w: "full",
                    size: 10.5,
                    weight: "medium",
                    color: "status-danger-strong",
                    wrap: true,
                })
            );
        }
        return ui.col(
            {
                key: "meter-limit",
                w: "full",
                px: 6,
                py: 4,
                gap: 1,
                radius: 7,
                fill: "status-danger-bg",
            },
            lines
        );
    }

    function meterRow(key, label, meter, nowMs, reducedMotion) {
        var pct = format.clamp(meter.percent, 0, 100);
        var pctText = format.percentValue(meter.percent);
        var tone = toneOf(pct, meter.limited);
        var reset = format.resetText(I18n, meter.resetsAt, nowMs);
        var footer = null;
        if (meter.limited) {
            footer = limitedCallout(reset);
        } else if (reset) {
            footer = ui.text(reset, {
                key: "meter-reset",
                w: "full",
                size: 9.5,
                color: "text-weak",
                pl: 10,
                wrap: true,
            });
        }
        return ui.col({ key: "meter-" + key, w: "full", gap: 3 }, arr([
            ui.row({ key: "meter-top", w: "full", gap: 5, align: "center" }, arr([
                ui.box({
                    key: "meter-dot",
                    w: 5,
                    h: 5,
                    radius: 3,
                    fill: tone.dot,
                    loop: meter.limited && !reducedMotion ? "blink:1.2:0.35" : undefined,
                }),
                ui.text(label, {
                    size: 10.5,
                    weight: "medium",
                    color: "text-base",
                    grow: 1,
                    minW: 0,
                    noWrap: true,
                    truncate: true,
                }),
                ui.metric({
                    key: "meter-pct",
                    value: meter.percent,
                    text: pctText,
                    size: 10.5,
                    weight: "semibold",
                    color: tone.text,
                    animate: true,
                }),
            ])),
            ui.progressBar({
                key: "meter-bar",
                w: "full",
                value: pct,
                max: 100,
                tone: tone.bar,
                height: 4,
                label: t("limits.meterLabel", { label: label, percent: pctText }),
            }),
            footer,
        ]));
    }

    // ---------------------------------------------------------------------
    // Card
    // ---------------------------------------------------------------------

    function header(view, m, limits, actions) {
        var workspace = limits && limits.workspace ? limits.workspace : null;
        var stale = m.offline || m.stale;
        var dotHelp = stale ? t("limits.staleHint") : t("limits.liveHint");
        var right = [
            pulseDot(
                stale ? "status-warning" : "accent",
                !stale && !m.reducedMotion,
                m.reducedMotion,
                dotHelp
            ),
        ];
        if (workspace && workspace.usageURL) {
            right.push(
                actionButton(view, {
                    key: "limits-open",
                    icon: "arrow-up-right",
                    label: t("limits.openUsage"),
                    help: workspace.name
                        ? t("limits.openUsageWorkspace", { name: workspace.name })
                        : t("limits.openUsage"),
                    size: 20,
                    iconSize: 11,
                    onPress: view.Handler(function () {
                        actions.openUsageUrl(workspace.usageURL);
                    }),
                })
            );
        }
        return ui.row(
            { key: "limits-header", w: "full", gap: 6, align: "center" },
            arr([
                iconChip("limits", {
                    size: 20,
                    radius: 6,
                    iconSize: 11,
                    gradient: ["accent-subtle", "surface-2"],
                    color: "icon-strong",
                }),
                ui.text(t("limits.title"), {
                    size: 11.5,
                    weight: "semibold",
                    color: "text-strong",
                    grow: 1,
                    minW: 0,
                    noWrap: true,
                    truncate: true,
                }),
            ].concat(right))
        );
    }

    function renderSidebarLimits(view, m, actions) {
        var limits = m && m.limits ? m.limits : null;
        if (!limits) return null;
        var go = limits.go || null;
        if (!go || (!go.rolling && !go.weekly && !go.monthly)) return null;

        var meters = [
            ["rolling", t("limits.rolling"), go.rolling],
            ["weekly", t("limits.weekly"), go.weekly],
            ["monthly", t("limits.monthly"), go.monthly],
        ];
        var meterNodes = [];
        for (var i = 0; i < meters.length; i++) {
            if (meters[i][2]) {
                meterNodes.push(meterRow(meters[i][0], meters[i][1], meters[i][2], m.now, m.reducedMotion));
            }
        }

        return ui.frame(
            {
                key: "sidebar-limits-card",
                direction: "col",
                w: "full",
                pad: 9,
                gap: 6,
                radius: 10,
                gradient: ["accent-subtle", "surface-1"],
                angle: 135,
                border: "border-weak",
                clip: true,
                shadow: "raised",
            },
            arr([
                ui.box({
                    key: "limits-glow",
                    pin: { top: -36, right: -30 },
                    w: 96,
                    h: 96,
                    radius: 48,
                    fill: "accent",
                    opacity: m.dark ? 0.12 : 0.07,
                }),
                header(view, m, limits, actions),
                ui.col({ key: "limits-body", w: "full", gap: 5 }, meterNodes),
            ])
        );
    }

    return {
        renderSidebarLimits: renderSidebarLimits,
    };
}

module.exports = { createViews: createViews };
