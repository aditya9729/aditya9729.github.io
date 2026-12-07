// Yahoo's version 2 stream wraps PricingData protobufs in base64 JSON.
// Schema: https://github.com/ranaroussi/yfinance/blob/main/yfinance/pricing.proto
// Trade fields: https://finnhub.io/docs/api/websocket-trades
const YAHOO = "wss://streamer.finance.yahoo.com/?version=2";
const FINNHUB = "wss://ws.finnhub.io";
const decoder = new TextDecoder();
const MAX_DELAY_SEC = 30 * 60;

function yahooTick(encoded) {
  if (typeof encoded !== "string" || !encoded.length || encoded.length > 16384)
    return null;
  const bytes = Uint8Array.from(atob(encoded), (character) =>
    character.charCodeAt(0),
  );
  const view = new DataView(bytes.buffer);
  let cursor = 0;
  function take(length) {
    if (
      !Number.isSafeInteger(length) ||
      length < 0 ||
      length > bytes.length - cursor
    )
      throw Error();
    const offset = cursor;
    cursor += length;
    return offset;
  }
  function varint() {
    let value = 0n;
    for (let shift = 0; shift < 70; shift += 7) {
      const byte = bytes[take(1)];
      if (shift === 63 && byte > 1) throw Error();
      value |= BigInt(byte & 127) << BigInt(shift);
      if (byte < 128) return value;
    }
    throw Error();
  }
  const quote = { changePct: null };
  while (cursor < bytes.length) {
    const tag = varint();
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (!field || field > 536870911) return null;
    switch (wire) {
      case 0: {
        const value = varint();
        if (field === 3) quote.millis = Number((value >> 1n) ^ -(value & 1n));
        break;
      }
      case 1:
        take(8);
        break;
      case 2: {
        const length = Number(varint());
        const start = take(length);
        if (field === 1)
          quote.symbol = decoder.decode(bytes.subarray(start, start + length));
        break;
      }
      case 5: {
        const value = view.getFloat32(take(4), true);
        if (field === 2) quote.price = value;
        if (field === 8 && Number.isFinite(value)) quote.changePct = value;
        break;
      }
      default:
        return null;
    }
  }
  return quote;
}

/** Stream requested equities and return a synchronous disposer. The optional
 * Finnhub token stays in memory and is sent only to Finnhub's direct endpoint.
 */
export function streamEquities(symbols, onQuote, onStatus, token = "") {
  const allowed = new Set(
    symbols.filter(
      (symbol) =>
        typeof symbol === "string" && /^[A-Z0-9.^=-]{1,16}$/.test(symbol),
    ),
  );
  const key = typeof token === "string" ? token.trim() : "";
  const source = key ? "Finnhub" : "Yahoo Finance";
  const pending = new Map();
  const latest = new Map();
  let socket,
    retry,
    heartbeat,
    handshake,
    flush,
    status = "";
  let disposed = false,
    terminal = false,
    failures = 0;
  function announce(message) {
    if (!disposed && message !== status) {
      status = message;
      onStatus?.(message);
    }
  }
  function flushQuotes() {
    flush = undefined;
    const values = [...pending.values()];
    pending.clear();
    for (const value of values) if (!disposed) onQuote(value);
  }
  function enqueue(raw) {
    if (
      !raw ||
      !allowed.has(raw.symbol) ||
      !(Number.isFinite(raw.price) && raw.price > 0)
    )
      return;
    const now = Date.now();
    // Both protocols use exchange timestamps in milliseconds. Reject wrongly
    // scaled, future and very old packets instead of assigning reception time.
    if (
      !Number.isSafeInteger(raw.millis) ||
      raw.millis > now + 30000 ||
      raw.millis < now - 14 * 86400000
    )
      return;
    const prior = latest.get(raw.symbol);
    if (
      prior &&
      (prior.millis > raw.millis ||
        (prior.millis === raw.millis &&
          prior.price === raw.price &&
          prior.changePct === raw.changePct))
    )
      return;
    latest.set(raw.symbol, raw);
    const age = Math.max(0, (now - raw.millis) / 1000);
    const mode =
      age > (key ? 120 : MAX_DELAY_SEC) ? "snapshot" : key ? "live" : "stream";
    const quote = {
      symbol: raw.symbol,
      price: raw.price,
      time: Math.floor(raw.millis / 1000),
      changePct: raw.changePct,
      source,
      mode,
      basis: key ? "Last trade" : "Yahoo session change",
    };
    pending.set(raw.symbol, quote);
    failures = 0;
    announce(
      source +
        (key
          ? " trades connected"
          : " quotes connected · exchange delays vary"),
    );
    if (flush === undefined) flush = setTimeout(flushQuotes, 180);
  }
  function stopTimers() {
    clearInterval(heartbeat);
    clearTimeout(handshake);
  }
  function reconnect() {
    if (disposed || terminal) return;
    failures++;
    if (key && failures >= 3) {
      terminal = true;
      announce(
        "Finnhub did not return trades on repeated connections. Check your key or switch to Yahoo.",
      );
      return;
    }
    const delay =
      Math.min(60000, 1000 * 2 ** Math.min(failures - 1, 6)) +
      Math.random() * 600;
    announce(source + " disconnected · retrying");
    retry = setTimeout(connect, delay);
  }
  function failKey(connection) {
    terminal = true;
    announce(
      "Finnhub rejected access. Check the key and market-data plan or switch to Yahoo.",
    );
    connection.close();
  }
  function connect() {
    if (disposed || terminal) return;
    announce("Connecting to " + source);
    let connection;
    try {
      connection = new WebSocket(
        key ? FINNHUB + "?token=" + encodeURIComponent(key) : YAHOO,
      );
    } catch {
      reconnect();
      return;
    }
    socket = connection;
    handshake = setTimeout(() => {
      if (connection.readyState < 2) connection.close();
    }, 12000);
    function subscribe() {
      if (connection.readyState !== 1 || disposed || terminal) return;
      if (key) {
        for (const symbol of allowed)
          connection.send(JSON.stringify({ type: "subscribe", symbol }));
      } else {
        connection.send(JSON.stringify({ subscribe: [...allowed] }));
      }
    }
    connection.onopen = () => {
      if (disposed || terminal || socket !== connection) return;
      clearTimeout(handshake);
      announce(source + " connected · waiting for a quote");
      subscribe();
      if (!key) heartbeat = setInterval(subscribe, 15000);
    };
    connection.onmessage = (event) => {
      if (
        disposed ||
        terminal ||
        socket !== connection ||
        typeof event.data !== "string" ||
        event.data.length > 1048576
      )
        return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!message || typeof message !== "object") return;
      if (key) {
        if (message.type === "error") {
          // Avoid echoing vendor errors, which may contain credentials.
          const details = String(
            message.msg || message.message || message.error || "",
          );
          if (
            !details ||
            /access|permission|auth|token|key|limit|too many|forbidden|entitle|401|403|plan/i.test(
              details,
            )
          )
            failKey(connection);
          else
            announce(
              "Finnhub rejected a subscription. Check instrument coverage.",
            );
          return;
        }
        if (message.type !== "trade" || !Array.isArray(message.data)) return;
        for (const trade of message.data)
          if (trade) {
            enqueue({
              symbol: trade.s,
              price: trade.p,
              millis: trade.t,
              changePct: null,
            });
          }
        return;
      }
      let quote;
      try {
        quote = yahooTick(message.message);
      } catch {
        return;
      }
      enqueue(quote);
    };
    connection.onclose = (event) => {
      if (socket !== connection) return;
      stopTimers();
      socket = undefined;
      if (disposed || terminal) return;
      if (key && [1008, 4001, 4003, 4401, 4403].includes(event.code)) {
        terminal = true;
        announce(
          "Finnhub rejected access. Check the key and market-data plan or switch to Yahoo.",
        );
        return;
      }
      reconnect();
    };
  }
  if (allowed.size && typeof WebSocket === "function") connect();
  else if (allowed.size)
    announce("Equity streaming is unavailable in this browser.");
  return () => {
    disposed = true;
    stopTimers();
    clearTimeout(retry);
    clearTimeout(flush);
    pending.clear();
    latest.clear();
    if (socket && socket.readyState < 2) socket.close();
    socket = undefined;
  };
}
