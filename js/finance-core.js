/** Pure financial calculations shared by the browser app and Node tests. */

export const INCOME_CATEGORIES = ['薪資', '獎金', '其他'];
export const EXPENSE_CATEGORIES = ['飲食', '交通', '購物', '娛樂', '居住', '禮物', '其他'];
export const FX_CURRENCIES = ['USD', 'JPY', 'EUR', 'CNY', 'GBP', 'AUD', 'HKD', 'KRW'];

export const DEFAULT_RATES_TO_TWD = {
  USD: 32.5,
  JPY: 0.21,
  EUR: 35.2,
  CNY: 4.5,
  GBP: 41.0,
  AUD: 21.5,
  HKD: 4.16,
  KRW: 0.024,
};

export const OFFICIAL_TEACHER_EMAIL = 'willy117@gmail.com';

export function toNumber(value) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

export function roundMoney(value, digits = 2) {
  const n = toNumber(value);
  if (!Number.isFinite(n)) return NaN;
  const factor = 10 ** digits;
  return Math.round((n + Number.EPSILON) * factor) / factor;
}

export function isPositiveAmount(value) {
  const n = toNumber(value);
  return Number.isFinite(n) && n > 0;
}

export function normalizeEmail(email) {
  return String(email ?? '').trim().toLowerCase();
}

export function formatMoney(value, digits = 2) {
  const n = toNumber(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-TW', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatPercent(value, digits = 2) {
  const n = toNumber(value);
  if (!Number.isFinite(n)) return '—';
  return `${(n * 100).toLocaleString('zh-TW', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

export function monthKey(dateStr) {
  return String(dateStr ?? '').slice(0, 7);
}

export function sumByType(transactions, type) {
  return (transactions ?? [])
    .filter((tx) => tx.type === type)
    .reduce((sum, tx) => sum + (toNumber(tx.amount) || 0), 0);
}

export function summarizeCashflow(transactions) {
  const income = sumByType(transactions, 'income');
  const expense = sumByType(transactions, 'expense');
  return {
    income,
    expense,
    balance: income - expense,
  };
}

export function savingsRate(income, expense) {
  const inc = toNumber(income) || 0;
  const exp = toNumber(expense) || 0;
  if (inc <= 0) return 0;
  return (inc - exp) / inc;
}

export function filterTransactions(transactions, filters = {}) {
  const keyword = String(filters.keyword ?? '').trim().toLowerCase();
  const type = filters.type && filters.type !== 'all' ? filters.type : '';
  const category = filters.category && filters.category !== 'all' ? filters.category : '';
  const month = filters.month && filters.month !== 'all' ? filters.month : '';
  const startDate = filters.startDate || '';
  const endDate = filters.endDate || '';

  return (transactions ?? []).filter((tx) => {
    if (type && tx.type !== type) return false;
    if (category && tx.category !== category) return false;
    if (month && monthKey(tx.date) !== month) return false;
    if (startDate && String(tx.date) < startDate) return false;
    if (endDate && String(tx.date) > endDate) return false;
    if (keyword) {
      const hay = `${tx.name ?? ''} ${tx.category ?? ''} ${tx.note ?? ''}`.toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    return true;
  });
}

export function uniqueMonths(transactions) {
  return [...new Set((transactions ?? []).map((tx) => monthKey(tx.date)).filter(Boolean))].sort();
}

export function expensesByCategory(transactions) {
  const map = {};
  for (const category of EXPENSE_CATEGORIES) map[category] = 0;
  for (const tx of transactions ?? []) {
    if (tx.type !== 'expense') continue;
    const category = EXPENSE_CATEGORIES.includes(tx.category) ? tx.category : '其他';
    map[category] += toNumber(tx.amount) || 0;
  }
  return map;
}

export function monthlyReport(transactions, month = 'all') {
  const scoped = month && month !== 'all'
    ? (transactions ?? []).filter((tx) => monthKey(tx.date) === month)
    : (transactions ?? []);
  const cashflow = summarizeCashflow(scoped);
  return {
    ...cashflow,
    savingsRate: savingsRate(cashflow.income, cashflow.expense),
    byCategory: expensesByCategory(scoped),
    count: scoped.length,
  };
}

export function budgetProgress(spent, budget) {
  const used = toNumber(spent) || 0;
  const limit = toNumber(budget);
  if (!Number.isFinite(limit) || limit <= 0) {
    return { spent: used, budget: 0, ratio: 0, percent: 0, status: 'unset' };
  }
  const ratio = used / limit;
  let status = 'ok';
  if (ratio > 1) status = 'over';
  else if (ratio >= 0.8) status = 'warn';
  return {
    spent: used,
    budget: limit,
    ratio,
    percent: ratio * 100,
    status,
  };
}

export function evaluateBudgets(transactions, budgets = {}, month) {
  const scopedMonth = month && month !== 'all' ? month : null;
  const scoped = scopedMonth
    ? (transactions ?? []).filter((tx) => monthKey(tx.date) === scopedMonth)
    : (transactions ?? []);
  const expenseTotal = sumByType(scoped, 'expense');
  const byCategory = expensesByCategory(scoped);
  const categoryBudgets = budgets.categories ?? {};
  const categories = EXPENSE_CATEGORIES
    .filter((category) => toNumber(categoryBudgets[category]) > 0)
    .map((category) => ({
      category,
      ...budgetProgress(byCategory[category] || 0, categoryBudgets[category]),
    }));

  return {
    month: scopedMonth || 'all',
    total: budgetProgress(expenseTotal, budgets.monthlyTotal),
    categories,
  };
}

export function aggregateLots(lots) {
  const clean = (lots ?? []).map((lot) => ({
    date: lot.date,
    shares: toNumber(lot.shares) || 0,
    price: toNumber(lot.price) || 0,
  }));
  const totalShares = clean.reduce((sum, lot) => sum + lot.shares, 0);
  const totalCost = clean.reduce((sum, lot) => sum + lot.shares * lot.price, 0);
  const averageCost = totalShares > 0 ? totalCost / totalShares : 0;
  return { lots: clean, totalShares, totalCost, averageCost };
}

export function stockMetrics(stock, currentPrice) {
  const agg = aggregateLots(stock?.lots);
  const price = toNumber(currentPrice ?? stock?.currentPrice);
  const hasPrice = Number.isFinite(price) && price >= 0;
  const marketValue = hasPrice ? price * agg.totalShares : 0;
  const unrealizedPnl = hasPrice ? (price - agg.averageCost) * agg.totalShares : 0;
  const returnRate = agg.totalCost > 0 && hasPrice ? unrealizedPnl / agg.totalCost : 0;
  return {
    ...agg,
    currentPrice: hasPrice ? price : null,
    marketValue,
    unrealizedPnl,
    returnRate,
    currency: stock?.market === 'US' ? 'USD' : 'TWD',
  };
}

export function convertToTwd(amount, currency, ratesToTwd) {
  const qty = toNumber(amount) || 0;
  const code = String(currency || 'TWD').toUpperCase();
  if (code === 'TWD') return qty;
  const rate = toNumber(ratesToTwd?.[code]);
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return qty * rate;
}

export function ratesFromBase(baseCode, ratesFromApi) {
  const base = String(baseCode || '').toUpperCase();
  const table = ratesFromApi ?? {};
  const toTwd = {};
  if (base === 'TWD') {
    for (const [code, perTwd] of Object.entries(table)) {
      const n = toNumber(perTwd);
      if (Number.isFinite(n) && n > 0) toTwd[code.toUpperCase()] = 1 / n;
    }
    toTwd.TWD = 1;
    return toTwd;
  }
  const twdPerBase = toNumber(table.TWD);
  if (!Number.isFinite(twdPerBase) || twdPerBase <= 0) return { ...DEFAULT_RATES_TO_TWD };
  if (base === 'USD') toTwd.USD = twdPerBase;
  for (const [code, perBase] of Object.entries(table)) {
    const n = toNumber(perBase);
    if (!Number.isFinite(n) || n <= 0) continue;
    toTwd[code.toUpperCase()] = twdPerBase / n;
  }
  toTwd[base] = twdPerBase;
  toTwd.TWD = 1;
  return toTwd;
}

export function fxHoldingValueTwd(holding, ratesToTwd) {
  const amount = toNumber(holding?.amount) || 0;
  const currency = String(holding?.currency || '').toUpperCase();
  const rate = toNumber(ratesToTwd?.[currency]);
  return {
    currency,
    amount,
    rate: Number.isFinite(rate) ? rate : 0,
    valueTwd: convertToTwd(amount, currency, ratesToTwd),
  };
}

export function summarizeStocks(stocks, ratesToTwd) {
  let twMarketTwd = 0;
  let usMarketUsd = 0;
  let usMarketTwd = 0;
  const rows = (stocks ?? []).map((stock) => {
    const metrics = stockMetrics(stock);
    const marketValueTwd = stock.market === 'US'
      ? convertToTwd(metrics.marketValue, 'USD', ratesToTwd)
      : metrics.marketValue;
    const costTwd = stock.market === 'US'
      ? convertToTwd(metrics.totalCost, 'USD', ratesToTwd)
      : metrics.totalCost;
    const pnlTwd = stock.market === 'US'
      ? convertToTwd(metrics.unrealizedPnl, 'USD', ratesToTwd)
      : metrics.unrealizedPnl;
    if (stock.market === 'US') {
      usMarketUsd += metrics.marketValue;
      usMarketTwd += marketValueTwd;
    } else {
      twMarketTwd += marketValueTwd;
    }
    return { ...stock, metrics, marketValueTwd, costTwd, pnlTwd };
  });
  return {
    rows,
    twMarketTwd,
    usMarketUsd,
    usMarketTwd,
    stockMarketTwd: twMarketTwd + usMarketTwd,
  };
}

export function summarizeFx(holdings, ratesToTwd) {
  const rows = (holdings ?? []).map((holding) => fxHoldingValueTwd(holding, ratesToTwd));
  const totalTwd = rows.reduce((sum, row) => sum + row.valueTwd, 0);
  return { rows, totalTwd };
}

export function summarizeLiabilities(liabilities) {
  const rows = liabilities ?? [];
  const total = rows.reduce((sum, item) => sum + (toNumber(item.remainingPrincipal ?? item.principal) || 0), 0);
  return { rows, total };
}

export function resolveCash({ cashOverride, cashflowBalance }) {
  const override = cashOverride === null || cashOverride === undefined || cashOverride === ''
    ? null
    : toNumber(cashOverride);
  if (override !== null && Number.isFinite(override)) {
    return { cash: override, source: 'manual' };
  }
  return { cash: toNumber(cashflowBalance) || 0, source: 'auto' };
}

export function assetOverview({
  transactions,
  stocks,
  fxHoldings,
  liabilities,
  ratesToTwd,
  cashOverride,
  month,
}) {
  const cashflow = summarizeCashflow(transactions);
  const monthCashflow = monthlyReport(transactions, month || currentMonthKey());
  const cashInfo = resolveCash({ cashOverride, cashflowBalance: cashflow.balance });
  const stockSummary = summarizeStocks(stocks, ratesToTwd);
  const fxSummary = summarizeFx(fxHoldings, ratesToTwd);
  const liabilitySummary = summarizeLiabilities(liabilities);
  const totalAssets = cashInfo.cash + stockSummary.stockMarketTwd + fxSummary.totalTwd;
  const totalLiabilities = liabilitySummary.total;
  const netWorth = totalAssets - totalLiabilities;
  return {
    cash: cashInfo.cash,
    cashSource: cashInfo.source,
    cashflow,
    monthCashflow,
    stocks: stockSummary,
    fx: fxSummary,
    liabilities: liabilitySummary,
    totalAssets,
    totalLiabilities,
    netWorth,
    allocation: {
      cash: cashInfo.cash,
      twStocks: stockSummary.twMarketTwd,
      usStocks: stockSummary.usMarketTwd,
      fx: fxSummary.totalTwd,
    },
  };
}

export function currentMonthKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function installmentPayment(principal, annualRatePercent, periods) {
  const P = toNumber(principal);
  const annual = toNumber(annualRatePercent);
  const n = Math.trunc(toNumber(periods));
  if (!(P > 0) || !(n > 0) || !Number.isFinite(annual) || annual < 0) {
    throw new Error('分期參數無效');
  }
  const r = annual / 100 / 12;
  if (r === 0) return P / n;
  const growth = (1 + r) ** n;
  return (P * r * growth) / (growth - 1);
}

export function amortizationSchedule(principal, annualRatePercent, periods) {
  const P = toNumber(principal);
  const n = Math.trunc(toNumber(periods));
  const paymentExact = installmentPayment(P, annualRatePercent, n);
  const r = (toNumber(annualRatePercent) || 0) / 100 / 12;
  const rows = [];
  let remaining = P;
  let totalInterest = 0;
  let totalPaid = 0;

  for (let i = 1; i <= n; i += 1) {
    const interest = r === 0 ? 0 : remaining * r;
    let principalPaid = paymentExact - interest;
    let payment = paymentExact;
    if (i === n) {
      principalPaid = remaining;
      payment = principalPaid + interest;
    }
    remaining = Math.max(0, remaining - principalPaid);
    totalInterest += interest;
    totalPaid += payment;
    rows.push({
      period: i,
      payment,
      principalPaid,
      interest,
      remaining,
    });
  }

  return {
    principal: P,
    annualRatePercent: toNumber(annualRatePercent) || 0,
    periods: n,
    monthlyRate: r,
    monthlyPayment: paymentExact,
    totalPayment: totalPaid,
    totalInterest,
    schedule: rows,
  };
}

export function compareInstallments(plans) {
  return (plans ?? []).map((plan, index) => {
    const result = amortizationSchedule(plan.principal, plan.annualRatePercent, plan.periods);
    return {
      id: plan.id ?? `plan-${index + 1}`,
      name: plan.name || `方案 ${index + 1}`,
      ...result,
    };
  });
}

export function resolveAccess({ viewerUid, viewerEmail, ownerUid, grants }) {
  const uid = String(viewerUid ?? '');
  const email = normalizeEmail(viewerEmail);
  if (!uid || !email) return 'unauthorized';
  if (uid === ownerUid) return 'owner';
  const grant = (grants ?? []).find((item) => normalizeEmail(item.email) === email);
  if (!grant) return 'unauthorized';
  if (grant.role === 'write') return 'write';
  if (grant.role === 'read') return 'read';
  return 'unauthorized';
}

export function canRead(role) {
  return role === 'owner' || role === 'write' || role === 'read';
}

export function canWrite(role) {
  return role === 'owner' || role === 'write';
}

export function canManageAcl(role) {
  return role === 'owner';
}

export function csvEscape(value) {
  const text = String(value ?? '');
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function withUtf8Bom(csv) {
  return `\uFEFF${csv}`;
}

export function transactionsCsv(transactions) {
  const headers = ['日期', '類型', '分類', '項目名稱', '金額'];
  const rows = [...(transactions ?? [])]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map((tx) => [
      tx.date,
      tx.type === 'income' ? '收入' : '支出',
      tx.category,
      tx.name,
      toNumber(tx.amount) || 0,
    ]);
  return withUtf8Bom(toCsv(headers, rows));
}

export function holdingsCsv(stocks, ratesToTwd) {
  const headers = [
    '代號', '名稱', '市場', '總股數', '總成本', '平均成本', '現價',
    '市值原幣', '市值台幣', '未實現損益原幣', '報酬率',
  ];
  const rows = (stocks ?? []).map((stock) => {
    const metrics = stockMetrics(stock);
    const marketValueTwd = stock.market === 'US'
      ? convertToTwd(metrics.marketValue, 'USD', ratesToTwd)
      : metrics.marketValue;
    return [
      stock.symbol,
      stock.name,
      stock.market === 'US' ? '美股' : '台股',
      metrics.totalShares,
      roundMoney(metrics.totalCost, 4),
      roundMoney(metrics.averageCost, 4),
      metrics.currentPrice ?? '',
      roundMoney(metrics.marketValue, 4),
      roundMoney(marketValueTwd, 2),
      roundMoney(metrics.unrealizedPnl, 4),
      formatPercent(metrics.returnRate),
    ];
  });
  return withUtf8Bom(toCsv(headers, rows));
}

export function officialTestTransactions(year = 2026) {
  return [
    { date: `${year}-12-01`, type: 'income', category: '薪資', name: '薪資', amount: 65600 },
    { date: `${year}-12-03`, type: 'expense', category: '飲食', name: '聚餐', amount: 1350 },
    { date: `${year}-12-05`, type: 'expense', category: '交通', name: '交通', amount: 1080 },
    { date: `${year}-12-06`, type: 'expense', category: '飲食', name: '晚餐', amount: 560 },
    { date: `${year}-12-08`, type: 'expense', category: '購物', name: '衣服', amount: 680 },
    { date: `${year}-12-10`, type: 'expense', category: '娛樂', name: '卡拉OK', amount: 5000 },
    { date: `${year}-12-12`, type: 'expense', category: '禮物', name: '聖誕禮物', amount: 2960 },
    { date: `${year}-12-15`, type: 'expense', category: '居住', name: '房租', amount: 12000 },
  ];
}

export function officialTestStocks(year = 2026) {
  return [
    {
      symbol: '2330',
      name: '台積電',
      market: 'TW',
      lots: [{ date: `${year}-11-26`, shares: 10, price: 2150 }],
      currentPrice: 2120,
      priceDate: `${year}-12-24`,
      priceSource: 'seed',
    },
    {
      symbol: '0050',
      name: '元大台灣50',
      market: 'TW',
      lots: [
        { date: `${year}-11-06`, shares: 650, price: 93 },
        { date: `${year}-12-15`, shares: 175, price: 86 },
      ],
      currentPrice: 89.25,
      priceDate: `${year}-12-24`,
      priceSource: 'seed',
    },
    {
      symbol: 'MU',
      name: 'Micron',
      market: 'US',
      lots: [
        { date: `${year}-07-29`, shares: 70, price: 770 },
        { date: `${year}-11-05`, shares: 50, price: 660 },
      ],
      currentPrice: 760.19,
      priceDate: `${year}-12-24`,
      priceSource: 'seed',
    },
  ];
}

export function officialTestFxHoldings() {
  return [
    { currency: 'USD', amount: 1850 },
    { currency: 'JPY', amount: 250000 },
    { currency: 'EUR', amount: 5000 },
  ];
}

export function officialTestBudgets() {
  return {
    monthlyTotal: 25000,
    categories: {
      飲食: 3000,
      交通: 1500,
      購物: 2000,
      娛樂: 4000,
      居住: 12000,
      禮物: 3000,
      其他: 1000,
    },
  };
}
