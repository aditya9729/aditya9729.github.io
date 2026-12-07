/** Public USD market data. Times are Unix seconds from the source, never fetch times. */
export const INSTRUMENTS = [
  {
    symbol: "SPY",
    name: "SPDR S&P 500 ETF Trust",
    type: "etf",
    venue: "NYSE Arca",
    tvSymbol: "AMEX:SPY",
  },
  {
    symbol: "QQQ",
    name: "Invesco QQQ Trust",
    type: "etf",
    venue: "Nasdaq",
    tvSymbol: "NASDAQ:QQQ",
  },
  {
    symbol: "NVDA",
    name: "NVIDIA",
    type: "stock",
    venue: "Nasdaq",
    tvSymbol: "NASDAQ:NVDA",
  },
  {
    symbol: "AAPL",
    name: "Apple",
    type: "stock",
    venue: "Nasdaq",
    tvSymbol: "NASDAQ:AAPL",
  },
  {
    symbol: "MSFT",
    name: "Microsoft",
    type: "stock",
    venue: "Nasdaq",
    tvSymbol: "NASDAQ:MSFT",
  },
  {
    symbol: "BTC",
    name: "Bitcoin",
    type: "crypto",
    venue: "Coinbase",
    tvSymbol: "COINBASE:BTCUSD",
  },
  {
    symbol: "ETH",
    name: "Ethereum",
    type: "crypto",
    venue: "Coinbase",
    tvSymbol: "COINBASE:ETHUSD",
  },
];

const instruments = new Map(INSTRUMENTS.map((item) => [item.symbol, item]));
const coinbase = "https://api.exchange.coinbase.com/products/";
const snapshotUrl = new URL("./data.json", import.meta.url);
const upstreamSnapshot =
  "https://raw.githubusercontent.com/aditya9729/aditya9729.github.io/main/trade/data.json";
const sec = () => Math.floor(Date.now() / 1000);
const day = 86400;
const change = (price, base) =>
  Number.isFinite(base) && base > 0 ? (price / base - 1) * 100 : null;
const finite = (value) => typeof value === "number" && Number.isFinite(value);
let snapshot,
  reading,
  rawReading,
  lastRead = 0;

async function readJson(url, cache = "no-store") {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const result = await fetch(url, {
      cache,
      signal: controller.signal,
      credentials: "omit",
    });
    if (!result.ok) throw new Error("Market data HTTP " + result.status);
    return await result.json();
  } finally {
    clearTimeout(timeout);
  }
}

function rememberSnapshot(data) {
  if (
    data?.version !== 1 ||
    !data.instruments ||
    !finite(data.retrievedAt) ||
    data.retrievedAt < 1 ||
    data.retrievedAt > sec() + 120
  )
    throw new Error("Invalid market snapshot");
  if (snapshot && data.retrievedAt <= snapshot.retrievedAt) return snapshot;
  // A partially failed source refresh must never replace a newer quote or bar set.
  const previous = snapshot?.instruments || {};
  const merged = { ...previous };
  for (const [symbol, next] of Object.entries(data.instruments)) {
    if (
      !instruments.has(symbol) ||
      !Array.isArray(next?.bars) ||
      !next.bars.length ||
      !finite(next.asOf) ||
      !finite(next.quote?.time) ||
      next.quote.symbol !== symbol
    )
      continue;
    const old = previous[symbol];
    const bars = old && old.asOf > next.asOf ? old : next;
    const quote =
      old && old.quote.time > next.quote.time ? old.quote : next.quote;
    merged[symbol] = { ...bars, quote };
  }
  if (!Object.keys(merged).length) throw new Error("Missing instrument data");
  snapshot = { ...data, instruments: merged };
  return snapshot;
}

function getSnapshot(refresh = false) {
  if (!refresh && snapshot && sec() - lastRead < 280)
    return Promise.resolve(snapshot);
  if (!reading) {
    reading = readJson(snapshotUrl, "no-cache")
      .then((data) => {
        const remembered = rememberSnapshot(data);
        lastRead = sec();
        return remembered;
      })
      .catch((error) => {
        if (snapshot) return snapshot;
        throw error;
      })
      .finally(() => {
        reading = undefined;
      });
  }
  return reading;
}

// Scheduled GitHub Actions commits can update the branch without initiating a Pages build.
// Always paint the bundled document first, then read the same repository's public branch.
function getPublishedSnapshot() {
  if (!rawReading) {
    rawReading = readJson(upstreamSnapshot, "no-cache")
      .then(rememberSnapshot)
      .finally(() => {
        rawReading = undefined;
      });
  }
  return rawReading;
}

function unpack(rows) {
  return rows
    .map(([time, open, high, low, close, volume]) => ({
      time,
      open,
      high,
      low,
      close,
      volume,
    }))
    .filter(
      (b) =>
        Object.values(b).every(finite) &&
        b.time > 0 &&
        b.time <= sec() &&
        b.low > 0 &&
        b.low <= Math.min(b.open, b.close) &&
        b.high >= Math.max(b.open, b.close) &&
        b.volume >= 0,
    )
    .sort((a, b) => a.time - b.time);
}

async function snapshotHistory(symbol) {
  const data = (await getSnapshot()).instruments[symbol];
  if (!data) throw new Error("History unavailable for " + symbol);
  const bars = unpack(data.bars);
  if (!bars.length) throw new Error("No completed candles");
  return { bars, source: data.source, asOf: data.asOf };
}

const dailyCrypto = new Map();

async function currentCryptoHistory(symbol, lastComplete) {
  const cached = dailyCrypto.get(symbol);
  if (cached && cached.bars.at(-1).time === lastComplete) return cached;
  const source = "Coinbase Exchange";
  const rows = await readJson(
    coinbase + symbol + "-USD/candles?granularity=86400",
  );
  const bars = unpack(
    rows.map((b) => [b[0], b[3], b[2], b[1], b[4], b[5]]),
  ).filter((b) => b.time <= lastComplete);
  if (bars.length < 2) throw new Error("No usable completed Coinbase candles");
  const result = { bars, source, asOf: bars.at(-1).time + day };
  dailyCrypto.set(symbol, result);
  return result;
}

export async function loadBars(symbol) {
  if (!instruments.has(symbol))
    throw new Error("Unknown instrument: " + symbol);
  if (instruments.get(symbol).type !== "crypto") return snapshotHistory(symbol);
  const lastComplete = Math.floor(sec() / day) * day - day;
  let stored;
  try {
    stored = await snapshotHistory(symbol);
  } catch {
    /* Exchange can serve independently. */
  }
  if (stored && stored.bars.at(-1).time === lastComplete) return stored;
  try {
    const fresh = await currentCryptoHistory(symbol, lastComplete);
    return stored && fresh.asOf < stored.asOf ? stored : fresh;
  } catch (error) {
    if (stored) return stored;
    throw error;
  }
}

/**
 * A quote has {symbol,price,time,changePct,source,mode,basis}. changePct is null
 * if its reference was unavailable; mode is live, close or snapshot. Connection
 * notifications have {channel,state,message}. A connection never implies a new mark.
 */
export function startFeed(symbols, onQuote, onStatus = () => {}) {
  const selected = new Set(symbols.filter((s) => instruments.has(s)));
  const crypto = [...selected].filter(
    (s) => instruments.get(s).type === "crypto",
  );
  const productIds = crypto.map((s) => s + "-USD");
  const lastQuotes = new Map(),
    lastTick = new Map(),
    pending = new Map(),
    states = new Map();
  let stopped = false,
    socket,
    retry,
    attempts = 0,
    messageAt = 0,
    polling = false;

  function status(channel, state, message) {
    if (!stopped && states.get(channel) !== state) {
      states.set(channel, state);
      onStatus({ channel, state, message });
    }
  }

  function emit(q) {
    if (
      stopped ||
      !q ||
      !selected.has(q.symbol) ||
      !finite(q.price) ||
      q.price <= 0 ||
      !finite(q.time) ||
      q.time <= 0 ||
      q.time > sec() + 90
    )
      return;
    const previous = lastQuotes.get(q.symbol);
    if (
      previous &&
      (previous.time > q.time ||
        (previous.time === q.time &&
          previous.mode === "live" &&
          q.mode !== "live" &&
          sec() - q.time <= 30))
    )
      return;
    lastQuotes.set(q.symbol, q);
    onQuote(q);
  }

  function emitBook(book) {
    for (const symbol of selected) emit(book.instruments[symbol]?.quote);
    status("snapshot", "available", "Timestamped market snapshot available");
  }

  async function storedQuotes() {
    try {
      emitBook(await getSnapshot(true));
    } catch {
      /* A raw repository snapshot can serve even if the Pages copy is unavailable. */
    }
    if (stopped) return;
    try {
      emitBook(await getPublishedSnapshot());
    } catch {
      if (!snapshot)
        status("snapshot", "offline", "Market snapshot unavailable");
    }
  }

  async function fallbackQuotes() {
    if (polling || stopped || !crypto.length) return;
    polling = true;
    try {
      await Promise.all(
        crypto
          .filter((s) => sec() - (lastTick.get(s) || 0) > 30)
          .map(async (symbol) => {
            const base = coinbase + symbol + "-USD";
            try {
              const [ticker, stats] = await Promise.all([
                readJson(base + "/ticker"),
                readJson(base + "/stats").catch(() => null),
              ]);
              emit({
                symbol,
                price: Number(ticker.price),
                time: Math.floor(Date.parse(ticker.time) / 1000),
                changePct: change(Number(ticker.price), Number(stats?.open)),
                basis: "rolling 24h",
                source: "Coinbase Exchange",
                mode: "snapshot",
              });
            } catch {
              /* Preserve the last source-timestamped observation. */
            }
          }),
      );
    } finally {
      polling = false;
    }
  }

  function connect() {
    if (stopped || !crypto.length || typeof WebSocket === "undefined") return;
    status("crypto", "connecting", "Connecting to Coinbase");
    function reconnect() {
      if (stopped) return;
      status("crypto", "reconnecting", "Reconnecting to Coinbase");
      clearTimeout(retry);
      retry = setTimeout(
        connect,
        Math.min(60000, 1500 * 2 ** Math.min(6, attempts++)) +
          Math.random() * 700,
      );
    }
    try {
      socket = new WebSocket("wss://ws-feed.exchange.coinbase.com");
    } catch {
      reconnect();
      return;
    }
    messageAt = sec();
    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: "subscribe",
          product_ids: productIds,
          channels: ["ticker", "heartbeat"],
        }),
      );
    };
    socket.onmessage = (event) => {
      if (stopped) return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      messageAt = sec();
      if (data.type === "error") {
        socket.close();
        return;
      }
      if (data.type !== "ticker" || !productIds.includes(data.product_id))
        return;
      const symbol = data.product_id.split("-")[0],
        price = Number(data.price);
      const time = Math.floor(Date.parse(data.time) / 1000);
      if (
        !finite(time) ||
        !finite(price) ||
        price <= 0 ||
        time <= 0 ||
        time > sec() + 90
      )
        return;
      const mode = sec() - time <= 30 ? "live" : "snapshot";
      if (mode === "live") {
        lastTick.set(symbol, time);
        attempts = 0;
        status("crypto", "live", "Coinbase streaming");
      }
      const mark = {
        symbol,
        price,
        time,
        changePct: change(price, Number(data.open_24h)),
        basis: "rolling 24h",
        source: "Coinbase Exchange",
        mode,
      };
      if (!pending.has(symbol) || pending.get(symbol).time <= time)
        pending.set(symbol, mark);
    };
    socket.onerror = () => socket.close();
    socket.onclose = reconnect;
  }

  // Coalesce busy instruments to at most one paint per second.
  const paint = setInterval(() => {
    for (const q of pending.values()) emit(q);
    pending.clear();
    for (const q of lastQuotes.values()) {
      if (q.mode === "live" && sec() - q.time > 30)
        emit({ ...q, mode: "snapshot" });
    }
    if (socket && socket.readyState <= 1 && sec() - messageAt > 35)
      socket.close();
    if (
      crypto.length &&
      states.get("crypto") === "live" &&
      crypto.every((s) => sec() - (lastTick.get(s) || 0) > 30)
    ) {
      status("crypto", "stale", "Waiting for a fresh Coinbase trade");
    }
  }, 1000);
  storedQuotes();
  connect();
  fallbackQuotes();
  const poll = setInterval(fallbackQuotes, 30000);
  const snapshotPoll = setInterval(storedQuotes, 300000);
  const onVisible = () => {
    if (!document.hidden) {
      storedQuotes();
      fallbackQuotes();
    }
  };
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    clearInterval(paint);
    clearInterval(poll);
    clearInterval(snapshotPoll);
    clearTimeout(retry);
    if (typeof document !== "undefined")
      document.removeEventListener("visibilitychange", onVisible);
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  };
}
