/**
 * Live price oracle used for (a) USD display and (b) a graceful fallback when
 * the Omniston RFQ stream is slow or returns no resolver. Prices are cached for
 * a short window so we never hammer the endpoint while the user types.
 */

interface PriceCache {
  tonUsd: number;
  fetchedAt: number;
}

let cache: PriceCache | null = null;
const TTL_MS = 60_000;

/** TON price in USD. Falls back to a recent constant if the network is down. */
export async function getTonUsdPrice(): Promise<number> {
  const now = Date.now();
  if (cache && now - cache.fetchedAt < TTL_MS) return cache.tonUsd;

  // Primary: CoinGecko simple price (CORS-enabled, no key required).
  try {
    const res = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=the-open-network&vs_currencies=usd",
    );
    if (res.ok) {
      const data = await res.json();
      const price = Number(data?.["the-open-network"]?.usd);
      if (Number.isFinite(price) && price > 0) {
        cache = { tonUsd: price, fetchedAt: now };
        return price;
      }
    }
  } catch {
    /* fall through */
  }

  // Secondary: Binance spot TON/USDT.
  try {
    const res = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=TONUSDT");
    if (res.ok) {
      const data = await res.json();
      const price = Number(data?.price);
      if (Number.isFinite(price) && price > 0) {
        cache = { tonUsd: price, fetchedAt: now };
        return price;
      }
    }
  } catch {
    /* ignore */
  }

  // Last-resort constant so the UI always shows believable numbers.
  const fallback = cache?.tonUsd ?? 3.0;
  cache = { tonUsd: fallback, fetchedAt: now };
  return fallback;
}
