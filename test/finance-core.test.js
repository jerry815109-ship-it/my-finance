import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  amortizationSchedule,
  assetOverview,
  budgetProgress,
  canManageAcl,
  canRead,
  canWrite,
  convertToTwd,
  evaluateBudgets,
  filterTransactions,
  holdingsCsv,
  installmentPayment,
  monthlyReport,
  officialTestFxHoldings,
  officialTestStocks,
  officialTestTransactions,
  ratesFromBase,
  resolveAccess,
  resolveCash,
  roundMoney,
  stockMetrics,
  summarizeCashflow,
  transactionsCsv,
  withUtf8Bom,
} from '../js/finance-core.js';

const YEAR = 2026;
const RATES = { USD: 32.5, JPY: 0.21, EUR: 35.2, TWD: 1 };

describe('官方收支測試資料', () => {
  const transactions = officialTestTransactions(YEAR);

  it('支出合計 23,630，結餘 41,970', () => {
    const summary = summarizeCashflow(transactions);
    assert.equal(summary.income, 65600);
    assert.equal(summary.expense, 23630);
    assert.equal(summary.balance, 41970);
  });

  it('12 月報表儲蓄率正確', () => {
    const report = monthlyReport(transactions, `${YEAR}-12`);
    assert.equal(report.income, 65600);
    assert.equal(report.expense, 23630);
    assert.equal(report.balance, 41970);
    assert.ok(Math.abs(report.savingsRate - 41970 / 65600) < 1e-12);
    assert.equal(report.byCategory['飲食'], 1910);
    assert.equal(report.byCategory['居住'], 12000);
  });
});

describe('官方股票多次買入', () => {
  const stocks = officialTestStocks(YEAR);

  it('2330 台積電總成本 21,500、平均成本 2,150', () => {
    const metrics = stockMetrics(stocks[0]);
    assert.equal(metrics.totalShares, 10);
    assert.equal(metrics.totalCost, 21500);
    assert.equal(metrics.averageCost, 2150);
  });

  it('0050 加權平均成本約 91.52', () => {
    const metrics = stockMetrics(stocks[1]);
    assert.equal(metrics.totalShares, 825);
    assert.equal(metrics.totalCost, 75500);
    assert.ok(Math.abs(metrics.averageCost - 75500 / 825) < 1e-12);
    assert.equal(roundMoney(metrics.averageCost, 2), 91.52);
  });

  it('MU 總成本 86,900 USD、平均成本約 724.17', () => {
    const metrics = stockMetrics(stocks[2]);
    assert.equal(metrics.totalShares, 120);
    assert.equal(metrics.totalCost, 86900);
    assert.ok(Math.abs(metrics.averageCost - 86900 / 120) < 1e-12);
    assert.equal(roundMoney(metrics.averageCost, 2), 724.17);
  });

  it('未實現損益與報酬率公式正確', () => {
    const metrics = stockMetrics({
      market: 'TW',
      lots: [{ shares: 10, price: 2150 }],
      currentPrice: 2120,
    });
    assert.equal(metrics.unrealizedPnl, (2120 - 2150) * 10);
    assert.equal(metrics.returnRate, metrics.unrealizedPnl / 21500);
  });
});

describe('外幣換算台幣', () => {
  it('1,850 USD、250,000 JPY、5,000 EUR 依匯率換算', () => {
    const holdings = officialTestFxHoldings();
    const usd = convertToTwd(holdings[0].amount, 'USD', RATES);
    const jpy = convertToTwd(holdings[1].amount, 'JPY', RATES);
    const eur = convertToTwd(holdings[2].amount, 'EUR', RATES);
    assert.equal(usd, 1850 * 32.5);
    assert.equal(jpy, 250000 * 0.21);
    assert.equal(eur, 5000 * 35.2);
    assert.equal(usd + jpy + eur, 1850 * 32.5 + 250000 * 0.21 + 5000 * 35.2);
  });

  it('可由 TWD 或 USD 基準匯率表換算', () => {
    const fromTwd = ratesFromBase('TWD', { USD: 0.030272, JPY: 4.905852, EUR: 0.028331, TWD: 1 });
    assert.ok(Math.abs(fromTwd.USD - 1 / 0.030272) < 1e-9);
    const fromUsd = ratesFromBase('USD', { TWD: 32.5, JPY: 150, EUR: 0.92 });
    assert.equal(fromUsd.USD, 32.5);
    assert.ok(Math.abs(fromUsd.JPY - 32.5 / 150) < 1e-12);
  });
});

describe('分期試算', () => {
  it('100,000 元、年利率 0%、12 期 → 月付 8,333.33、總利息 0', () => {
    const monthly = installmentPayment(100000, 0, 12);
    assert.ok(Math.abs(monthly - 100000 / 12) < 1e-12);
    assert.equal(roundMoney(monthly, 2), 8333.33);
    const plan = amortizationSchedule(100000, 0, 12);
    assert.equal(roundMoney(plan.totalInterest, 2), 0);
    assert.equal(plan.schedule.length, 12);
    assert.equal(roundMoney(plan.schedule.at(-1).remaining, 2), 0);
  });

  it('100,000 元、年利率 6%、12 期符合本息平均攤還公式', () => {
    const r = 0.06 / 12;
    const expected = (100000 * r * (1 + r) ** 12) / ((1 + r) ** 12 - 1);
    const monthly = installmentPayment(100000, 6, 12);
    assert.ok(Math.abs(monthly - expected) < 1e-9);
    const plan = amortizationSchedule(100000, 6, 12);
    assert.ok(plan.totalInterest > 0);
    assert.ok(plan.totalPayment > 100000);
    assert.equal(roundMoney(plan.schedule.at(-1).remaining, 6), 0);
  });
});

describe('資產總覽一致性', () => {
  it('總資產 = 現金 + 股票市值台幣 + 外幣台幣，淨資產 = 總資產 - 負債', () => {
    const overview = assetOverview({
      transactions: officialTestTransactions(YEAR),
      stocks: officialTestStocks(YEAR),
      fxHoldings: officialTestFxHoldings(),
      liabilities: [{ name: '示範貸款', principal: 100000, remainingPrincipal: 100000 }],
      ratesToTwd: RATES,
      cashOverride: null,
      month: `${YEAR}-12`,
    });

    const stockTwd = overview.stocks.stockMarketTwd;
    const fxTwd = overview.fx.totalTwd;
    assert.equal(overview.cash, 41970);
    assert.equal(overview.cashSource, 'auto');
    assert.equal(overview.totalAssets, overview.cash + stockTwd + fxTwd);
    assert.equal(overview.totalLiabilities, 100000);
    assert.equal(overview.netWorth, overview.totalAssets - overview.totalLiabilities);
    assert.equal(
      overview.allocation.cash + overview.allocation.twStocks + overview.allocation.usStocks + overview.allocation.fx,
      overview.totalAssets,
    );
  });

  it('手動覆寫現金時改採覆寫值', () => {
    const cash = resolveCash({ cashOverride: 50000, cashflowBalance: 41970 });
    assert.deepEqual(cash, { cash: 50000, source: 'manual' });
  });
});

describe('權限判斷', () => {
  const grants = [
    { email: 'willy117@gmail.com', role: 'read' },
    { email: 'editor@example.com', role: 'write' },
  ];

  it('owner / write / read / unauthorized', () => {
    assert.equal(resolveAccess({
      viewerUid: 'owner-1',
      viewerEmail: 'owner@example.com',
      ownerUid: 'owner-1',
      grants,
    }), 'owner');
    assert.equal(resolveAccess({
      viewerUid: 'u-write',
      viewerEmail: 'Editor@Example.com',
      ownerUid: 'owner-1',
      grants,
    }), 'write');
    assert.equal(resolveAccess({
      viewerUid: 'u-read',
      viewerEmail: 'willy117@gmail.com',
      ownerUid: 'owner-1',
      grants,
    }), 'read');
    assert.equal(resolveAccess({
      viewerUid: 'stranger',
      viewerEmail: 'nobody@example.com',
      ownerUid: 'owner-1',
      grants,
    }), 'unauthorized');
    assert.equal(resolveAccess({
      viewerUid: '',
      viewerEmail: '',
      ownerUid: 'owner-1',
      grants,
    }), 'unauthorized');
  });

  it('角色能力：唯讀不可寫、僅擁有者可改權限', () => {
    assert.equal(canRead('read'), true);
    assert.equal(canWrite('read'), false);
    assert.equal(canWrite('write'), true);
    assert.equal(canManageAcl('write'), false);
    assert.equal(canManageAcl('owner'), true);
    assert.equal(canRead('unauthorized'), false);
  });
});

describe('預算、篩選與 CSV', () => {
  it('預算 80% 警告、超過 100% 超支', () => {
    assert.equal(budgetProgress(80, 100).status, 'warn');
    assert.equal(budgetProgress(100, 100).status, 'warn');
    assert.equal(budgetProgress(100.01, 100).status, 'over');
    const evaluated = evaluateBudgets(
      officialTestTransactions(YEAR),
      { monthlyTotal: 25000, categories: { 娛樂: 4000, 居住: 12000 } },
      `${YEAR}-12`,
    );
    assert.equal(evaluated.total.status, 'warn');
    assert.equal(evaluated.categories.find((item) => item.category === '娛樂').status, 'over');
  });

  it('可依關鍵字、類型、分類、日期區間篩選', () => {
    const rows = officialTestTransactions(YEAR);
    assert.equal(filterTransactions(rows, { keyword: '聚餐' }).length, 1);
    assert.equal(filterTransactions(rows, { type: 'income' }).length, 1);
    assert.equal(filterTransactions(rows, { category: '飲食' }).length, 2);
    assert.equal(filterTransactions(rows, { startDate: `${YEAR}-12-10`, endDate: `${YEAR}-12-15` }).length, 3);
  });

  it('CSV 含 UTF-8 BOM 且含官方合計可還原欄位', () => {
    const csv = transactionsCsv(officialTestTransactions(YEAR));
    assert.equal(csv.startsWith('\uFEFF'), true);
    assert.match(csv, /薪資/);
    assert.match(csv, /房租/);
    const holdings = holdingsCsv(officialTestStocks(YEAR), RATES);
    assert.equal(holdings.startsWith('\uFEFF'), true);
    assert.match(holdings, /2330/);
    assert.match(holdings, /0050/);
    assert.match(holdings, /MU/);
    assert.equal(withUtf8Bom('a').charCodeAt(0), 0xFEFF);
  });
});
