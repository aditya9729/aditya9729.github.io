"""Refresh the dashboard's USD daily bars and market snapshots. Python 3.9+."""
import concurrent.futures
import datetime as dt
import json
import math
import os
from pathlib import Path
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

DEST = Path(__file__).resolve().with_name("data.json")
NY = ZoneInfo("America/New_York")
UTC = dt.timezone.utc
STOCKS = ("SPY", "QQQ", "NVDA", "AAPL", "MSFT")
CRYPTO = ("BTC", "ETH")
DAY = 86400
NOW = int(time.time())
HTTP_HEADERS = {
    "Accept": "application/json",
    "User-Agent": "Mozilla/5.0 (compatible; PersonalMarketDashboard/1.0)",
}


def fetch_json(url):
    request = urllib.request.Request(url, headers=HTTP_HEADERS)
    with urllib.request.urlopen(request, timeout=12) as response:
        return json.load(response)


def valid_bar(row):
    if len(row) != 6 or not all(isinstance(x, (int, float)) and math.isfinite(x) for x in row):
        return False
    timestamp, opening, high, low, close, vol = row
    return (0 < timestamp <= NOW and 0 < low <= min(opening, close)
            and high >= max(opening, close) and vol >= 0)


def pack(rows):
    bars = {int(b[0]): [int(b[0]), *(round(value, 5) for value in b[1:])] for b in rows if valid_bar(b)}
    if len(bars) < 30:
        raise ValueError("Insufficient usable daily bars")
    return [bars[key] for key in sorted(bars)[-260:]]


def percent(price, base):
    return round((price / base - 1) * 100, 5) if base and base > 0 else None


def equity(symbol):
    query = urllib.parse.urlencode({"interval": "1d", "range": "1y"})
    path = "/v8/finance/chart/" + symbol + "?" + query
    for host in ("query1", "query2"):
        try:
            chart = fetch_json(f"https://{host}.finance.yahoo.com{path}")["chart"]["result"][0]
            break
        except Exception:
            if host == "query2":
                raise
    meta = chart["meta"]
    if meta["symbol"] != symbol or meta.get("currency") != "USD":
        raise ValueError("Unexpected instrument or currency")
    session = meta.get("currentTradingPeriod", {}).get("regular", {})
    opens, ends = session.get("start", 0), session.get("end", 0)
    # A source daily bar carries the session date. Today's bar may still be forming.
    today = dt.datetime.fromtimestamp(NOW, NY).date()
    session_today = dt.datetime.fromtimestamp(opens, NY).date() == today
    is_complete = session_today and NOW >= ends + 60
    fields = chart["indicators"]["quote"][0]
    rows = zip(chart["timestamp"], *(fields[key] for key in ("open", "high", "low", "close", "volume")))
    bars = pack([r for r in rows if dt.datetime.fromtimestamp(r[0], NY).date() < today or is_complete])
    price = float(meta["regularMarketPrice"])
    quote_time = int(meta["regularMarketTime"])
    if not math.isfinite(price) or price <= 0 or quote_time <= 0 or quote_time > NOW + 90:
        raise ValueError("Invalid price or source timestamp")
    last_date = dt.datetime.fromtimestamp(bars[-1][0], NY).date()
    quote_date = dt.datetime.fromtimestamp(quote_time, NY).date()
    # Infer close only when the last regular-session mark agrees with the completed daily bar.
    if quote_date < last_date:
        raise ValueError("Quote predates the latest completed bar")
    at_close = quote_date == last_date and abs(price - bars[-1][4]) <= max(0.0051, price * 1e-6)
    if not at_close and quote_date == last_date:
        raise ValueError("Closing mark disagrees with completed daily candle")
    previous = bars[-2][4] if at_close else bars[-1][4]
    return {
        "source": "Yahoo Finance", "asOf": bars[-1][0],
        "bars": bars,
        "quote": {"symbol": symbol, "price": price, "time": quote_time, "changePct": percent(price, previous),
                  "source": "Yahoo Finance", "mode": "close" if at_close else "snapshot",
                  "basis": "vs previous regular close"},
    }


def crypto(symbol):
    product = f"https://api.exchange.coinbase.com/products/{symbol}-USD"
    candles = fetch_json(product + "/candles?granularity=86400")
    # Coinbase returns [bucket start, low, high, open, close, volume].
    rows = [[b[0], b[3], b[2], b[1], b[4], b[5]] for b in candles if b[0]+DAY <= NOW]
    bars = pack(rows)
    try:
        ticker = fetch_json(product + "/ticker")
        stamp = int(dt.datetime.fromisoformat(ticker["time"][:19] + "+00:00").timestamp())
        price = float(ticker["price"])
        if not math.isfinite(price) or price <= 0 or stamp <= 0 or stamp > NOW + 90:
            raise ValueError("Invalid trade")
        try:
            opening = float(fetch_json(product + "/stats")["open"])
        except Exception:
            opening = None
        mark = {"symbol": symbol, "time": stamp, "price": price, "mode": "snapshot",
                "changePct": percent(price, opening), "basis": "rolling 24h"}
    except Exception:
        mark = {"symbol": symbol, "time": int(bars[-1][0]) + DAY, "price": bars[-1][4], "mode": "close",
                "changePct": percent(bars[-1][4], bars[-2][4]), "basis": "vs previous UTC close"}
    mark["source"] = "Coinbase Exchange"
    return {"source": "Coinbase Exchange", "asOf": int(bars[-1][0]) + DAY, "bars": bars, "quote": mark}


def main():
    previous = json.loads(DEST.read_text()) if DEST.exists() else {"instruments": {}}
    results = dict(previous["instruments"])
    failures = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(crypto if s in CRYPTO else equity, s): s for s in (*STOCKS, *CRYPTO)}
        for future in concurrent.futures.as_completed(futures):
            symbol = futures[future]
            try:
                fresh = future.result()
                old = results.get(symbol)
                if old and (old["asOf"] > fresh["asOf"] or old["quote"]["time"] > fresh["quote"]["time"]):
                    raise ValueError("Provider returned older data")
                results[symbol] = fresh
                print(f"{symbol}: {len(fresh['bars'])} completed candles")
            except Exception as exc:
                failures.append(symbol)
                print(f"{symbol}: {exc}. Retaining any prior observation.", file=sys.stderr)
    if len(failures) == len(futures) or any(s not in results for s in futures.values()):
        sys.exit("Cannot publish an updated snapshot")
    if previous["instruments"] != results:
        payload = {"version": 1, "retrievedAt": NOW, "instruments": dict(sorted(results.items()))}
        tmp = DEST.with_name(f".data-{os.getpid()}.tmp")
        try:
            tmp.write_text(json.dumps(payload, separators=(",", ":"), allow_nan=False) + "\n")
            os.replace(tmp, DEST)
        finally:
            tmp.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
