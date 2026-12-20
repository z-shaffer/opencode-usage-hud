"use strict";

// Presentation layer for the Usage HUD. Every builder here is a pure function
// of the view context, the derived session model and a tiny action object;
// nothing reads or mutates plugin state directly.

var MODEL_COLORS = ["avatar-cyan", "avatar-purple", "avatar-green", "avatar-orange"];
var TONES = {
    accent: { color: "accent", text: "text-strong", variant: "accent" },
    warning: { color: "status-warning", text: "status-warning", variant: "warning" },
    danger: { color: "status-danger", text: "status-danger", variant: "danger" },
    neutral: { color: "text-weaker", text: "text-weak", variant: "neutral" },
};

function createViews(deps) {
    var ui = deps.ui;
    var format = deps.format;
    var data = deps.data;
    var I18n = deps.i18n;

    function t(key, args) {
        return I18n.T(key, args);
    }

    function has(key) {
        try {
            return I18n.Has(key);
        } catch (_err) {
            return false;
        }
    }

    function textOr(key, fallback) {
        return has(key) ? t(key) : fallback;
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

    function pulseDot(color, pulsing, reducedMotion) {
        var children = [
            ui.box({
                key: "pulse-core",
                w: 6,
                h: 6,
                radius: 3,
                fill: color,
                loop: pulsing && !reducedMotion ? "blink:1.6:0.32" : undefined,
            }),
        ];
        return ui.box({ key: "pulse", w: 10, h: 10, radius: 5, fill: color, opacity: 0.24, center: true }, children);
    }

    function iconChip(icon, opts) {
        var o = opts || {};
        var size = o.size || 28;
        var radius = o.radius || 8;
        var props = {
            key: o.key,
            w: size,
            h: size,
            radius: radius,
            center: true,
            border: "border-weak",
            fill: o.fill || "surface-2",
        };
        if (o.gradient) {
            props.gradient = o.gradient;
            props.angle = 135;
            props.fill = undefined;
        }
        return ui.box(props, [ui.icon(icon, { size: o.iconSize || Math.round(size * 0.54), color: o.color || "icon-base" })]);
    }

    function actionButton(view, opts) {
        var size = opts.size || 30;
        var props = {
            key: opts.key,
            role: "button",
            label: opts.label,
            help: opts.help || opts.label,
            helpSide: "bottom",
            w: size,
            h: size,
            radius: 8,
            center: true,
            fill: opts.fill || "surface-1",
            border: "border-weak",
            hover: "surface-hover",
            press: "surface-press",
            hoverGroup: true,
            hoverTransition: "default",
            pressScale: 0.95,
            disabled: opts.disabled === true,
            onPress: opts.onPress,
        };
        return ui.box(props, [
            ui.icon(opts.icon, {
                size: opts.iconSize || 15,
                color: opts.color || "icon-base",
                spin: opts.spin === true,
                essential: opts.spin === true,
                hoverGroupColor: "text-strong",
            }),
        ]);
    }

    function cardHeader(icon, title, rightNodes, opts) {
        var o = opts || {};
        var right = arr(rightNodes || []);
        var children = [
            iconChip(icon, { size: 26, radius: 7, iconSize: 14, fill: "surface-2" }),
            ui.text(title, {
                size: 12.5,
                weight: "semibold",
                color: "text-strong",
                grow: 1,
                noWrap: true,
                truncate: true,
            }),
        ];
        for (var i = 0; i < right.length; i++) children.push(right[i]);
        return ui.row({ key: o.key || "card-header", w: "full", gap: 8, align: "center" }, children);
    }

    function cardFrame(key, children, opts) {
        var o = opts || {};
        return ui.frame(
            {
                key: key,
                direction: "col",
                w: "full",
                pad: o.pad !== undefined ? o.pad : 14,
                gap: o.gap !== undefined ? o.gap : 11,
                radius: o.radius || 12,
                fill: o.fill || "surface-1",
                border: "border-weak",
                clip: o.clip === true,
                shadow: o.shadow,
            },
            arr(children)
        );
    }

    function loadingBlock(label, rows, reducedMotion) {
        var bars = [];
        for (var i = 0; i < rows; i++) {
            var width = i === 0 ? "72%" : i === 1 ? "90%" : "54%";
            bars.push(
                ui.box({
                    key: "skeleton-" + i,
                    w: width,
                    h: 8,
                    radius: 4,
                    fill: "surface-2",
                    loop: !reducedMotion ? "blink:1.9:0.45" : undefined,
                })
            );
        }
        return ui.col({ key: "loading-block", w: "full", gap: 8 }, [
            ui.shimmer(label, { size: 12, color: "text-weak" }),
            ui.col({ w: "full", gap: 6 }, bars),
        ]);
    }

    function emptyBlock(icon, message, opts) {
        var o = opts || {};
        return ui.col({ key: o.key || "empty-block", w: "full", align: "center", justify: "center", gap: 8, py: o.py !== undefined ? o.py : 14, px: 12 }, [
            iconChip(icon, { size: 36, radius: 11, iconSize: 18, fill: "surface-2", color: "icon-weak" }),
            ui.text(message, { size: 12, color: "text-weak", textAlign: "center", wrap: true, maxW: 260 }),
        ]);
    }

    function badge(text, variant, icon, mono) {
        return ui.badge({
            text: text,
            variant: variant || "neutral",
            icon: icon,
            mono: mono === true,
        });
    }

    function bucketLabel(id) {
        var key = "bucket." + id;
        if (has(key)) return t(key);
        return String(id || "other").replace(/_/g, " ");
    }

    // ---------------------------------------------------------------------
    // Header + status
    // ---------------------------------------------------------------------

    function statusChip(m) {
        var st = m.status;
        var label = t("status." + st.key);
        var pulsing = st.key === "working" || (st.key === "needsInput" && m.busy);
        var fill =
            st.key === "working"
                ? "accent-subtle"
                : st.key === "needsInput"
                  ? "status-warning-bg"
                  : st.key === "error"
                    ? "status-danger-bg"
                    : "surface-1";
        var dotColor = st.key === "working" ? "accent" : st.key === "needsInput" ? "status-warning" : st.key === "error" ? "status-danger" : "text-weaker";
        var children = [pulseDot(dotColor, pulsing, m.reducedMotion)];
        if (!m.narrow) {
            children.push(
                ui.text(label, {
                    size: 11,
                    weight: "medium",
                    color: st.key === "error" ? "status-danger" : "text-base",
                    noWrap: true,
                })
            );
        }
        return ui.row(
            {
                key: "status-chip",
                gap: 6,
                align: "center",
                px: m.narrow ? 6 : 8,
                py: 4,
                radius: 999,
                fill: fill,
                border: "border-weak",
                help: label,
            },
            children
        );
    }

    function headerBar(view, m, actions) {
        var syncing = m.syncing;
        return ui.col({ key: "hud-header", w: "full", gap: 0 }, [
            ui.row({ w: "full", px: 14, pt: 13, pb: 11, gap: 10, align: "center" }, [
                iconChip("hud", {
                    size: 36,
                    radius: 10,
                    iconSize: 19,
                    gradient: ["accent-subtle", "surface-2"],
                    color: "icon-strong",
                }),
                ui.col({ grow: 1, minW: 0, gap: 1 }, [
                    ui.text(t("title"), { size: 15, weight: "bold", color: "text-strong", noWrap: true }),
                    ui.text(m.modelLabel || t("model.unknown"), {
                        size: 11.5,
                        color: "text-weak",
                        truncate: true,
                        noWrap: true,
                    }),
                ]),
                statusChip(m),
                actionButton(view, {
                    key: "hud-refresh",
                    icon: "refresh",
                    label: t("refresh"),
                    help: syncing ? t("refreshing") : t("refresh"),
                    spin: syncing,
                    onPress: view.Handler(function () {
                        actions.refresh();
                    }),
                }),
                actionButton(view, {
                    key: "hud-copy",
                    icon: m.copied ? "circle-check" : "copy",
                    label: m.copied ? t("copied") : t("copySummary"),
                    help: m.copied ? t("copied") : t("copySummary"),
                    color: m.copied ? "status-success" : "icon-base",
                    onPress: view.Handler(function () {
                        actions.copy();
                    }),
                }),
            ]),
            ui.divider({ key: "hud-header-divider", w: "full", color: "border-weak" }),
        ]);
    }

    function offlineBanner(m) {
        if (!m.offline) return null;
        return ui.row(
            {
                key: "offline-banner",
                w: "full",
                gap: 9,
                align: "center",
                pad: 10,
                radius: 10,
                fill: "status-warning-bg",
                border: "border-weak",
            },
            [
                iconChip("warning", { size: 26, radius: 8, iconSize: 14, fill: "surface-1", color: "status-warning" }),
                ui.text(t("offlineNote"), { size: 11.5, color: "text-base", wrap: true, grow: 1, lineHeight: 16 }),
            ]
        );
    }

    // ---------------------------------------------------------------------
    // Hero card: session cost + cumulative tokens
    // ---------------------------------------------------------------------

    function tokenPill(label, value, color) {
        return ui.row(
            {
                gap: 5,
                align: "center",
                px: 7,
                py: 4,
                radius: 7,
                fill: "surface-2",
                border: "border-weak",
            },
            [
                ui.box({ w: 6, h: 6, radius: 3, fill: color }),
                ui.text(label, { size: 10.5, color: "text-weak", noWrap: true }),
                ui.text(value, { size: 11.5, weight: "semibold", color: "text-base", mono: true, tabular: true, noWrap: true }),
            ]
        );
    }

    function heroCard(m) {
        var tokens = m.tokens || data.normalizeTokens(null);
        var cache = data.cacheTotal(tokens);
        var costText = format.currency(I18n, m.cost);
        var paidBadge;
        if (m.cost > 0) {
            paidBadge = badge("USD", "subtle", undefined, true);
        } else if (m.modelPaid === false) {
            paidBadge = badge(t("hero.costFree"), "success", "circle-check");
        } else {
            paidBadge = badge(t("hero.costNone"), "subtle");
        }
        var notes = [];
        if (m.cost > 0) {
            notes.push(
                ui.text(t("hero.costIncludes"), {
                    key: "hero-cost-note",
                    size: 10.5,
                    color: "text-weaker",
                    noWrap: true,
                })
            );
        }
        var tokenRow = [
            ui.metric({
                key: "hero-tokens",
                value: m.tokensTotal,
                text: format.compact(m.tokensTotal),
                size: m.compact ? 21 : 24,
                weight: "semibold",
                color: "text-strong",
                animate: true,
            }),
        ];
        if (m.tokensEstimated) {
            tokenRow.push(badge(t("context.estimated"), "subtle", "info"));
            tokenRow.push(
                ui.text(t("hero.tokensEstimated"), {
                    size: 10.5,
                    color: "text-weaker",
                    grow: 1,
                    truncate: true,
                })
            );
        } else {
            tokenRow.push(
                ui.text(t("hero.tokenCount", { tokens: format.int(m.tokensTotal) }), {
                    size: 10.5,
                    color: "text-weaker",
                    grow: 1,
                    truncate: true,
                    noWrap: true,
                })
            );
        }
        return ui.frame(
            {
                key: "hero-card",
                direction: "col",
                w: "full",
                pad: m.compact ? 12 : 14,
                gap: m.compact ? 9 : 11,
                radius: 14,
                gradient: ["accent-subtle", "surface-1", "surface-2"],
                angle: 135,
                border: "border-weak",
                clip: true,
                shadow: "raised",
            },
            arr([
                ui.box({
                    key: "hero-glow",
                    pin: { top: -44, right: -34 },
                    w: 132,
                    h: 132,
                    radius: 66,
                    fill: "accent",
                    opacity: m.dark ? 0.16 : 0.09,
                }),
                ui.row({ key: "hero-top", w: "full", gap: 8, align: "center" }, [
                    iconChip("coin", { size: 28, radius: 8, iconSize: 15, fill: "surface-2", color: "icon-strong" }),
                    ui.text(t("hero.sessionCost").toUpperCase(), {
                        size: 10.5,
                        weight: "semibold",
                        tracking: 1.1,
                        color: "text-muted",
                        grow: 1,
                        noWrap: true,
                        truncate: true,
                    }),
                    paidBadge,
                ]),
                ui.row({ key: "hero-cost", w: "full", gap: 8, align: "center" }, [
                    ui.metric({
                        key: "hero-cost-metric",
                        value: m.cost,
                        text: costText,
                        size: m.compact ? 30 : 36,
                        weight: "bold",
                        color: "text-strong",
                        animate: true,
                    }),
                ]),
                notes.length > 0 ? notes[0] : null,
                ui.divider({ key: "hero-divider", w: "full", color: "border-weak" }),
                ui.col({ key: "hero-tokens-block", w: "full", gap: 5 }, [
                    ui.row({ w: "full", gap: 7, align: "center" }, [
                        ui.icon("tokens", { size: 14, color: "icon-weak" }),
                        ui.text(t("hero.totalTokens"), {
                            size: 11.5,
                            weight: "medium",
                            color: "text-weak",
                            grow: 1,
                            noWrap: true,
                        }),
                    ]),
                    ui.row({ w: "full", gap: 8, align: "center" }, tokenRow),
                    ui.row({ key: "hero-pills", w: "full", gap: 6, wrap: true }, [
                        tokenPill(t("lastStep.input"), format.compact(tokens.input), "avatar-cyan"),
                        tokenPill(t("lastStep.output"), format.compact(tokens.output), "avatar-green"),
                        tokenPill(t("hero.cache"), format.compact(cache), "avatar-purple"),
                    ]),
                ]),
            ])
        );
    }

    // ---------------------------------------------------------------------
    // Context window card
    // ---------------------------------------------------------------------

    function contextCard(m) {
        var d = m.derived;
        var loading = m.syncing && !d.hasContext;
        var badges = [];
        if (d.compacted) {
            badges.push(badge(t("context.compacted", { count: Math.max(1, d.compactionCount) }), "subtle", "layers"));
        }
        if (d.estimated && d.measured > 0) {
            badges.push(badge(t("context.estimated"), "warning", "info"));
        }
        var body;
        if (!d.hasContext && d.measured <= 0) {
            body = loading
                ? loadingBlock(t("context.loading"), 2, m.reducedMotion)
                : emptyBlock("context", t("context.unavailable"), { py: 8, key: "ctx-empty" });
        } else if (!d.hasLimit) {
            body = ui.row({ w: "full", gap: 12, align: "center" }, [
                iconChip("context", { size: 48, radius: 13, iconSize: 24, fill: "surface-2", color: "icon-strong" }),
                ui.col({ grow: 1, minW: 0, gap: 2 }, [
                    ui.metric({
                        key: "ctx-tokens-only",
                        value: d.measured,
                        text: format.compact(d.measured),
                        size: 22,
                        weight: "semibold",
                        color: "text-strong",
                        animate: true,
                    }),
                    ui.text(t("context.usedOnly", { used: format.number(I18n, d.measured, 0) }), {
                        size: 11.5,
                        color: "text-weak",
                        wrap: true,
                    }),
                ]),
            ]);
        } else {
            var pctClamped = format.clamp(d.percent, 0, 100);
            var ringSize = m.compact ? 80 : 94;
            var usedOf = t("context.usedOf", {
                used: format.number(I18n, d.measured, 0),
                limit: format.number(I18n, d.limit, 0),
            });
            var right = [
                ui.text(usedOf, { size: 12.5, weight: "semibold", color: "text-strong", wrap: true, lineHeight: 17 }),
            ];
            if (d.trigger > 0) {
                var triggerPct = Math.round((d.trigger / d.limit) * 100);
                right.push(
                    ui.text(
                        t("context.autoCompact", {
                            value: format.compact(d.trigger) + " (" + triggerPct + "%)",
                        }),
                        { size: 11, color: "text-weak", wrap: true }
                    )
                );
            }
            right.push(
                ui.progressBar({
                    key: "ctx-bar",
                    w: "full",
                    value: pctClamped,
                    max: 100,
                    tone: d.tone,
                    height: m.compact ? 6 : 7,
                    label: usedOf,
                })
            );
            if (d.stepCount > 0) {
                right.push(
                    ui.text(
                        t("context.measuredNote", {
                            count: d.stepCount,
                            tokens: format.compact(d.measured),
                        }),
                        { size: 10.5, color: "text-weaker", noWrap: true, truncate: true }
                    )
                );
            }
            body = ui.row({ w: "full", gap: m.compact ? 12 : 14, align: "center" }, [
                ui.box({ key: "ctx-ring", w: ringSize, h: ringSize, shrink: false }, [
                    ui.progressCircle({
                        percentage: pctClamped,
                        appearance: "indicator",
                        size: ringSize,
                        w: ringSize,
                        h: ringSize,
                        strokeWidth: m.compact ? 5 : 6,
                        track: "surface-3",
                        progress: d.progressColor,
                    }),
                    ui.col({ w: ringSize, h: ringSize, center: true, align: "center", justify: "center", gap: 0 }, [
                        ui.metric({
                            key: "ctx-pct",
                            value: d.percent,
                            text: format.percentValue(d.percent),
                            size: m.compact ? 16 : 19,
                            weight: "bold",
                            color: d.tone === "danger" ? "status-danger" : "text-strong",
                            animate: true,
                        }),
                        ui.text(t("context.usedShort"), {
                            size: 8.5,
                            weight: "medium",
                            tracking: 0.6,
                            color: "text-weaker",
                            noWrap: true,
                        }),
                    ]),
                ]),
                ui.col({ key: "ctx-info", grow: 1, minW: 0, gap: 6 }, right),
            ]);
        }
        return cardFrame("context-card", [cardHeader("context", t("context.title"), badges, { key: "ctx-header" }), body], {
            pad: m.compact ? 12 : 14,
            gap: m.compact ? 9 : 11,
        });
    }

    // ---------------------------------------------------------------------
    // Latest step tiles
    // ---------------------------------------------------------------------

    function stepTile(tile) {
        var content = [
            ui.row({ w: "full", gap: 5, align: "center" }, [
                ui.box({ w: 6, h: 6, radius: 3, fill: tile.color }),
                ui.text(tile.label, {
                    size: 10.5,
                    color: "text-weak",
                    grow: 1,
                    truncate: true,
                    noWrap: true,
                }),
            ]),
            ui.metric({
                key: "tile-" + tile.id,
                value: tile.value,
                text: format.compact(tile.value),
                size: 17,
                weight: "semibold",
                color: "text-strong",
                animate: true,
            }),
        ];
        return ui.col(
            {
                key: "step-tile-" + tile.id,
                grow: 1,
                minW: 88,
                gap: 5,
                pad: 10,
                radius: 9,
                fill: "surface-2",
                border: "border-weak",
                help: tile.label + ": " + format.number(I18n, tile.value, 0),
            },
            content
        );
    }

    function lastStepCard(view, m) {
        var tokens = m.latestStep;
        if (!tokens || data.tokensTotal(tokens) <= 0) {
            return cardFrame("last-step-card", [
                cardHeader("brain", t("lastStep.title"), [], { key: "last-step-header" }),
                emptyBlock("brain", t("lastStep.empty"), { py: 10, key: "last-step-empty" }),
            ]);
        }
        var cacheBase = tokens.input + tokens.cacheRead + tokens.cacheWrite;
        var hitRate = cacheBase > 0 ? (tokens.cacheRead / cacheBase) * 100 : 0;
        var badges = [];
        if (cacheBase > 0) {
            badges.push(badge(t("lastStep.cacheHit") + " " + format.percentValue(hitRate), hitRate >= 50 ? "success" : "subtle", "cache"));
        }
        if (m.busy) {
            badges.push(badge(t("footer.live"), "accent"));
        }
        var tiles = [
            { id: "in", label: t("lastStep.input"), value: tokens.input, color: "avatar-cyan" },
            { id: "out", label: t("lastStep.output"), value: tokens.output, color: "avatar-green" },
            { id: "reason", label: t("lastStep.reasoning"), value: tokens.reasoning, color: "avatar-purple" },
            { id: "cache-r", label: t("lastStep.cacheRead"), value: tokens.cacheRead, color: "avatar-yellow" },
            { id: "cache-w", label: t("lastStep.cacheWrite"), value: tokens.cacheWrite, color: "avatar-orange" },
        ];
        return cardFrame("last-step-card", [
            cardHeader("brain", t("lastStep.title"), badges, { key: "last-step-header" }),
            ui.row({ key: "step-tiles", w: "full", gap: 8, wrap: true }, tiles.map(stepTile)),
        ]);
    }

    // ---------------------------------------------------------------------
    // Context composition card
    // ---------------------------------------------------------------------

    function bucketRow(bucket) {
        return ui.col({ key: "bucket-" + bucket.id, w: "full", gap: 4 }, [
            ui.row({ w: "full", gap: 7, align: "center" }, [
                ui.box({ w: 8, h: 8, radius: 4, fill: bucket.color }),
                ui.text(bucketLabel(bucket.id), {
                    size: 11.5,
                    color: "text-base",
                    grow: 1,
                    truncate: true,
                    noWrap: true,
                }),
                ui.text(format.compact(bucket.tokens), {
                    size: 11.5,
                    weight: "medium",
                    color: "text-base",
                    mono: true,
                    tabular: true,
                    noWrap: true,
                }),
                ui.text(format.percent(bucket.pct / 100), {
                    size: 10.5,
                    color: "text-weaker",
                    tabular: true,
                    minW: 32,
                    textAlign: "right",
                    noWrap: true,
                }),
            ]),
            ui.box({ key: "bar", w: "full", h: 3, radius: 1.5, fill: "surface-3" }, [
                ui.box({
                    key: "fill",
                    w: format.widthPercent(bucket.pct, 2),
                    h: "full",
                    radius: 1.5,
                    fill: bucket.color,
                }),
            ]),
        ]);
    }

    function breakdownCard(view, m, actions) {
        var summary = m.buckets;
        var list = summary.buckets || [];
        var loading = m.syncing && list.length === 0;
        var body;
        var headerRight = [];
        if (list.length > 0) {
            headerRight.push(
                ui.text(t("breakdown.total", { total: format.compact(summary.total) }), {
                    size: 10.5,
                    color: "text-weaker",
                    mono: true,
                    noWrap: true,
                })
            );
        }
        if (list.length === 0) {
            body = loading
                ? loadingBlock(t("context.loading"), 3, m.reducedMotion)
                : emptyBlock("layers", t("breakdown.empty"), { py: 8, key: "breakdown-empty" });
        } else {
            var top = list.slice(0, 6);
            var rest = list.length - top.length;
            var segments = [];
            for (var i = 0; i < list.length; i++) {
                var b = list[i];
                segments.push(
                    ui.box({
                        key: "seg-" + b.id + "-" + i,
                        grow: Math.max(1, b.tokens),
                        h: "full",
                        fill: b.color,
                        help: bucketLabel(b.id) + ": " + format.number(I18n, b.tokens, 0) + " (" + format.percent(b.pct / 100) + ")",
                    })
                );
            }
            var legend = [];
            for (var j = 0; j < top.length; j++) legend.push(bucketRow(top[j]));
            if (rest > 0) {
                legend.push(
                    ui.text(t("breakdown.more", { count: rest }), {
                        key: "breakdown-more",
                        size: 10.5,
                        color: "text-weaker",
                        noWrap: true,
                    })
                );
            }
            var items = m.items || [];
            var itemChildren = [];
            if (items.length === 0) {
                itemChildren.push(ui.text(t("breakdown.itemsEmpty"), { key: "items-empty", size: 11, color: "text-weak", py: 4 }));
            } else {
                var rows = [];
                for (var k = 0; k < items.length; k++) {
                    var it = items[k];
                    rows.push(
                        ui.row(
                            {
                                key: it.id,
                                w: "full",
                                gap: 7,
                                align: "center",
                                py: 2,
                                help: it.label + " — " + format.number(I18n, it.tokens, 0) + " tokens",
                            },
                            [
                                ui.box({ w: 6, h: 6, radius: 3, fill: it.color }),
                                ui.text(it.label, {
                                    size: 11,
                                    mono: true,
                                    color: "text-weak",
                                    grow: 1,
                                    truncate: true,
                                    noWrap: true,
                                }),
                                ui.text(format.compact(it.tokens), {
                                    size: 11,
                                    weight: "medium",
                                    mono: true,
                                    tabular: true,
                                    color: "text-base",
                                    noWrap: true,
                                }),
                            ]
                        )
                    );
                }
                itemChildren.push(ui.col({ key: "items-list", w: "full", gap: 4 }, rows));
            }
            body = ui.col({ key: "breakdown-body", w: "full", gap: 11 }, [
                ui.row({ key: "stacked-bar", w: "full", h: 10, gap: 2, clip: 5, fill: "surface-3" }, segments),
                ui.col({ key: "legend", w: "full", gap: 8 }, legend),
                ui.divider({ key: "breakdown-divider", w: "full", color: "border-weak" }),
                ui.collapsible(
                    {
                        key: "ctx-items-" + m.sid,
                        w: "full",
                        title: t("breakdown.itemsTitle"),
                        open: m.itemsOpen,
                        icon: "layers",
                        badge: items.length > 0 ? String(items.length) : undefined,
                        arrow: "end",
                        ghost: true,
                        size: "small",
                        onToggle: view.Handler(function (ev) {
                            actions.setItemsOpen(ev.open === true);
                        }),
                    },
                    itemChildren
                ),
            ]);
        }
        return cardFrame("breakdown-card", [cardHeader("layers", t("breakdown.title"), headerRight, { key: "breakdown-header" }), body]);
    }

    // ---------------------------------------------------------------------
    // Plan limits card (OpenCode Go + budgets)
    // ---------------------------------------------------------------------

    function meterRow(key, label, meter, nowMs) {
        var pct = format.clamp(meter.percent, 0, 100);
        var tone = meter.limited ? "danger" : pct >= 85 ? "warning" : "accent";
        var toneInfo = TONES[tone];
        var children = [
            ui.row({ key: "meter-top", w: "full", gap: 6, align: "center" }, arr([
                ui.box({ w: 6, h: 6, radius: 3, fill: toneInfo.color }),
                ui.text(label, { size: 12, weight: "medium", color: "text-base", grow: 1, noWrap: true }),
                meter.limited ? badge(t("limits.limited"), "danger", "circle-exclamation") : null,
                ui.metric({
                    key: "meter-pct",
                    value: meter.percent,
                    text: format.percentValue(meter.percent),
                    size: 12.5,
                    weight: "semibold",
                    color: toneInfo.text,
                    animate: true,
                }),
            ])),
            ui.progressBar({
                key: "meter-bar",
                w: "full",
                value: pct,
                max: 100,
                tone: tone,
                height: 6,
                label: label + " " + format.percentValue(meter.percent),
            }),
            ui.text(format.resetText(I18n, meter.resetsAt, nowMs), {
                key: "meter-reset",
                size: 10.5,
                color: "text-weaker",
                noWrap: true,
            }),
        ];
        return ui.col({ key: "meter-" + key, w: "full", gap: 4 }, children);
    }

    function budgetTitle(b) {
        if (b.models && b.models.length > 0) {
            var names = [];
            for (var i = 0; i < b.models.length; i++) {
                if (b.models[i].name) names.push(b.models[i].name);
                else if (b.models[i].modelID) names.push(b.models[i].modelID);
            }
            if (names.length > 0) {
                return names.slice(0, 2).join(", ") + (names.length > 2 ? " +" + (names.length - 2) : "");
            }
        }
        if (b.vendors && b.vendors.length > 0) {
            return b.vendors.slice(0, 2).join(", ") + (b.vendors.length > 2 ? " +" + (b.vendors.length - 2) : "");
        }
        if (b.picked) return textOr("limits.budgetPicked", "Selected models");
        return textOr("limits.budgetAll", "All models");
    }

    function budgetRow(b, index, nowMs) {
        var pctRaw = b.limit > 0 ? (b.spent / b.limit) * 100 : 0;
        var pct = format.clamp(pctRaw, 0, 100);
        var tone = pct >= 100 ? "danger" : pct >= 85 ? "warning" : "accent";
        var toneInfo = TONES[tone];
        var meta = t("limits.budgetSpent", {
            spent: format.currency(I18n, b.spent),
            limit: format.currency(I18n, b.limit),
        });
        if (b.resetsAt > 0) meta += " · " + format.resetText(I18n, b.resetsAt, nowMs);
        return ui.col({ key: "budget-" + (b.id || index), w: "full", gap: 4 }, [
            ui.row({ w: "full", gap: 6, align: "center" }, [
                ui.icon("coin", { size: 12, color: "icon-weak" }),
                ui.text(budgetTitle(b), { size: 11.5, weight: "medium", color: "text-base", grow: 1, truncate: true, noWrap: true }),
                ui.text(format.percentValue(pctRaw), { size: 11.5, weight: "semibold", color: toneInfo.text, tabular: true, noWrap: true }),
            ]),
            ui.progressBar({
                key: "budget-bar",
                w: "full",
                value: pct,
                max: 100,
                tone: tone,
                height: 5,
                label: budgetTitle(b) + " " + format.percentValue(pctRaw),
            }),
            ui.text(meta, { size: 10.5, color: "text-weaker", wrap: true, lineHeight: 14 }),
        ]);
    }

    function limitsCard(view, m, actions) {
        var limits = m.limits;
        var hasGo = !!(limits && limits.go);
        var budgetList = limits && Array.isArray(limits.budgets) ? limits.budgets : [];
        var hasAny = hasGo || budgetList.length > 0;
        if (!hasAny && !m.limitsLoading) return null;
        if (!hasAny && m.limitsError && !m.limitsLoading) return null;
        var headerRight = [];
        var workspace = limits && limits.workspace ? limits.workspace : null;
        if (workspace && workspace.usageURL) {
            var help = t("limits.openUsage");
            if (workspace.name) help += " — " + t("limits.workspace", { name: workspace.name });
            headerRight.push(
                actionButton(view, {
                    key: "limits-open",
                    icon: "arrow-up-right",
                    label: t("limits.openUsage"),
                    help: help,
                    size: 26,
                    iconSize: 13,
                    onPress: view.Handler(function () {
                        actions.openUsageUrl(workspace.usageURL);
                    }),
                })
            );
        } else if (workspace && workspace.name) {
            headerRight.push(ui.text(t("limits.workspace", { name: workspace.name }), { size: 10.5, color: "text-weaker", truncate: true, noWrap: true }));
        }
        var body;
        if (!hasAny) {
            body = loadingBlock(t("limits.loading"), 3, m.reducedMotion);
        } else {
            var blocks = [];
            if (hasGo) {
                var meters = [
                    ["rolling", t("limits.rolling"), limits.go.rolling],
                    ["weekly", t("limits.weekly"), limits.go.weekly],
                    ["monthly", t("limits.monthly"), limits.go.monthly],
                ];
                var meterNodes = [];
                for (var i = 0; i < meters.length; i++) {
                    if (meters[i][2]) meterNodes.push(meterRow(meters[i][0], meters[i][1], meters[i][2], m.now));
                }
                blocks.push(ui.col({ key: "go-meters", w: "full", gap: m.compact ? 8 : 10 }, meterNodes));
            }
            if (budgetList.length > 0) {
                if (blocks.length > 0) blocks.push(ui.divider({ key: "limits-divider", w: "full", color: "border-weak" }));
                blocks.push(
                    ui.row({ key: "budget-heading", w: "full", gap: 6, align: "center" }, [
                        ui.icon("coin", { size: 12, color: "icon-weak" }),
                        ui.text(t("limits.budget"), { size: 11, weight: "semibold", color: "text-muted", noWrap: true }),
                    ])
                );
                var budgetNodes = [];
                for (var j = 0; j < budgetList.length; j++) budgetNodes.push(budgetRow(budgetList[j], j, m.now));
                blocks.push(ui.col({ key: "budget-list", w: "full", gap: 9 }, budgetNodes));
            }
            body = ui.col({ key: "limits-body", w: "full", gap: m.compact ? 8 : 10 }, blocks);
        }
        return cardFrame("limits-card", [cardHeader("limits", t("limits.title"), headerRight, { key: "limits-header" }), body], {
            pad: m.compact ? 12 : 14,
            gap: m.compact ? 9 : 11,
        });
    }

    // ---------------------------------------------------------------------
    // Usage trends card
    // ---------------------------------------------------------------------

    function kpiTile(key, label, value, text, sub, accent) {
        var children = [
            ui.row({ w: "full", gap: 5, align: "center" }, [
                ui.box({ w: 5, h: 5, radius: 2.5, fill: accent }),
                ui.text(label, { size: 10.5, color: "text-weak", noWrap: true, truncate: true, grow: 1 }),
            ]),
            ui.metric({
                key: "kpi-" + key,
                value: value,
                text: text,
                size: 18,
                weight: "semibold",
                color: "text-strong",
                animate: true,
            }),
        ];
        if (sub) {
            children.push(ui.text(sub, { size: 10, color: "text-weaker", truncate: true, noWrap: true }));
        }
        return ui.col(
            {
                key: "kpi-tile-" + key,
                grow: 1,
                minW: 118,
                gap: 3,
                pad: 10,
                radius: 10,
                fill: "surface-2",
                border: "border-weak",
            },
            children
        );
    }

    function modelRow(item, index) {
        var color = MODEL_COLORS[index % MODEL_COLORS.length];
        return ui.row({ key: "model-" + item.key, w: "full", gap: 9, align: "center" }, [
            ui.box(
                {
                    w: 30,
                    h: 30,
                    radius: 9,
                    fill: "surface-2",
                    border: "border-weak",
                    center: true,
                    shrink: false,
                },
                [
                    ui.box({ w: 6, h: 6, radius: 3, fill: color, pin: { top: 4, right: 4 } }),
                    ui.text(format.initials(item.name), { size: 10, weight: "bold", color: "text-base", noWrap: true }),
                ]
            ),
            ui.col({ key: "model-info", grow: 1, minW: 0, gap: 3 }, [
                ui.row({ w: "full", gap: 6, align: "center" }, arr([
                    ui.text(item.name, {
                        size: 12,
                        weight: "medium",
                        color: "text-base",
                        grow: 1,
                        truncate: true,
                        noWrap: true,
                    }),
                    item.cost > 0
                        ? ui.text(format.currency(I18n, item.cost), {
                              size: 11,
                              color: "text-weak",
                              tabular: true,
                              noWrap: true,
                          })
                        : null,
                ])),
                ui.box({ key: "model-bar-track", w: "full", h: 3, radius: 1.5, fill: "surface-3" }, [
                    ui.box({
                        key: "model-bar-fill",
                        w: format.widthPercent(item.pct, 4),
                        h: "full",
                        radius: 1.5,
                        fill: color,
                    }),
                ]),
                ui.text(
                    t("stats.modelTokens", {
                        steps: t("stats.stepCount", { count: item.steps }),
                        tokens: format.compact(item.tokens),
                    }),
                    { size: 10, color: "text-weaker", truncate: true, noWrap: true }
                ),
            ]),
        ]);
    }

    function trendsCard(view, m, actions) {
        var range = m.range;
        var segmented = ui.segmented({
            key: "range-segmented",
            items: [
                { id: "7", label: t("stats.range.7"), key: "range-7" },
                { id: "14", label: t("stats.range.14"), key: "range-14" },
                { id: "30", label: t("stats.range.30"), key: "range-30" },
            ],
            value: range,
            showLabels: true,
            onChange: view.Handler(function (ev) {
                if (typeof ev.value === "string") actions.setRange(ev.value);
            }),
        });
        var stats = m.stats;
        var loading = m.statsLoading && !stats;
        var body;
        if (loading) {
            body = loadingBlock(t("stats.loading"), 4, m.reducedMotion);
        } else if (m.statsError && !stats) {
            body = ui.row({ key: "stats-error", w: "full", gap: 8, align: "center", py: 8 }, [
                iconChip("warning", { size: 26, radius: 8, iconSize: 14, fill: "surface-2", color: "status-warning" }),
                ui.text(t("stats.error"), { size: 11.5, color: "text-weak", wrap: true, grow: 1 }),
            ]);
        } else if (!stats || stats.steps === 0) {
            body = emptyBlock("trends", t("stats.empty"), { py: 8, key: "stats-empty" });
        } else {
            var totalTokens = data.tokensTotal(stats.tokens);
            var kpis = ui.row({ key: "kpi-grid", w: "full", gap: 8, wrap: true }, [
                kpiTile(
                    "cost",
                    t("stats.cost"),
                    stats.cost,
                    format.currency(I18n, stats.cost),
                    t("stats.sessions", { count: stats.sessions }),
                    "avatar-green"
                ),
                kpiTile(
                    "tokens",
                    t("stats.tokens"),
                    totalTokens,
                    format.compact(totalTokens),
                    t("stats.tokensHint", {
                        input: format.compact(stats.tokens.input),
                        output: format.compact(stats.tokens.output),
                    }),
                    "avatar-cyan"
                ),
                kpiTile(
                    "steps",
                    t("stats.steps"),
                    stats.steps,
                    format.number(I18n, stats.steps, 0),
                    t("stats.prompts", { count: stats.prompts }),
                    "accent"
                ),
                kpiTile(
                    "active",
                    t("stats.activeDays"),
                    stats.activeDays,
                    stats.activeDays + "/" + m.days,
                    t("stats.activeDaysHint", { count: stats.streak }),
                    "avatar-purple"
                ),
            ]);

            // Daily steps bar chart
            var activity = m.activity;
            var values = [];
            var labels = [];
            var maxSteps = 0;
            for (var i = 0; i < activity.length; i++) {
                values.push(activity[i].steps);
                labels.push(activity[i].label);
                if (activity[i].steps > maxSteps) maxSteps = activity[i].steps;
            }
            var hover = m.hoverIndex;
            if (typeof hover !== "number" || hover < 0 || hover >= activity.length) hover = -1;
            var caption =
                hover >= 0
                    ? format.shortDate(I18n, activity[hover].ms) + " · " + t("stats.stepCount", { count: activity[hover].steps })
                    : t("stats.dailySteps", { days: m.days });
            var chartProps = {
                key: "stats-chart-" + range,
                kind: "bar",
                w: "full",
                height: m.narrow ? 104 : 124,
                labels: labels,
                series: [{ name: t("stats.steps"), values: values, color: "accent" }],
                range: [0, Math.max(4, Math.ceil(maxSteps * 1.15))],
                onHover: view.Handler(function (ev) {
                    var idx = typeof ev.index === "number" && ev.index >= 0 ? ev.index : -1;
                    actions.setHover(idx);
                }),
            };
            if (hover >= 0) chartProps.hoveredIndex = hover;
            var chartBlock = ui.col({ key: "chart-block", w: "full", gap: 5 }, [
                ui.row({ w: "full", gap: 6, align: "center" }, [
                    ui.icon("histogram", { size: 12, color: "icon-weak" }),
                    ui.text(caption, {
                        size: 10.5,
                        weight: "medium",
                        color: hover >= 0 ? "text-base" : "text-weak",
                        grow: 1,
                        noWrap: true,
                        truncate: true,
                    }),
                ]),
                ui.chart(chartProps),
            ]);

            var blocks = [kpis, chartBlock];
            if (m.topModels.length > 0) {
                var modelNodes = [];
                for (var j = 0; j < m.topModels.length; j++) modelNodes.push(modelRow(m.topModels[j], j));
                blocks.push(ui.divider({ key: "trends-divider", w: "full", color: "border-weak" }));
                blocks.push(
                    ui.col({ key: "top-models", w: "full", gap: 9 }, [
                        ui.row({ w: "full", gap: 6, align: "center" }, [
                            ui.icon("models", { size: 12, color: "icon-weak" }),
                            ui.text(t("stats.topModels"), { size: 10.5, weight: "semibold", color: "text-muted", noWrap: true }),
                        ]),
                        ui.col({ key: "model-list", w: "full", gap: 10 }, modelNodes),
                    ])
                );
            }
            body = ui.col({ key: "trends-body", w: "full", gap: 12 }, blocks);
        }
        return cardFrame("trends-card", [cardHeader("trends", t("stats.title"), [segmented], { key: "trends-header" }), body]);
    }

    // ---------------------------------------------------------------------
    // Panel surface
    // ---------------------------------------------------------------------

    function renderPanel(view, m, actions) {
        if (m.noSession) {
            return ui.col({ key: "usage-hud-panel", w: "full", h: "full", fill: "bg-base", center: true, pad: 24 }, [
                emptyBlock("hud", t("panel.noSession"), { py: 24, key: "no-session" }),
            ]);
        }
        var limits = limitsCard(view, m, actions);
        var content = arr([
            offlineBanner(m),
            heroCard(m),
            contextCard(m),
            lastStepCard(view, m),
            breakdownCard(view, m, actions),
            limits,
            trendsCard(view, m, actions),
            ui.row({ key: "hud-live-note", w: "full", gap: 6, align: "center", justify: "center", py: 2 }, [
                pulseDot("accent", !m.reducedMotion, m.reducedMotion),
                ui.text(t("autoRefresh"), {
                    size: 10.5,
                    color: "text-weaker",
                    noWrap: true,
                    textAlign: "center",
                }),
            ]),
        ]);
        return ui.col({ key: "usage-hud-panel", w: "full", h: "full", fill: "bg-base" }, [
            headerBar(view, m, actions),
            ui.col({ key: "usage-scroll", w: "full", grow: 1, minH: 0, scrollY: true }, [
                ui.col({ key: "usage-content", w: "full", pad: 14, pb: 18, gap: 12 }, content),
            ]),
        ]);
    }

    // ---------------------------------------------------------------------
    // Composer pill popover
    // ---------------------------------------------------------------------

    function renderPillMenu(view, m, actions) {
        if (m.noSession) {
            return ui.col({ key: "usage-pill-menu", w: 320, pad: 4 }, [
                emptyBlock("hud", t("panel.noSession"), { py: 16, key: "menu-no-session" }),
            ]);
        }
        var limits = limitsCard(view, m, actions);
        var header = ui.row({ key: "menu-header", w: "full", gap: 8, align: "center" }, [
            iconChip("hud", {
                size: 28,
                radius: 8,
                iconSize: 15,
                gradient: ["accent-subtle", "surface-2"],
                color: "icon-strong",
            }),
            ui.col({ grow: 1, minW: 0, gap: 0 }, [
                ui.text(t("title"), { size: 13, weight: "bold", color: "text-strong", noWrap: true }),
                ui.text(m.modelLabel || t("model.unknown"), { size: 10.5, color: "text-weak", truncate: true, noWrap: true }),
            ]),
            statusChip(m),
            actionButton(view, {
                key: "menu-refresh",
                icon: "refresh",
                label: t("refresh"),
                help: m.syncing ? t("refreshing") : t("refresh"),
                spin: m.syncing,
                size: 28,
                iconSize: 14,
                onPress: view.Handler(function () {
                    actions.refresh();
                }),
            }),
        ]);
        var body = arr([offlineBanner(m), heroCard(m), contextCard(m), limits]);
        var openButton = ui.button({
            key: "menu-open-dashboard",
            w: "full",
            text: t("openPanel"),
            icon: "window-analytics",
            variant: "primary",
            size: "normal",
            onPress: view.Handler(function () {
                actions.openPanel();
            }),
        });
        return ui.col({ key: "usage-pill-menu", w: 332, gap: 10 }, arr([header, ui.col({ key: "menu-body", w: "full", gap: 10 }, body), openButton]));
    }

    // ---------------------------------------------------------------------
    // Message footer capsule (per assistant turn)
    // ---------------------------------------------------------------------

    function footStat(label, value, color) {
        return ui.row({ gap: 4, align: "center" }, [
            ui.box({ w: 5, h: 5, radius: 2.5, fill: color }),
            ui.text(label, { size: 10.5, color: "text-weaker", noWrap: true }),
            ui.text(value, { size: 11, weight: "semibold", color: "text-base", mono: true, tabular: true, noWrap: true }),
        ]);
    }

    function renderFooter(view, p) {
        var parts = [ui.icon("hud", { size: 13, color: "icon-weak" })];
        parts.push(footStat(t("lastStep.input"), format.compact(p.input), "avatar-cyan"));
        parts.push(footStat(t("lastStep.output"), format.compact(p.output), "avatar-green"));
        if (p.reasoning > 0) parts.push(footStat(t("lastStep.reasoning"), format.compact(p.reasoning), "avatar-purple"));
        var cache = p.cacheRead + p.cacheWrite;
        if (cache > 0) parts.push(footStat(t("hero.cache"), format.compact(cache), "avatar-yellow"));
        parts.push(
            ui.text(format.currency(I18n, p.cost), {
                size: 11,
                weight: "semibold",
                color: p.cost > 0 ? "text-strong" : "text-weak",
                tabular: true,
                noWrap: true,
            })
        );
        if (p.steps > 0) {
            parts.push(ui.text(t("footer.stepCount", { count: p.steps }), { size: 10.5, color: "text-weaker", noWrap: true }));
        }
        if (!p.completed) {
            parts.push(
                ui.row({ key: "footer-live", gap: 4, align: "center" }, [
                    pulseDot("accent", true, p.reducedMotion),
                    ui.text(t("footer.live"), { size: 10.5, weight: "semibold", color: "accent", noWrap: true }),
                ])
            );
        }
        var capsule = ui.row(
            {
                key: "usage-footer-capsule",
                gap: 9,
                align: "center",
                wrap: true,
                px: 9,
                py: 4,
                radius: 9,
                fill: "surface-1",
                border: "border-weak",
                role: "group",
                label: t("footer.title"),
            },
            parts
        );
        var stepsText = t("footer.stepCount", { count: p.steps });
        var detail = t("footer.tooltip", {
            input: format.number(I18n, p.input, 0),
            output: format.number(I18n, p.output, 0),
            reasoning: format.number(I18n, p.reasoning, 0),
            cacheRead: format.number(I18n, p.cacheRead, 0),
            cacheWrite: format.number(I18n, p.cacheWrite, 0),
            steps: stepsText,
            cost: format.currency(I18n, p.cost),
        });
        var tip = ui.col({ key: "footer-tip", gap: 5, maxW: 300 }, [
            ui.row({ gap: 6, align: "center" }, [
                ui.icon("hud", { size: 14, color: "icon-strong" }),
                ui.text(t("footer.title"), { size: 12, weight: "semibold", color: "text-strong" }),
            ]),
            ui.text(detail, { size: 11.5, color: "text-weak", wrap: true, lineHeight: 16, maxW: 300 }),
        ]);
        return ui.tooltip({ key: "usage-footer-tooltip", side: "top", align: "start", gap: 6 }, [capsule, tip]);
    }

    return {
        renderPanel: renderPanel,
        renderPillMenu: renderPillMenu,
        renderFooter: renderFooter,
    };
}

module.exports = { createViews: createViews };
