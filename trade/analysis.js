/* Market structure and scenarios from completed, daily OHLC bars only. USD levels
   use the same price basis as the supplied history. Public functions are pure
   apart from the optional, self-contained SVG renderer. */
const DAY = 86400;
const HORIZON = 5;
const WINDOW = 20;
const GOLD = "#f1c365";
const MINT = "#47d7aa";
const CORAL = "#ff826c";
const MUTED = "#a1afba";
const GRID = "#32404a";
const SVG = "http://www.w3.org/2000/svg";

function cleanBars(input) {
  const byTime = new Map();
  for (const b of Array.isArray(input) ? input : []) {
    if (
      !b ||
      b.complete === false ||
      b.closed === false ||
      b.isComplete === false
    )
      continue;
    if (![b.time, b.open, b.high, b.low, b.close].every(Number.isFinite))
      continue;
    if (
      b.time <= 0 ||
      b.time > 8640000000000 ||
      b.low <= 0 ||
      b.high < Math.max(b.open, b.close) ||
      b.low > Math.min(b.open, b.close)
    )
      continue;
    byTime.set(b.time, {
      time: b.time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: Number.isFinite(b.volume) && b.volume >= 0 ? b.volume : null,
    });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

const mean = (values) => values.reduce((sum, x) => sum + x, 0) / values.length;
const pct = (a, b) => 100 * (a / b - 1);
const last = (a) => a[a.length - 1];
const prices = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
function currency(x) {
  if (x < 1)
    return "$" + x.toLocaleString("en-US", { maximumSignificantDigits: 4 });
  return prices.format(x);
}
function quantile(sorted, q) {
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  return sorted[lo] + (i - lo) * (sorted[Math.ceil(i)] - sorted[lo]);
}
function fiveBarRange(bars) {
  if (bars.length < 25) return null;
  const window = bars.slice(-252);
  const changes = window
    .slice(HORIZON)
    .map((b, i) => b.close / window[i].close - 1)
    .sort((a, b) => a - b);
  const lowReturn = quantile(changes, 0.1);
  const highReturn = quantile(changes, 0.9);
  const logReturns = window
    .slice(1)
    .map((b, i) => Math.log(b.close / window[i].close));
  const average = mean(logReturns);
  const dailyVol = Math.sqrt(
    logReturns.reduce((sum, r) => sum + (r - average) ** 2, 0) /
      (logReturns.length - 1),
  );
  // dS/S = sigma dW: arithmetic drift is zero; log price has drift -sigma²/2.
  const center = -0.5 * dailyVol ** 2 * HORIZON;
  const width = 1.2815515655446004 * dailyVol * Math.sqrt(HORIZON);
  const close = last(window).close;
  return {
    low: close * (1 + lowReturn),
    high: close * (1 + highReturn),
    lowPct: 100 * lowReturn,
    highPct: 100 * highReturn,
    n: changes.length,
    lookback: window.length,
    horizon: HORIZON,
    gbmLow: close * Math.exp(center - width),
    gbmHigh: close * Math.exp(center + width),
    volPct: dailyVol * 100,
    method:
      "10th–90th percentiles of overlapping five-bar close-to-close returns, applied to the latest completed close. Nearby samples share prices. The Brownian comparison assumes constant daily log-return volatility and zero expected price drift. Both describe end prices, not the path or odds of a profitable trade.",
  };
}
function olderSwingTarget(older, floor) {
  const candidates = [];
  for (let i = 2; i < older.length - 2; i++) {
    const x = older[i].high;
    if (
      x > floor &&
      x > older[i - 1].high &&
      x >= older[i - 2].high &&
      x > older[i + 1].high &&
      x >= older[i + 2].high
    )
      candidates.push(x);
  }
  return candidates.length ? Math.min(...candidates) : null;
}

/** Bars are chronological daily bars, excluding the current partial session.
 * Percentages are percentage points; e.g. 2 means 2%. Null = unavailable. */
export function assess(input) {
  let bars = cleanBars(input);
  // A long hole would turn a nominal five-bar return into a multiweek change.
  let start = 0;
  for (let i = 1; i < bars.length; i++)
    if (bars[i].time - bars[i - 1].time > 7 * DAY) start = i;
  bars = bars.slice(start);
  const n = bars.length;
  const current = last(bars);
  const priorClose = n > 1 ? bars[n - 2].close : null;
  const base = {
    ready: false,
    n,
    asOf: current?.time ?? null,
    lastClose: current?.close ?? null,
    priorClose,
    changePct: priorClose ? pct(current.close, priorClose) : null,
    stance: "Wait",
    summary: "Waiting for price history",
    reason: "This setup needs 21 completed daily candles.",
    support: null,
    resistance: null,
    entry: null,
    stop: null,
    target: null,
    upsidePct: null,
    downsidePct: null,
    rewardRisk: null,
    trend: "Insufficient history",
    ma20: null,
    ma50: null,
    atr: null,
    risk: "There is too little verified price history for a trade plan.",
    range: null,
    entryRule: "",
    stopRule: "",
    targetRule: "",
    execution: "Illustrative price levels before fees, spread and slippage.",
  };
  if (n < WINDOW + 1) return base;
  const prior = bars.slice(-WINDOW - 1, -1);
  const high = Math.max(...prior.map((b) => b.high));
  const low = Math.min(...prior.map((b) => b.low));
  const closes = bars.map((b) => b.close);
  const ma20 = mean(closes.slice(-20));
  const ma50 = n >= 50 ? mean(closes.slice(-50)) : null;
  const atr = mean(
    bars
      .slice(-14)
      .map((b, i) =>
        Math.max(
          b.high - b.low,
          Math.abs(b.high - bars[n - 15 + i].close),
          Math.abs(b.low - bars[n - 15 + i].close),
        ),
      ),
  );
  const compare = ma50 ?? mean(prior.map((b) => b.close));
  const trend =
    current.close > ma20 && ma20 > compare
      ? "Rising"
      : current.close < ma20 && ma20 < compare
        ? "Falling"
        : "Mixed";
  const r = {
    ...base,
    ready: true,
    support: low,
    resistance: high,
    atr,
    ma20,
    ma50,
    trend,
    range: fiveBarRange(bars),
    summary: "Wait for the range to break",
    reason: "The latest close is inside the previous 20-bar range.",
    risk: "Prices can cross these levels between updates. The exit level cannot cap a gap loss.",
    entryRule:
      "Watch for a daily close above the prior 20-bar high, then a retest that holds.",
    stopRule:
      "Reassess the hypothetical breakout trade on a daily close below its invalidation.",
    targetRule:
      "The target, when available, is the nearest earlier confirmed swing high above entry.",
  };
  if (current.close < low)
    return {
      ...r,
      stance: "Review exit",
      summary: "Support gave way",
      reason:
        "The completed candle closed below the prior 20-bar low. Review a long position whose original thesis depended on this floor.",
      entryRule:
        "Wait for price to rebuild support before evaluating a new long trade.",
    };
  if (!(atr > 0) || high <= low)
    return {
      ...r,
      summary: "Wait for a wider trading range",
      reason:
        "The recorded range provides too little movement to set distinct entry and risk levels.",
    };
  const stop = Math.max(low, high - atr);
  if (stop <= 0 || stop >= high) return r;
  const older = bars.slice(-127, -21);
  const target = olderSwingTarget(older, Math.max(high, current.close));
  Object.assign(r, {
    entry: high,
    stop,
    target,
    downsidePct: (1 - stop / high) * 100,
    upsidePct: target ? pct(target, high) : null,
    rewardRisk: target ? (target - high) / (high - stop) : null,
    stopRule:
      "For a hypothetical retest entry, reassess on a completed daily close below one average true range under entry, or the prior 20-bar low if higher.",
  });
  if (current.close > high + 0.75 * atr) {
    r.stance = "Await retest";
    r.summary = "The breakout has moved away";
    r.reason =
      "The latest completed close is more than 0.75 average true range above the old ceiling. A return to that level would offer a closer exit.";
  } else if (current.close > high) {
    r.stance = "Breakout confirmed";
    r.summary = "Price cleared the old ceiling";
    r.reason =
      "The latest completed candle closed above the previous 20-bar high. The historical breakout level is a possible retest entry.";
  } else if (high - current.close <= atr * 0.75 && trend !== "Falling") {
    r.stance = "Watch for a breakout";
    r.summary = "Price is testing resistance";
    r.reason =
      "The close is within 0.75 average true range of the prior 20-bar high. A close above it would confirm a breakout.";
  }
  if (!target)
    r.targetRule =
      "No higher swing high was verified in the comparison window. Leave the profit target open.";
  return r;
}

function make(tag, attrs = {}, content = null) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs))
    node.setAttribute(key, String(value));
  if (content !== null) node.textContent = content;
  return node;
}
function smallText(x, y, txt, rest = {}) {
  return make(
    "text",
    {
      x,
      y,
      fill: MUTED,
      "font-size": 11,
      "font-family": "ui-monospace,SFMono-Regular,Consolas,monospace",
      ...rest,
    },
    txt,
  );
}
function dateLabel(value, full = false, year = false) {
  return new Date(value * 1000).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    ...(year && !full ? {} : { day: "numeric" }),
    ...(full || year ? { year: "numeric" } : {}),
  });
}
function axisLabel(p, step) {
  const order = Math.floor(Math.log10(step));
  const fractional = Math.abs(step / 10 ** order - 2.5) < 1e-8 ? 1 : 0;
  const digits = Math.max(0, Math.min(8, -order + fractional));
  return p.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}
function niceStep(x) {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(x, 1e-10)));
  const scaled = x / magnitude;
  return (
    (scaled <= 1
      ? 1
      : scaled <= 2
        ? 2
        : scaled <= 2.5
          ? 2.5
          : scaled <= 5
            ? 5
            : 10) * magnitude
  );
}
function withinPeriod(bars, period) {
  if (!bars.length) return [];
  const days = {
    "1W": 7,
    "1M": 30,
    "3M": 90,
    "6M": 182,
    "1Y": 365,
    "5Y": 1826,
  }[period];
  return days
    ? bars.filter((b) => b.time > last(bars).time - days * DAY)
    : bars;
}

let sequence = 0;
/** Responsive SVG with real candle/line and volume values, pointer and keyboard.
 * Options: type, period, symbol, levels:[{price,label,color}], formatPrice, height, onHover. */
export function drawChart(container, input, options = {}) {
  if (!container || typeof container.replaceChildren !== "function")
    return () => {};
  const period = String(options.period || "3M").toUpperCase();
  const tape = period === "TAPE";
  const bars = withinPeriod(cleanBars(input), period);
  const stamp = (value, full, year = false) => {
    if (!tape) return dateLabel(value, full, year);
    return new Date(value * 1000).toLocaleString("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      ...(full
        ? { month: "short", day: "numeric", timeZoneName: "short" }
        : {}),
    });
  };
  const candle = /candle/i.test(options.type || "line");
  const format =
    typeof options.formatPrice === "function" ? options.formatPrice : currency;
  const chartID = "market-price-" + ++sequence;
  const wrapper = document.createElement("div");
  wrapper.style.cssText =
    "position:relative;width:100%;height:100%;min-height:0;overflow:hidden";
  if (options.height && Number.isFinite(+options.height)) {
    wrapper.style.minHeight = Number(options.height) + "px";
    wrapper.style.height = Number(options.height) + "px";
  }
  const svg = make("svg", {
    width: "100%",
    height: "100%",
    role: "group",
    tabindex: 0,
    "aria-label":
      (options.symbol ? options.symbol + " " : "") +
      (tape ? "tick price" : candle ? "candlestick" : "closing price") +
      " history. Use left and right arrow keys to inspect prices.",
    "aria-roledescription": "interactive financial chart",
  });
  svg.style.cssText =
    "display:block;position:absolute;inset:0;touch-action:pan-y";
  const tooltip = document.createElement("div");
  tooltip.style.cssText =
    "position:absolute;pointer-events:none;display:none;z-index:2;box-sizing:border-box;max-width:calc(100% - 12px);padding:7px 10px;background:#162129;color:#edf2f4;border:1px solid #35424c;border-radius:6px;box-shadow:0 4px 16px #0003;font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-line";
  const live = document.createElement("span");
  live.setAttribute("aria-live", "polite");
  live.style.cssText =
    "position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%)";
  wrapper.append(svg, tooltip, live);
  container.replaceChildren(wrapper);
  let geom = null,
    active = null,
    focusLine,
    focusDot,
    disposed = false;
  const levels = (Array.isArray(options.levels) ? options.levels : []).filter(
    (l) => l && Number.isFinite(l.price) && l.price > 0,
  );
  function render() {
    if (disposed) return;
    const bounds = wrapper.getBoundingClientRect();
    const w = Math.max(
      220,
      Math.round(bounds.width || container.clientWidth || 640),
    );
    const h = Math.max(180, Math.round(bounds.height || 290));
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    svg.replaceChildren();
    if (!bars.length) {
      svg.append(
        smallText(
          w / 2,
          h / 2,
          tape ? "Waiting for the first trade" : "Price history unavailable",
          { "text-anchor": "middle" },
        ),
      );
      return;
    }
    const compact = w < 500;
    const rightSpace = compact ? 67 : 78;
    const left = 5,
      right = w - rightSpace,
      top = 19,
      bottom = h - 27;
    const positiveVolume = bars.some((b) => b.volume > 0);
    const floor =
      bottom - (positiveVolume ? Math.max(33, Math.min(46, h * 0.14)) : 0);
    const priceBottom = floor - 8;
    const scaleOnBars = candle
      ? bars.flatMap((b) => [b.low, b.high])
      : bars.map((b) => b.close);
    const rawLow = Math.min(...scaleOnBars),
      rawHigh = Math.max(...scaleOnBars);
    // Optional structural levels outside the plotted data remain in the plan table.
    const rawDistance = rawHigh - rawLow || rawHigh * 0.01;
    const visibleLevels = levels.filter(
      (l) =>
        l.price > rawLow - 0.35 * rawDistance &&
        l.price < rawHigh + 0.35 * rawDistance,
    );
    const min = Math.min(rawLow, ...visibleLevels.map((l) => l.price)),
      max = Math.max(rawHigh, ...visibleLevels.map((l) => l.price));
    const margin = Math.max((max - min) * 0.12, max * 0.0002);
    const lo = Math.max(0, min - margin),
      hi = max + margin;
    const step = niceStep((hi - lo) / 4);
    const y = (v) => top + ((hi - v) / (hi - lo)) * (priceBottom - top);
    const stride = (right - left) / Math.max(1, bars.length);
    const x = (i) => left + (i + 0.5) * stride;
    geom = { x, y, left, right, top, floor, bottom, h, w, stride };
    const defs = make("defs");
    const gradient = make("linearGradient", {
      id: chartID + "-fill",
      x1: 0,
      x2: 0,
      y1: "0%",
      y2: "100%",
    });
    gradient.append(
      make("stop", { offset: "0%", "stop-color": GOLD, "stop-opacity": 0.2 }),
      make("stop", {
        offset: "100%",
        "stop-color": GOLD,
        "stop-opacity": 0.006,
      }),
    );
    defs.append(gradient);
    svg.append(defs);
    for (
      let v = Math.ceil(lo / step) * step;
      v <= hi + 0.000001 * step;
      v += step
    ) {
      const cy = y(v);
      svg.append(
        make("line", {
          x1: left,
          y1: cy,
          x2: right,
          y2: cy,
          stroke: GRID,
          "stroke-opacity": 0.56,
          "stroke-width": 1,
          "stroke-dasharray": "3 5",
        }),
        smallText(w - 4, cy + 4, axisLabel(v, step), { "text-anchor": "end" }),
      );
    }
    const longDates = bars.length > 150;
    const tickCount = Math.min(bars.length, compact ? 3 : 5);
    const used = new Set();
    for (let k = 0; k < tickCount; k++) {
      const i =
        tickCount === 1
          ? 0
          : Math.round((k * (bars.length - 1)) / (tickCount - 1));
      const txt = stamp(bars[i].time, false, longDates);
      if (used.has(txt)) continue;
      used.add(txt);
      const tx = x(i),
        anchor = k === 0 ? "start" : k === tickCount - 1 ? "end" : "middle";
      svg.append(
        smallText(
          k === 0 ? left : k === tickCount - 1 ? right : tx,
          h - 6,
          txt,
          { "text-anchor": anchor },
        ),
      );
    }
    if (positiveVolume) {
      const volumeMax = Math.max(...bars.map((b) => b.volume || 0));
      const volumeTop = floor + 7,
        floorVol = bottom - 2;
      const lines = [];
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (!(b.volume > 0)) continue;
        const bh = ((floorVol - volumeTop) * b.volume) / volumeMax;
        lines.push(
          make("rect", {
            x: x(i) - stride * 0.34,
            y: floorVol - bh,
            width: Math.max(0.5, stride * 0.68),
            height: bh,
            fill: b.close >= b.open ? MINT : CORAL,
            opacity: 0.42,
          }),
        );
      }
      svg.append(
        make("line", {
          x1: left,
          y1: floor + 2,
          x2: right,
          y2: floor + 2,
          stroke: GRID,
          "stroke-opacity": 0.56,
        }),
        ...lines,
        smallText(w - 4, bottom - 3, "Volume", {
          "text-anchor": "end",
          "font-size": 10,
        }),
      );
    }
    for (const level of visibleLevels) {
      const cy = y(level.price);
      const line = make("line", {
        x1: left,
        y1: cy,
        x2: right,
        y2: cy,
        stroke: level.color || MUTED,
        "stroke-opacity": 0.66,
        "stroke-dasharray": "5 5",
      });
      if (level.label)
        line.append(make("title", {}, level.label + " " + format(level.price)));
      svg.append(line);
    }
    if (candle) {
      const bodyWidth = Math.max(0.65, Math.min(16, stride * 0.65));
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i],
          color = b.close >= b.open ? MINT : CORAL,
          cx = x(i);
        svg.append(
          make("line", {
            x1: cx,
            y1: y(b.high),
            x2: cx,
            y2: y(b.low),
            stroke: color,
            "stroke-width": Math.min(1.25, Math.max(0.6, bodyWidth * 0.24)),
          }),
          make("rect", {
            x: cx - bodyWidth / 2,
            y: Math.min(y(b.open), y(b.close)),
            width: bodyWidth,
            height: Math.max(1, Math.abs(y(b.open) - y(b.close))),
            fill: color,
          }),
        );
      }
    } else {
      const path = bars
        .map(
          (b, i) =>
            (i ? "L" : "M") + x(i).toFixed(2) + "," + y(b.close).toFixed(2),
        )
        .join(" ");
      svg.append(
        make("path", {
          d:
            path +
            " L" +
            x(bars.length - 1) +
            "," +
            priceBottom +
            " L" +
            x(0) +
            "," +
            priceBottom +
            " Z",
          fill: "url(#" + chartID + "-fill)",
        }),
        make("path", {
          d: path,
          fill: "none",
          stroke: GOLD,
          "stroke-width": 2,
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
        }),
      );
      svg.append(
        make("circle", {
          cx: x(bars.length - 1),
          cy: y(last(bars).close),
          r: 3.2,
          fill: GOLD,
        }),
      );
    }
    if (tape && bars.length === 1) {
      svg.append(
        smallText(
          left + 4,
          top + 1,
          "First trade received · waiting for the next",
          { "font-size": 11 },
        ),
      );
    }
    const lastPrice = last(bars).close,
      labelY = y(lastPrice),
      clr = candle
        ? last(bars).close >= last(bars).open
          ? MINT
          : CORAL
        : GOLD;
    const labelText = axisLabel(
      lastPrice,
      lastPrice >= 1000 ? 1 : lastPrice >= 1 ? 0.01 : 0.0001,
    );
    svg.append(
      make("line", {
        x1: x(bars.length - 1),
        y1: labelY,
        x2: right + 4,
        y2: labelY,
        stroke: clr,
        "stroke-dasharray": "2 3",
        "stroke-opacity": 0.65,
      }),
      make("rect", {
        x: right + 3,
        y: labelY - 9,
        width: rightSpace - 5,
        height: 18,
        rx: 3,
        fill: clr,
      }),
      smallText(w - 5, labelY + 4, labelText, {
        fill: "#121a20",
        "font-weight": 700,
        "text-anchor": "end",
      }),
    );
    focusLine = make("line", {
      x1: 0,
      x2: 0,
      y1: top - 5,
      y2: bottom,
      stroke: "#c6d2db",
      "stroke-opacity": 0.8,
      "stroke-dasharray": "3 4",
      visibility: "hidden",
    });
    focusDot = make("circle", {
      cx: 0,
      cy: 0,
      r: 4.5,
      fill: "#121a20",
      stroke: candle ? "#d6e1e6" : GOLD,
      "stroke-width": 2,
      visibility: "hidden",
    });
    svg.append(focusLine, focusDot);
    if (active !== null) inspect(active, false);
  }
  function inspect(i, announce = false) {
    if (!geom || !focusLine) return;
    const index = Math.max(0, Math.min(bars.length - 1, i)),
      bar = bars[index];
    const { x, y, w, top } = geom,
      cx = x(index),
      cy = y(bar.close);
    focusLine.setAttribute("x1", cx);
    focusLine.setAttribute("x2", cx);
    focusLine.setAttribute("visibility", "visible");
    focusDot.setAttribute("cx", cx);
    focusDot.setAttribute("cy", cy);
    focusDot.setAttribute("visibility", "visible");
    const heading = stamp(bar.time, true);
    const detail = candle
      ? "Open " +
        format(bar.open) +
        "   High " +
        format(bar.high) +
        "\nLow " +
        format(bar.low) +
        "   Close " +
        format(bar.close)
      : (tape ? "Trade " : "Close ") + format(bar.close);
    const vol =
      bar.volume === null
        ? ""
        : "\nVolume " +
          bar.volume.toLocaleString("en-US", { maximumFractionDigits: 2 });
    tooltip.textContent = heading + "\n" + detail + vol;
    tooltip.style.display = "block";
    const tw = tooltip.offsetWidth || 175;
    tooltip.style.left =
      Math.max(
        4,
        Math.min(w - tw - 4, cx + 12 + tw < w ? cx + 12 : cx - tw - 12),
      ) + "px";
    tooltip.style.top = Math.max(3, top - 14) + "px";
    if (announce) live.textContent = tooltip.textContent;
    if (active !== index && typeof options.onHover === "function")
      options.onHover(bar);
    active = index;
  }
  function clear() {
    focusLine?.setAttribute("visibility", "hidden");
    focusDot?.setAttribute("visibility", "hidden");
    tooltip.style.display = "none";
    if (active !== null && typeof options.onHover === "function")
      options.onHover(null);
    active = null;
  }
  function point(e) {
    if (!geom) return;
    const r = svg.getBoundingClientRect(),
      px = ((e.clientX - r.left) * geom.w) / Math.max(1, r.width);
    if (px < geom.left - 3 || px > geom.right + 3) {
      clear();
      return;
    }
    inspect(Math.floor((px - geom.left) / geom.stride));
  }
  function keys(e) {
    if (!bars.length) return;
    const right = e.key === "ArrowRight",
      left = e.key === "ArrowLeft";
    if (!right && !left && !["Home", "End", "Escape"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "Escape") {
      clear();
      return;
    }
    const i =
      e.key === "Home"
        ? 0
        : e.key === "End" || active === null
          ? bars.length - 1
          : active + (right ? 1 : -1);
    inspect(i, true);
  }
  svg.addEventListener("pointermove", point);
  svg.addEventListener("pointerdown", point);
  svg.addEventListener("pointerleave", clear);
  svg.addEventListener("blur", clear);
  svg.addEventListener("keydown", keys);
  let observer = null;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(render);
    observer.observe(wrapper);
  } else window.addEventListener("resize", render);
  render();
  return () => {
    disposed = true;
    observer?.disconnect();
    if (!observer) window.removeEventListener("resize", render);
    svg.removeEventListener("pointermove", point);
    svg.removeEventListener("pointerdown", point);
    svg.removeEventListener("pointerleave", clear);
    svg.removeEventListener("blur", clear);
    svg.removeEventListener("keydown", keys);
    if (wrapper.parentNode === container) wrapper.remove();
  };
}
