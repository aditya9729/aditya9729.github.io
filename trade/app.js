import { INSTRUMENTS, startFeed, loadBars } from "./feeds.js";
import { assess, drawChart } from "./analysis.js";
import { streamEquities } from "./equity.js";
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const bySymbol = new Map(INSTRUMENTS.map((m) => [m.symbol, m])),
  symbols = [...bySymbol.keys()],
  equities = INSTRUMENTS.filter((m) => m.type !== "crypto").map(
    (m) => m.symbol,
  );
const benchmarks = ["SPY", "QQQ", "BTC", "ETH"];
const shortNames = {
  SPY: "S&P 500",
  QQQ: "Nasdaq 100",
  AAPL: "Apple",
  NVDA: "NVIDIA",
  MSFT: "Microsoft",
  BTC: "Bitcoin",
  ETH: "Ethereum",
};
const quote = new Map(),
  history = new Map(),
  stats = new Map(),
  ticks = new Map(),
  feedStates = {};
const pretty = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});
const money = (n) => (Number.isFinite(n) ? pretty.format(n) : "—");
const sign = (n) =>
  Number.isFinite(n)
    ? (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(2) + "%"
    : "—";
const date = (n, opts = {}) =>
  new Date(n * 1000).toLocaleString("en-US", {
    timeZone: "America/New_York",
    ...opts,
  });
const stamp = (n) =>
  n
    ? date(n, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }) + " ET"
    : "Timestamp unavailable";
const dayLabel = (n) =>
  new Date(n * 1000).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const now = () => Date.now() / 1000;
let selected = "BTC",
  period = "3M",
  style = "line",
  filter = "all",
  view = "overview",
  showLevels = false,
  chartOff = () => {},
  brief = null,
  connected = false,
  raf = 0,
  lastTapeRedraw = 0;
const marks = {
  SPY: [
    "#74d5a2",
    "#173429",
    '<path d="M3 16h18M5 13l4-4 4 2 6-7" fill="none" stroke="currentColor" stroke-width="2.1"/>',
  ],
  QQQ: [
    "#9bb3ff",
    "#232c45",
    '<path d="m3 16 5-9h4l-5 9zm9 0 5-9h4l-5 9z" fill="currentColor"/>',
  ],
  BTC: [
    "#ffb74b",
    "#3a2917",
    '<text x="12" y="18" text-anchor="middle" fill="currentColor" font-size="20" font-weight="bold">₿</text>',
  ],
  ETH: [
    "#b1afff",
    "#2d2a45",
    '<path d="m12 2 6 10-6 4-6-4z" fill="currentColor"/><path d="m6 14 6 8 6-8-6 4z" fill="currentColor" opacity=".7"/>',
  ],
  NVDA: [
    "#b8de79",
    "#29351d",
    '<text x="12" y="17" text-anchor="middle" fill="currentColor" font-size="14" font-weight="800">N</text>',
  ],
  MSFT: [
    "#84c4ff",
    "#243141",
    '<path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z" fill="currentColor"/>',
  ],
  AAPL: [
    "#d2d4d5",
    "#333638",
    '<text x="12" y="17" text-anchor="middle" fill="currentColor" font-size="14" font-weight="800">A</text>',
  ],
};
const paths = {
  compass:
    '<circle cx="12" cy="12" r="8.5"/><path d="m15.8 8.2-2.5 5.1-5.1 2.5 2.5-5.1z"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  range: '<path d="M3 17v-5m18 5v-5M3 14h18m-9-7v12"/>',
  book: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  activity: '<path d="M2 13h5l3-7 4 12 3-6h5"/>',
  plug: '<path d="M9 3v5m6-5v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5"/>',
};
document
  .querySelectorAll("[data-icon]")
  .forEach(
    (el) =>
      (el.innerHTML =
        '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' +
        paths[el.dataset.icon] +
        "</svg>"),
  );
function coin(s, small = false) {
  const [color, bg, path] = marks[s];
  return (
    '<span class="coin ' +
    (small ? "sm" : "") +
    '" style="--token:' +
    color +
    ";--tint:" +
    bg +
    '"><svg viewBox="0 0 24 24" aria-hidden="true">' +
    path +
    "</svg></span>"
  );
}
function mode(q) {
  if (!q) return "Waiting";
  const age = now() - q.time;
  if (q.mode === "close") return "Last close";
  if (q.mode === "live" && age <= 30) return "Live";
  if (q.mode === "stream" && age <= 90) return "Streaming";
  if (q.mode === "delayed" || (q.mode === "stream" && age <= 1800))
    return "Delayed";
  return "Snapshot";
}
function mood(n) {
  return Number.isFinite(n) ? (n >= 0 ? "pos" : "neg") : "";
}
function spark(s) {
  const bs = history.get(s)?.bars?.slice(-24) || [];
  if (bs.length < 2) return "";
  const cs = bs.map((b) => b.close),
    min = Math.min(...cs),
    max = Math.max(...cs),
    pts = cs
      .map(
        (v, i) =>
          ((i * 84) / (cs.length - 1)).toFixed(1) +
          "," +
          (max === min ? 13 : 26 - ((v - min) / (max - min)) * 22).toFixed(1),
      )
      .join(" ");
  return (
    '<svg class="mini ' +
    mood(cs.at(-1) - cs[0]) +
    '" viewBox="0 0 86 30" aria-label="Trend over ' +
    bs.length +
    ' completed daily closes"><polyline points="' +
    pts +
    '" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/></svg>'
  );
}
function initLists() {
  $("pulse").innerHTML = benchmarks
    .map(
      (s) =>
        '<button class="tile" data-pick="' +
        s +
        '" aria-label="Select ' +
        shortNames[s] +
        '"><span class="tile-title">' +
        s +
        '<span class="tile-name">' +
        shortNames[s] +
        '</span></span><span class="tile-bottom"><span class="tile-num" id="tile-price-' +
        s +
        '">—</span><span id="spark-' +
        s +
        '"></span></span><span id="tile-change-' +
        s +
        '" class="move"></span><span id="tile-stamp-' +
        s +
        '" class="tile-stamp"></span></button>',
    )
    .join("");
  $("asset-select").innerHTML = INSTRUMENTS.map(
    (m) => '<option value="' + m.symbol + '">' + m.symbol + "</option>",
  ).join("");
  renderRows();
}
function renderRows() {
  const focus = document.activeElement?.dataset?.pick;
  const list = INSTRUMENTS.filter(
    (m) =>
      filter === "all" ||
      (filter === "crypto" ? m.type === "crypto" : m.type !== "crypto"),
  );
  $("watchlist").innerHTML = list
    .map(
      (m) =>
        '<button class="asset-row table-row" data-pick="' +
        m.symbol +
        '" aria-label="View ' +
        shortNames[m.symbol] +
        '"><span class="asset-id">' +
        coin(m.symbol, true) +
        "<span><strong>" +
        m.symbol +
        "</strong><small>" +
        shortNames[m.symbol] +
        '</small></span></span><span class="asset-val" id="row-price-' +
        m.symbol +
        '">—</span><span class="move" id="row-change-' +
        m.symbol +
        '"></span></button>',
    )
    .join("");
  updateNumbers();
  if (focus)
    $("watchlist")
      .querySelector('[data-pick="' + focus + '"]')
      ?.focus({ preventScroll: true });
}
function updateNumbers() {
  for (const s of symbols) {
    const q = quote.get(s),
      changes = sign(q?.changePct);
    for (const prefix of ["row", "tile"]) {
      const p = $(prefix + "-price-" + s),
        c = $(prefix + "-change-" + s);
      if (p) {
        p.textContent = money(q?.price);
        p.title = q ? stamp(q.time) : "";
      }
      if (c) {
        c.textContent = changes;
        c.className = "move " + mood(q?.changePct);
        c.title = q?.basis || "";
      }
    }
    if ($("tile-stamp-" + s)) $("tile-stamp-" + s).textContent = mode(q);
    const row = $("row-price-" + s)?.closest("button");
    if (row) {
      row.classList.toggle("selected", selected === s);
      row.title = q ? mode(q) + " · " + stamp(q.time) : "";
      row.setAttribute("aria-pressed", String(selected === s));
    }
  }
  document
    .querySelectorAll(".tile")
    .forEach((e) =>
      e.setAttribute("aria-pressed", String(e.dataset.pick === selected)),
    );
  const q = quote.get(selected);
  $("asset-price").textContent = money(q?.price);
  $("asset-change").textContent = q
    ? sign(q.changePct) + " " + (q.basis || "")
    : "";
  $("asset-change").className = "move " + mood(q?.changePct);
  $("quote-stamp").textContent = q
    ? [mode(q), q.source, stamp(q.time)].join(" · ")
    : "Waiting for a timestamped quote…";
  if (view === "feeds") renderSources();
}
function paintNumbers() {
  if (!raf)
    raf = requestAnimationFrame(() => {
      raf = 0;
      updateNumbers();
      if (
        view === "overview" &&
        period === "TAPE" &&
        performance.now() - lastTapeRedraw > 900
      ) {
        lastTapeRedraw = performance.now();
        renderChart();
      }
    });
}
function onQuote(q) {
  if (
    !bySymbol.has(q.symbol) ||
    !Number.isFinite(q.price) ||
    q.price <= 0 ||
    !Number.isFinite(q.time) ||
    q.time > now() + 90
  )
    return;
  const prev = quote.get(q.symbol);
  if (prev && q.time < prev.time) return;
  if (
    prev &&
    q.time === prev.time &&
    prev.source === "Finnhub" &&
    q.source !== "Finnhub" &&
    now() - q.time < 30
  )
    return;
  if (q.changePct === null && equities.includes(q.symbol)) {
    const bs = history.get(q.symbol)?.bars || [],
      tradeDate = date(q.time, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    const prior = [...bs]
      .reverse()
      .find(
        (b) =>
          new Date(b.time * 1000).toLocaleDateString("en-US", {
            timeZone: "UTC",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }) !== tradeDate && b.time < q.time,
      );
    if (prior)
      q = {
        ...q,
        changePct: 100 * (q.price / prior.close - 1),
        basis: "vs prior close",
      };
  }
  quote.set(q.symbol, q);
  if (
    q.mode !== "close" &&
    now() - q.time < 1800 &&
    (!prev || q.time !== prev.time || q.price !== prev.price)
  ) {
    const arr = ticks.get(q.symbol) || [];
    const pt = {
      time: q.time,
      close: q.price,
      high: q.price,
      low: q.price,
      open: q.price,
    };
    if (arr.at(-1)?.time === q.time) arr[arr.length - 1] = pt;
    else arr.push(pt);
    if (arr.length > 480) arr.shift();
    ticks.set(q.symbol, arr);
  }
  paintNumbers();
}
function renderChart() {
  chartOff();
  const el = $("chart"),
    h = history.get(selected),
    tape = period === "TAPE";
  const bars = tape ? ticks.get(selected) || [] : h?.bars || [];
  const caption = tape
    ? "Observed ticks since opening this page · ET"
    : h
      ? "Completed daily bars · " +
        h.source +
        " · through " +
        dayLabel(h.bars.at(-1).time)
      : "Completed daily bars";
  $("chart-caption").textContent = caption;
  $("readout").textContent = "";
  chartOff =
    drawChart(el, bars, {
      type: tape ? "line" : style,
      period,
      symbol: selected,
      levels:
        showLevels && !tape
          ? [
              {
                price: stats.get(selected)?.entry,
                label: "Trigger",
                color: "#ffbd5a",
              },
              {
                price: stats.get(selected)?.stop,
                label: "Exit after entry",
                color: "#ef9386",
              },
            ]
          : [],
      onHover: (b) => {
        $("readout").textContent = b
          ? (tape
              ? date(b.time, {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })
              : dayLabel(b.time)) +
            " · " +
            money(b.close)
          : "";
      },
    }) || (() => {});
  setButtons();
}
function setButtons() {
  $("show-levels").setAttribute(
    "aria-pressed",
    String(showLevels && period !== "TAPE"),
  );
  $("show-levels").classList.toggle("active", showLevels && period !== "TAPE");
  $("show-levels").disabled = period === "TAPE";
  for (const [k, v] of [
    ["period", period],
    ["style", period === "TAPE" ? "line" : style],
    ["filter", filter],
  ])
    document.querySelectorAll("[data-" + k + "]").forEach((b) => {
      const on = b.dataset[k] === v;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
      if (k === "style") b.disabled = period === "TAPE";
    });
}
function level(label, value, cl = "") {
  return (
    '<div class="level"><span><i class="tick ' +
    cl +
    '"></i>' +
    label +
    "</span><b>" +
    value +
    "</b></div>"
  );
}
function renderGuide() {
  const a = stats.get(selected);
  $("guide-symbol").textContent = selected + " / USD";
  if (!a?.ready) {
    $("guide-body").innerHTML =
      '<p class="guide-text">' +
      (a
        ? "Too few completed daily candles for a trade plan."
        : "Waiting for completed daily candles.") +
      "</p>";
    return;
  }
  const stop = a.stop != null ? a.stop : a.support;
  const metrics = Number.isFinite(a.rewardRisk)
    ? " The historical target offers " +
      a.rewardRisk.toFixed(1) +
      " times the planned downside from the entry."
    : "";
  $("guide-body").innerHTML =
    '<div class="decision-label"><i class="swatch"></i>' +
    esc(a.stance) +
    " · 20-session breakout" +
    "</div><h3>" +
    esc(a.summary) +
    '</h3><p class="guide-text">' +
    esc(a.reason) +
    '</p><div class="levels">' +
    level(
      a.entry ? "Watch for a close above" : "Prior ceiling",
      money(a.entry ?? a.resistance),
    ) +
    level(
      a.stop ? "Exit review after entry" : "Broken support",
      money(stop),
      "lower",
    ) +
    level(
      "Potential target",
      Number.isFinite(a.target) ? money(a.target) : "Open",
      "upper",
    ) +
    "</div><details><summary>Trading rules and timing</summary><p>" +
    esc(a.entryRule) +
    " " +
    esc(a.stopRule) +
    " " +
    esc(a.targetRule) +
    esc(metrics) +
    "</p><p>" +
    esc(a.execution) +
    " Calculated from the " +
    dayLabel(a.asOf) +
    " candle.</p></details>";
  const idea = brief?.ideas.find((i) => i.symbol === selected);
  if (idea) {
    const aside = document.createElement("aside");
    aside.className = "research-note";
    aside.innerHTML =
      '<div class="asset-label">From the ' +
      esc(
        date(Date.parse(brief.asOf) / 1000, { month: "short", day: "numeric" }),
      ) +
      " brief</div><strong>" +
      esc(idea.action) +
      "</strong><p>" +
      esc(idea.trigger) +
      '</p><a class="text-link" href="#brief">Read the full call</a>';
    $("guide-body").append(aside);
  }
}
function renderRisk() {
  const r = stats.get(selected)?.range,
    v = $("amount").valueAsNumber,
    valid = Number.isFinite(v) && v >= 0.01 && v <= 1e9;
  const unit =
    bySymbol.get(selected).type === "crypto" ? "days" : "trading sessions";
  if (!r || !valid) {
    $("risk-result").textContent = valid
      ? "More price history is needed for an estimate."
      : "Enter an amount between $0.01 and $1 billion.";
    $("risk-method").textContent =
      "The range uses five completed daily price changes.";
    return;
  }
  const low = v * (1 + r.lowPct / 100),
    high = v * (1 + r.highPct / 100);
  $("risk-result").innerHTML =
    '<div class="small-note">' +
    esc(selected) +
    " · historical outcomes over 5 " +
    unit +
    '</div><div class="range-prices"><span>' +
    money(low) +
    "</span><span>" +
    money(high) +
    '</span></div><div class="range-line" aria-hidden="true"></div><div class="range-labels"><span>10th percentile · ' +
    sign(r.lowPct) +
    "</span><span>90th · " +
    sign(r.highPct) +
    '</span></div><p class="guide-text" style="margin-top:12px">The middle 80% of historical five-session outcomes fell in this range for a ' +
    money(v) +
    " investment. Losses can exceed the lower figure.</p>";
  $("risk-method").textContent =
    "Computed from " +
    r.n +
    " overlapping five-session returns in " +
    r.lookback +
    " completed daily closes. These observations share days. A geometric Brownian model with zero expected price drift and " +
    r.volPct.toFixed(2) +
    "% daily volatility gives a comparable ending value of " +
    money((v * r.gbmLow) / stats.get(selected).lastClose) +
    " to " +
    money((v * r.gbmHigh) / stats.get(selected).lastClose) +
    ". Both estimates exclude trading costs.";
}
function choose(s, scroll = false) {
  if (!bySymbol.has(s)) return;
  selected = s;
  const m = bySymbol.get(s);
  $("asset-select").value = s;
  $("asset-icon").innerHTML = coin(s);
  $("asset-name").textContent = m.name;
  $("asset-category").textContent =
    (m.type === "crypto"
      ? "Spot crypto"
      : m.type === "etf"
        ? "Equity ETF"
        : "US stock") +
    " / " +
    s;
  updateNumbers();
  renderGuide();
  renderRisk();
  if (view === "overview") renderChart();
  if (scroll)
    document
      .querySelector(".chart-card")
      .scrollIntoView({
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
        block: "start",
      });
}
function safeLink(x) {
  try {
    const u = new URL(x.url);
    return u.protocol === "https:"
      ? '<a href="' +
          esc(u.href) +
          '" target="_blank" rel="noopener noreferrer">' +
          esc(x.label) +
          " ↗</a>"
      : "";
  } catch {
    return "";
  }
}
const links = (xs) =>
  '<div class="source-links">' + (xs || []).map(safeLink).join("") + "</div>";
function renderBrief() {
  if (!brief) {
    $("brief-body").textContent =
      "The research edition is unavailable. Please try again later.";
    $("brief-preview").textContent = "Research edition unavailable";
    return;
  }
  const dateText = stamp(Date.parse(brief.asOf) / 1000);
  $("brief-preview").textContent = brief.headline;
  $("brief-preview-date").textContent = "Edition · " + dateText;
  const age = (Date.now() - Date.parse(brief.asOf)) / 86400000;
  const dated = age > 2 ? "Archived edition" : "Published edition";
  $("brief-body").innerHTML =
    '<section class="lead-brief"><div class="asset-label">' +
    dated +
    " · " +
    esc(dateText) +
    "</div><h2>" +
    esc(brief.headline) +
    "</h2><p>" +
    esc(brief.summary) +
    "</p>" +
    links(brief.sources) +
    '</section><div class="brief-grid">' +
    brief.ideas
      .map(
        (idea) =>
          '<article class="panel idea-card"><div class="idea-card-top"><h3>' +
          esc(idea.symbol) +
          '</h3><span class="chip">' +
          esc(idea.action) +
          "</span></div><p>" +
          esc(idea.why) +
          "</p>" +
          [
            ["When to act", idea.trigger],
            ["When to exit or abandon", idea.exit],
            ["What could go wrong", idea.risk],
          ]
            .map(([t, c]) => "<h4>" + t + "</h4><p>" + esc(c) + "</p>")
            .join("") +
          links(idea.sources) +
          (bySymbol.has(idea.symbol)
            ? '<button class="outline-button jump-chart" data-jump="' +
              esc(idea.symbol) +
              '">View chart</button>'
            : "") +
          "</article>",
      )
      .join("") +
    "</div>" +
    (brief.community?.length
      ? '<section class="panel community"><h2>Community perspectives</h2>' +
        brief.community
          .map((x) => "<p>" + safeLink(x) + " · " + esc(x.note) + "</p>")
          .join("") +
        "</section>"
      : "");
}
async function pullBrief() {
  let best = brief;
  for (const url of [
    "./brief.json",
    "https://raw.githubusercontent.com/aditya9729/aditya9729.github.io/main/trade/brief.json",
  ]) {
    try {
      const res = await fetch(url, {
        cache: "no-cache",
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) continue;
      const b = await res.json();
      if (
        b?.headline &&
        Array.isArray(b.ideas) &&
        Number.isFinite(Date.parse(b.asOf)) &&
        (!best || Date.parse(b.asOf) >= Date.parse(best.asOf))
      ) {
        best = b;
        brief = b;
        renderBrief();
        renderGuide();
      }
    } catch {}
  }
  if (!best) renderBrief();
}
function renderSources() {
  if (view !== "feeds") return;
  const rows = [
    [
      "Crypto trades",
      feedStates.crypto || "Waiting for Coinbase",
      "Coinbase sends BTC and ETH trades as they arrive. If the stream stalls, the desk requests a timestamped price about every 30 seconds.",
    ],
    [
      "Stock and ETF quotes",
      feedStates.equity || "Connecting",
      "The default Yahoo Finance stream follows provider timestamps. Venue and session affect latency. The optional Finnhub connection uses your plan’s coverage.",
    ],
    [
      "Historical candles",
      feedStates.snapshot || "Checking the market snapshot",
      "The price chart and guide use completed daily candles. U.S. prices follow regular sessions. Crypto candles use UTC days.",
    ],
    [
      "Daily research",
      brief ? stamp(Date.parse(brief.asOf) / 1000) : "Waiting for the edition",
      "The published date belongs to the research call. Price ticks update independently.",
    ],
  ];
  $("source-list").innerHTML = rows
    .map(
      ([h, s, m]) =>
        '<div class="source-row"><div><h3>' +
        esc(h) +
        '</h3><span class="small-note">' +
        esc(s) +
        "</span></div><p>" +
        esc(m) +
        "</p></div>",
    )
    .join("");
}
function route() {
  const key = location.hash.slice(1);
  view = ["brief", "feeds"].includes(key) ? key : "overview";
  document
    .querySelectorAll(".view")
    .forEach((el) => (el.hidden = el.id !== view));
  document.querySelectorAll("[data-view]").forEach((el) => {
    const active = el.dataset.view === view;
    el.classList.toggle("current", active);
    if (active) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
  if (view === "overview") renderChart();
  if (view === "feeds") renderSources();
  window.scrollTo(0, 0);
}
let barsLoading = false;
async function refreshHistory() {
  if (barsLoading) return;
  barsLoading = true;
  try {
    await Promise.all(
      symbols.map(async (s) => {
        try {
          const h = await loadBars(s);
          const old = history.get(s);
          history.set(s, h);
          if (
            !old ||
            h.asOf !== old.asOf ||
            h.bars.length !== old.bars.length
          ) {
            stats.set(s, assess(h.bars));
            if ($("spark-" + s)) $("spark-" + s).innerHTML = spark(s);
            if (s === selected) {
              renderGuide();
              renderRisk();
              if (view === "overview") renderChart();
            }
          }
        } catch {}
      }),
    );
  } finally {
    barsLoading = false;
  }
}
function clockTick() {
  const t = now();
  $("clock").textContent = date(t, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  $("today").textContent = date(t, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  if (Math.floor(t) % 5 === 0) updateNumbers();
}
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const d = btn.dataset;
  if (d.jump) {
    choose(d.jump);
    location.hash = "overview";
  }
  if (d.pick) choose(d.pick, !!btn.closest("#watchlist"));
  if (d.period) {
    period = d.period;
    renderChart();
  }
  if (btn.id === "show-levels") {
    showLevels = !showLevels;
    renderChart();
  }
  if (d.style) {
    style = d.style;
    renderChart();
  }
  if (d.filter) {
    filter = d.filter;
    renderRows();
    setButtons();
  }
});
$("asset-select").addEventListener("change", (e) => choose(e.target.value));
$("amount").addEventListener("input", renderRisk);
window.addEventListener("hashchange", route);
let stopEquity = () => {};
function useEquity(key = "") {
  stopEquity();
  connected = Boolean(key);
  $("disconnect").hidden = !connected;
  $("connect").textContent = connected ? "Replace key" : "Connect";
  stopEquity = streamEquities(
    equities,
    onQuote,
    (s) => {
      feedStates.equity = s;
      $("feed-state").textContent = connected
        ? s
        : "Optional feed disconnected.";
      renderSources();
    },
    key,
  );
}
$("feed-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const field = $("api-key"),
    key = field.value.trim();
  if (!key) {
    field.focus();
    return;
  }
  field.value = "";
  useEquity(key);
});
$("disconnect").addEventListener("click", () => {
  useEquity();
  $("feed-state").textContent = "Optional feed disconnected.";
});
initLists();
choose(selected);
route();
clockTick();
setInterval(clockTick, 1000);
const stopBase = startFeed(symbols, onQuote, (s) => {
  feedStates[s.channel] = s.message;
  renderSources();
});
useEquity();
refreshHistory();
pullBrief();
setInterval(refreshHistory, 300000);
setInterval(pullBrief, 1800000);
window.addEventListener("pagehide", (e) => {
  if (!e.persisted) {
    stopBase();
    stopEquity();
    chartOff();
  }
});
