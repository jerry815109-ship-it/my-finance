import { DEFAULT_RATES_TO_TWD, ratesFromBase, toNumber } from './finance-core.js';

const FX_ENDPOINTS = [
  'https://open.er-api.com/v6/latest/TWD',
  'https://open.er-api.com/v6/latest/USD',
];

function yahooSymbol(stock) {
  if (stock.market === 'US') return stock.symbol;
  return `${stock.symbol}.TW`;
}

async function fetchJson(url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: 'omit' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchExchangeRates() {
  const errors = [];
  for (const url of FX_ENDPOINTS) {
    try {
      const data = await fetchJson(url);
      if (data?.result !== 'success' || !data.rates) {
        throw new Error('匯率資料格式不正確');
      }
      const converted = ratesFromBase(data.base_code, data.rates);
      const rates = { ...DEFAULT_RATES_TO_TWD };
      for (const code of Object.keys(DEFAULT_RATES_TO_TWD)) {
        if (toNumber(converted[code]) > 0) rates[code] = converted[code];
      }
      return {
        rates,
        source: 'api',
        provider: url,
        updatedAt: data.time_last_update_utc || new Date().toISOString(),
        fetchedAt: new Date().toISOString(),
      };
    } catch (error) {
      errors.push(`${url}: ${error.message}`);
    }
  }
  const fallback = new Error(`匯率更新失敗，已保留手動或預設匯率。${errors.join('；')}`);
  fallback.errors = errors;
  throw fallback;
}

function parseYahooChart(payload, symbol) {
  const meta = payload?.chart?.result?.[0]?.meta;
  const price = toNumber(meta?.regularMarketPrice);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`${symbol} 沒有可用現價`);
  }
  const ts = toNumber(meta.regularMarketTime);
  return {
    price,
    currency: meta.currency || '',
    priceDate: Number.isFinite(ts) ? new Date(ts * 1000).toISOString() : new Date().toISOString(),
    source: 'yahoo-chart',
    symbol: meta.symbol || symbol,
  };
}

async function fetchYahooQuote(symbol) {
  const path = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const attempts = [
    path,
    `https://proxy.cors.dev/${path}`,
  ];
  let lastError = null;
  for (const url of attempts) {
    try {
      const payload = await fetchJson(url);
      return parseYahooChart(payload, symbol);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('股價查詢失敗');
}

async function fetchTwseClose(symbol) {
  const url = 'https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL';
  const attempts = [url, `https://proxy.cors.dev/${url}`];
  let lastError = null;
  for (const endpoint of attempts) {
    try {
      const rows = await fetchJson(endpoint, 20000);
      const hit = (rows ?? []).find((row) => String(row.Code) === String(symbol));
      const price = toNumber(hit?.ClosingPrice);
      if (!hit || !Number.isFinite(price) || price <= 0) {
        throw new Error(`證交所查無 ${symbol} 收盤價`);
      }
      const roc = String(hit.Date || '');
      let priceDate = new Date().toISOString();
      if (/^\d{7}$/.test(roc)) {
        const year = Number(roc.slice(0, 3)) + 1911;
        priceDate = `${year}-${roc.slice(3, 5)}-${roc.slice(5, 7)}`;
      }
      return {
        price,
        currency: 'TWD',
        priceDate,
        source: 'twse-openapi',
        symbol,
        name: hit.Name,
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('證交所查詢失敗');
}

export async function fetchStockQuote(stock) {
  const errors = [];
  if (stock.market !== 'US') {
    try {
      return await fetchTwseClose(stock.symbol);
    } catch (error) {
      errors.push(error.message);
    }
  }
  try {
    return await fetchYahooQuote(yahooSymbol(stock));
  } catch (error) {
    errors.push(error.message);
  }
  const fallback = new Error(
    `無法自動取得 ${stock.symbol} 參考現價，請改用手動輸入。原因：${errors.join('；')}`,
  );
  fallback.errors = errors;
  throw fallback;
}
