import {
  EXPENSE_CATEGORIES,
  FX_CURRENCIES,
  INCOME_CATEGORIES,
  amortizationSchedule,
  assetOverview,
  canManageAcl,
  canWrite,
  compareInstallments,
  currentMonthKey,
  evaluateBudgets,
  filterTransactions,
  formatMoney,
  formatPercent,
  holdingsCsv,
  isPositiveAmount,
  monthlyReport,
  roundMoney,
  stockMetrics,
  summarizeCashflow,
  toNumber,
  transactionsCsv,
  uniqueMonths,
} from './finance-core.js';
import { renderBarChart, renderPieChart } from './charts.js';
import { fetchExchangeRates, fetchStockQuote } from './quotes.js';
import {
  completeRedirectLogin,
  deleteFxHolding,
  deleteLiability,
  deleteStock,
  deleteTransaction,
  ensureOwnWorkspace,
  listSharedBooks,
  loadAccess,
  loadOfficialSeed,
  loginWithGoogle,
  logout,
  removeGrant,
  saveFxHolding,
  saveLiability,
  saveStock,
  saveTransaction,
  saveWorkspaceFields,
  subscribeWorkspace,
  upsertGrant,
  watchAuth,
} from './store.js';

const state = {
  user: null,
  ownUid: null,
  viewingUid: null,
  role: 'unauthorized',
  sharedBooks: [],
  workspace: null,
  transactions: [],
  stocks: [],
  fxHoldings: [],
  liabilities: [],
  grants: [],
  tab: 'overview',
  cashflowFilters: {
    keyword: '',
    type: 'all',
    category: 'all',
    startDate: '',
    endDate: '',
  },
  reportMonth: 'all',
  installmentResult: null,
  compareResults: [],
  unsubscribe: null,
  editingTxId: null,
  editingStockId: null,
};

const $ = (id) => document.getElementById(id);

function writable() {
  return canWrite(state.role);
}

function money(value, digits = 2) {
  return formatMoney(value, digits);
}

function signedClass(value) {
  return toNumber(value) < 0 ? 'negative' : 'positive';
}

function friendlyAuthError(error) {
  const code = error?.code || '';
  if (code === 'auth/configuration-not-found') {
    return 'Firebase Authentication 尚未啟用。請在 Firebase Console 開啟 Authentication，並啟用 Google 登入。';
  }
  if (code === 'auth/unauthorized-domain') {
    return '目前網域尚未加入 Firebase Authorized domains。請加入 localhost 與 jerry815109-ship-it.github.io。';
  }
  if (code === 'auth/operation-not-allowed') {
    return '尚未啟用 Google 登入提供者，請到 Firebase Authentication 開啟 Google。';
  }
  return error?.message || '登入失敗';
}

function showStatus(message, isError = false) {
  const banner = $('status-banner');
  banner.textContent = message;
  banner.classList.toggle('hidden', !message);
  banner.classList.toggle('error', Boolean(isError));
}

function downloadText(filename, content) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function ratesToTwd() {
  return state.workspace?.rates || {};
}

function overviewData() {
  return assetOverview({
    transactions: state.transactions,
    stocks: state.stocks,
    fxHoldings: state.fxHoldings,
    liabilities: state.liabilities,
    ratesToTwd: ratesToTwd(),
    cashOverride: state.workspace?.cashOverride ?? null,
    month: currentMonthKey(),
  });
}

function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.panel').forEach((panel) => panel.classList.add('hidden'));
  $(`tab-${tab}`).classList.remove('hidden');
  render();
}

function renderBookSwitcher() {
  const books = [
    { uid: state.ownUid, label: '我的帳本', role: 'owner' },
    ...state.sharedBooks.map((book) => ({
      uid: book.ownerUid || book.id,
      label: `${book.ownerName || book.ownerEmail || '共享帳本'}（${book.role === 'write' ? '可寫' : '唯讀'}）`,
      role: book.role,
    })),
  ];
  $('book-switcher').innerHTML = books.map((book) => `
    <button class="btn book-btn ${state.viewingUid === book.uid ? 'active' : ''}" data-book="${book.uid}" type="button">
      ${book.label}
    </button>
  `).join('');
}

function budgetHtml(evaluation) {
  const blocks = [];
  if (evaluation.total.budget > 0) {
    blocks.push(progressRow('月總預算', evaluation.total));
  }
  for (const item of evaluation.categories) {
    blocks.push(progressRow(item.category, item));
  }
  if (!blocks.length) return '<p class="muted">尚未設定預算。可在報表頁設定月總預算或分類預算。</p>';
  return blocks.join('');
}

function progressRow(label, progress) {
  const width = Math.min(progress.percent, 100);
  const badge = progress.status === 'over'
    ? '<span class="badge over">超支</span>'
    : progress.status === 'warn'
      ? '<span class="badge warn">達 80%</span>'
      : '<span class="badge ok">正常</span>';
  return `
    <div class="budget-row">
      <div class="toolbar" style="justify-content:space-between">
        <strong>${label}</strong>
        <span>${money(progress.spent)} / ${money(progress.budget)} ${badge}</span>
      </div>
      <div class="progress ${progress.status}"><span style="width:${width}%"></span></div>
    </div>
  `;
}

function renderOverview() {
  const data = overviewData();
  const month = data.monthCashflow;
  const budgets = evaluateBudgets(state.transactions, state.workspace?.budgets || {}, currentMonthKey());
  const cashNote = data.cashSource === 'auto' ? '現金以收支結餘自動計算' : '現金為手動覆寫值';
  $('tab-overview').innerHTML = `
    <div class="toolbar">
      <button id="seed-btn" class="btn primary" type="button" ${writable() ? '' : 'disabled'}>載入期末測試資料</button>
      <button id="export-tx-btn" class="btn" type="button">匯出收支 CSV</button>
      <button id="export-stock-btn" class="btn" type="button">匯出持股 CSV</button>
    </div>
    <div class="grid-4">
      <article class="card"><div class="metric-label">總資產</div><div class="metric-value">${money(data.totalAssets)}</div><div class="metric-note">現金 + 股票市值(台幣) + 外幣價值(台幣)</div></article>
      <article class="card"><div class="metric-label">總負債</div><div class="metric-value">${money(data.totalLiabilities)}</div><div class="metric-note">已加入的貸款／分期本金</div></article>
      <article class="card"><div class="metric-label">淨資產</div><div class="metric-value ${signedClass(data.netWorth)}">${money(data.netWorth)}</div><div class="metric-note">總資產 − 總負債</div></article>
      <article class="card"><div class="metric-label">本月收支</div><div class="metric-value ${signedClass(month.balance)}">${money(month.balance)}</div><div class="metric-note">收入 ${money(month.income)} ／ 支出 ${money(month.expense)}</div></article>
    </div>
    <div class="grid-2">
      <article class="panel-block">
        <h2>資產明細</h2>
        <div class="table-wrap">
          <table>
            <tbody>
              <tr><th>現金</th><td>${money(data.cash)}</td><td class="muted">${cashNote}</td></tr>
              <tr><th>台股市值</th><td>${money(data.stocks.twMarketTwd)}</td><td class="muted">TWD</td></tr>
              <tr><th>美股市值</th><td>${money(data.stocks.usMarketTwd)}</td><td class="muted">USD ${money(data.stocks.usMarketUsd)} × 匯率 ${money(ratesToTwd().USD, 4)}</td></tr>
              <tr><th>外幣價值</th><td>${money(data.fx.totalTwd)}</td><td class="muted">依目前匯率換算</td></tr>
              <tr><th>負債</th><td>${money(data.totalLiabilities)}</td><td class="muted">分期／貸款清單</td></tr>
            </tbody>
          </table>
        </div>
        <form id="cash-form" class="form-grid" style="margin-top:12px">
          <label>手動覆寫現金（留空則自動計算）
            <input name="cashOverride" type="number" step="0.01" value="${state.workspace?.cashOverride ?? ''}" ${writable() ? '' : 'disabled'} />
          </label>
          <button class="btn" type="submit" ${writable() ? '' : 'disabled'}>更新現金</button>
        </form>
      </article>
      <article class="panel-block">
        <h2>資產配置</h2>
        <div class="chart-box"><canvas id="allocation-chart"></canvas></div>
      </article>
    </div>
    <article class="panel-block">
      <h2>本月預算進度</h2>
      ${budgetHtml(budgets)}
    </article>
  `;

  renderPieChart(
    'allocation-chart',
    ['現金', '台股', '美股', '外幣'],
    [data.allocation.cash, data.allocation.twStocks, data.allocation.usStocks, data.allocation.fx],
  );

  $('seed-btn')?.addEventListener('click', onSeed);
  $('export-tx-btn')?.addEventListener('click', () => downloadText('transactions.csv', transactionsCsv(state.transactions)));
  $('export-stock-btn')?.addEventListener('click', () => downloadText('holdings.csv', holdingsCsv(state.stocks, ratesToTwd())));
  $('cash-form')?.addEventListener('submit', onSaveCash);
}

function renderCashflow() {
  const filtered = filterTransactions(state.transactions, state.cashflowFilters)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const summary = summarizeCashflow(state.transactions);
  const editing = state.transactions.find((tx) => tx.id === state.editingTxId);
  const categories = [...INCOME_CATEGORIES, ...EXPENSE_CATEGORIES];
  $('tab-cashflow').innerHTML = `
    <div class="grid-3">
      <article class="card"><div class="metric-label">收入合計</div><div class="metric-value positive">${money(summary.income)}</div></article>
      <article class="card"><div class="metric-label">支出合計</div><div class="metric-value negative">${money(summary.expense)}</div></article>
      <article class="card"><div class="metric-label">結餘</div><div class="metric-value ${signedClass(summary.balance)}">${money(summary.balance)}</div></article>
    </div>
    <article class="panel-block">
      <h2>${editing ? '編輯收支' : '新增收入／支出'}</h2>
      <form id="tx-form" class="form-grid">
        <label>日期<input name="date" type="date" required value="${editing?.date || ''}" ${writable() ? '' : 'disabled'} /></label>
        <label>類型
          <select name="type" ${writable() ? '' : 'disabled'}>
            <option value="income" ${editing?.type === 'income' ? 'selected' : ''}>收入</option>
            <option value="expense" ${!editing || editing?.type === 'expense' ? 'selected' : ''}>支出</option>
          </select>
        </label>
        <label>分類
          <select name="category" ${writable() ? '' : 'disabled'}>
            ${categories.map((item) => `<option ${editing?.category === item ? 'selected' : ''}>${item}</option>`).join('')}
          </select>
        </label>
        <label>項目名稱<input name="name" required value="${editing?.name || ''}" ${writable() ? '' : 'disabled'} /></label>
        <label>金額<input name="amount" type="number" min="0.01" step="0.01" required value="${editing?.amount || ''}" ${writable() ? '' : 'disabled'} /></label>
        <button class="btn primary" type="submit" ${writable() ? '' : 'disabled'}>${editing ? '儲存修改' : '新增紀錄'}</button>
        ${editing ? '<button id="cancel-tx" class="btn" type="button">取消</button>' : ''}
      </form>
    </article>
    <article class="panel-block">
      <h2>搜尋與篩選</h2>
      <form id="filter-form" class="form-grid">
        <label>關鍵字<input id="filter-keyword" name="keyword" value="${state.cashflowFilters.keyword}" /></label>
        <label>類型
          <select name="type">
            <option value="all">全部</option>
            <option value="income" ${state.cashflowFilters.type === 'income' ? 'selected' : ''}>收入</option>
            <option value="expense" ${state.cashflowFilters.type === 'expense' ? 'selected' : ''}>支出</option>
          </select>
        </label>
        <label>分類
          <select name="category">
            <option value="all">全部</option>
            ${categories.map((item) => `<option ${state.cashflowFilters.category === item ? 'selected' : ''}>${item}</option>`).join('')}
          </select>
        </label>
        <label>開始日期<input name="startDate" type="date" value="${state.cashflowFilters.startDate}" /></label>
        <label>結束日期<input name="endDate" type="date" value="${state.cashflowFilters.endDate}" /></label>
      </form>
      <div class="table-wrap" style="margin-top:12px">
        <table>
          <thead><tr><th>日期</th><th>類型</th><th>分類</th><th>項目</th><th>金額</th><th></th></tr></thead>
          <tbody>
            ${filtered.map((tx) => `
              <tr>
                <td>${tx.date}</td>
                <td>${tx.type === 'income' ? '收入' : '支出'}</td>
                <td>${tx.category}</td>
                <td>${tx.name}</td>
                <td class="${tx.type === 'income' ? 'positive' : 'negative'}">${money(tx.amount)}</td>
                <td class="inline-actions">
                  <button class="btn" data-edit-tx="${tx.id}" type="button" ${writable() ? '' : 'disabled'}>編輯</button>
                  <button class="btn danger" data-del-tx="${tx.id}" type="button" ${writable() ? '' : 'disabled'}>刪除</button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="6" class="muted">沒有符合條件的紀錄</td></tr>'}
          </tbody>
        </table>
      </div>
    </article>
  `;
  $('tx-form')?.addEventListener('submit', onSaveTx);
  $('cancel-tx')?.addEventListener('click', () => { state.editingTxId = null; renderCashflow(); });
  $('filter-form')?.addEventListener('input', onFilterChange);
  $('filter-form')?.addEventListener('change', onFilterChange);
  document.querySelectorAll('[data-edit-tx]').forEach((btn) => btn.addEventListener('click', () => {
    state.editingTxId = btn.dataset.editTx;
    renderCashflow();
  }));
  document.querySelectorAll('[data-del-tx]').forEach((btn) => btn.addEventListener('click', () => onDeleteTx(btn.dataset.delTx)));
}

function renderReports() {
  const months = uniqueMonths(state.transactions);
  const report = monthlyReport(state.transactions, state.reportMonth);
  const budgets = evaluateBudgets(
    state.transactions,
    state.workspace?.budgets || {},
    state.reportMonth === 'all' ? currentMonthKey() : state.reportMonth,
  );
  const categoryEntries = Object.entries(report.byCategory);
  $('tab-reports').innerHTML = `
    <article class="panel-block">
      <div class="form-grid">
        <label>月份篩選
          <select id="report-month">
            <option value="all">全部月份</option>
            ${months.map((month) => `<option value="${month}" ${state.reportMonth === month ? 'selected' : ''}>${month}</option>`).join('')}
          </select>
        </label>
      </div>
    </article>
    <div class="grid-4">
      <article class="card"><div class="metric-label">月收入</div><div class="metric-value">${money(report.income)}</div></article>
      <article class="card"><div class="metric-label">月支出</div><div class="metric-value">${money(report.expense)}</div></article>
      <article class="card"><div class="metric-label">月結餘</div><div class="metric-value ${signedClass(report.balance)}">${money(report.balance)}</div></article>
      <article class="card"><div class="metric-label">儲蓄率</div><div class="metric-value">${formatPercent(report.savingsRate)}</div></article>
    </div>
    <div class="grid-2">
      <article class="panel-block"><h2>支出依分類圓餅圖</h2><div class="chart-box"><canvas id="expense-pie"></canvas></div></article>
      <article class="panel-block"><h2>各分類金額長條圖</h2><div class="chart-box"><canvas id="expense-bar"></canvas></div></article>
    </div>
    <article class="panel-block">
      <h2>預算設定與進度</h2>
      <form id="budget-form" class="form-grid">
        <label>月總預算<input name="monthlyTotal" type="number" min="0" step="1" value="${state.workspace?.budgets?.monthlyTotal ?? ''}" ${writable() ? '' : 'disabled'} /></label>
        ${EXPENSE_CATEGORIES.map((category) => `
          <label>${category}預算<input name="cat-${category}" type="number" min="0" step="1" value="${state.workspace?.budgets?.categories?.[category] ?? ''}" ${writable() ? '' : 'disabled'} /></label>
        `).join('')}
        <button class="btn primary" type="submit" ${writable() ? '' : 'disabled'}>儲存預算</button>
      </form>
      <div style="margin-top:16px">${budgetHtml(budgets)}</div>
    </article>
  `;
  renderPieChart('expense-pie', categoryEntries.map(([k]) => k), categoryEntries.map(([, v]) => v));
  renderBarChart('expense-bar', categoryEntries.map(([k]) => k), categoryEntries.map(([, v]) => v));
  $('report-month')?.addEventListener('change', (event) => {
    state.reportMonth = event.target.value;
    renderReports();
  });
  $('budget-form')?.addEventListener('submit', onSaveBudget);
}

function stockCard(stock) {
  const metrics = stockMetrics(stock);
  const usdRate = toNumber(ratesToTwd().USD) || 0;
  const isUs = stock.market === 'US';
  return `
    <article class="panel-block">
      <div class="toolbar" style="justify-content:space-between">
        <div>
          <h3>${stock.symbol} ${stock.name}</h3>
          <p class="muted">${isUs ? '美股 USD' : '台股 TWD'} ｜ 現價 ${metrics.currentPrice ?? '尚未設定'} ｜ ${stock.priceDate || '無時間戳'} ｜ 來源 ${stock.priceSource || '—'}</p>
        </div>
        <div class="inline-actions">
          <button class="btn" data-quote="${stock.id}" type="button" ${writable() ? '' : 'disabled'}>嘗試更新參考現價</button>
          <button class="btn" data-edit-stock="${stock.id}" type="button" ${writable() ? '' : 'disabled'}>編輯</button>
          <button class="btn danger" data-del-stock="${stock.id}" type="button" ${writable() ? '' : 'disabled'}>刪除</button>
        </div>
      </div>
      <div class="grid-4">
        <div><div class="metric-label">總股數</div><strong>${money(metrics.totalShares, 0)}</strong></div>
        <div><div class="metric-label">總成本</div><strong>${money(metrics.totalCost)} ${metrics.currency}</strong></div>
        <div><div class="metric-label">加權平均成本</div><strong>${money(metrics.averageCost, 4)}</strong></div>
        <div><div class="metric-label">市值</div><strong>${money(metrics.marketValue)} ${metrics.currency}</strong></div>
        <div><div class="metric-label">未實現損益</div><strong class="${signedClass(metrics.unrealizedPnl)}">${money(metrics.unrealizedPnl)}</strong></div>
        <div><div class="metric-label">報酬率</div><strong class="${signedClass(metrics.returnRate)}">${formatPercent(metrics.returnRate)}</strong></div>
        ${isUs ? `<div><div class="metric-label">市值（台幣）</div><strong>${money(metrics.marketValue * usdRate)}</strong></div>
        <div><div class="metric-label">損益（台幣）</div><strong>${money(metrics.unrealizedPnl * usdRate)}</strong></div>` : ''}
      </div>
      <div class="table-wrap" style="margin-top:12px">
        <table>
          <thead><tr><th>買入日期</th><th>股數</th><th>單價</th></tr></thead>
          <tbody>
            ${(stock.lots || []).map((lot) => `<tr><td>${lot.date}</td><td>${lot.shares}</td><td>${lot.price}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
      <form class="form-grid manual-price" data-stock-id="${stock.id}" style="margin-top:12px">
        <label>手動更新現價<input name="price" type="number" min="0" step="0.0001" value="${stock.currentPrice ?? ''}" ${writable() ? '' : 'disabled'} /></label>
        <label>價格日期<input name="priceDate" type="date" value="${(stock.priceDate || '').slice(0, 10)}" ${writable() ? '' : 'disabled'} /></label>
        <button class="btn" type="submit" ${writable() ? '' : 'disabled'}>儲存現價</button>
      </form>
    </article>
  `;
}

function renderMarkets() {
  const editing = state.stocks.find((item) => item.id === state.editingStockId);
  const rates = ratesToTwd();
  $('tab-markets').innerHTML = `
    <p class="disclaimer">僅供紀錄與試算，不提供個股買賣建議</p>
    <article class="panel-block">
      <div class="toolbar" style="justify-content:space-between">
        <div>
          <h2>匯率</h2>
          <p class="muted">USD ${money(rates.USD, 4)} ／ JPY ${money(rates.JPY, 4)} ／ EUR ${money(rates.EUR, 4)} ｜ 資料時間 ${rates.updatedAt || '—'} ｜ 來源 ${rates.provider || rates.source || '—'}</p>
        </div>
        <button id="refresh-fx" class="btn primary" type="button" ${writable() ? '' : 'disabled'}>一鍵更新匯率</button>
      </div>
      <form id="rate-form" class="form-grid">
        ${['USD', 'JPY', 'EUR'].map((code) => `
          <label>${code} → TWD<input name="${code}" type="number" min="0" step="0.0001" value="${rates[code] ?? ''}" ${writable() ? '' : 'disabled'} /></label>
        `).join('')}
        <button class="btn" type="submit" ${writable() ? '' : 'disabled'}>手動儲存匯率</button>
      </form>
    </article>
    <article class="panel-block">
      <h2>${editing ? '編輯股票／新增買入' : '新增股票與買入批次'}</h2>
      <form id="stock-form" class="form-grid">
        <label>代號<input name="symbol" required value="${editing?.symbol || ''}" ${writable() ? '' : 'disabled'} /></label>
        <label>名稱<input name="name" required value="${editing?.name || ''}" ${writable() ? '' : 'disabled'} /></label>
        <label>市場
          <select name="market" ${writable() ? '' : 'disabled'}>
            <option value="TW" ${editing?.market !== 'US' ? 'selected' : ''}>台股 TWD</option>
            <option value="US" ${editing?.market === 'US' ? 'selected' : ''}>美股 USD</option>
          </select>
        </label>
        <label>買入日期<input name="date" type="date" required ${writable() ? '' : 'disabled'} /></label>
        <label>股數<input name="shares" type="number" min="0.0001" step="0.0001" required ${writable() ? '' : 'disabled'} /></label>
        <label>買入單價<input name="price" type="number" min="0.0001" step="0.0001" required ${writable() ? '' : 'disabled'} /></label>
        <button class="btn primary" type="submit" ${writable() ? '' : 'disabled'}>${editing ? '新增一筆買入到此標的' : '新增持股'}</button>
        ${editing ? '<button id="cancel-stock" class="btn" type="button">取消</button>' : ''}
      </form>
    </article>
    ${state.stocks.map(stockCard).join('') || '<article class="panel-block muted">尚未新增股票。</article>'}
    <article class="panel-block">
      <h2>外幣持有</h2>
      <form id="fx-form" class="form-grid">
        <label>幣別
          <select name="currency" ${writable() ? '' : 'disabled'}>
            ${FX_CURRENCIES.map((code) => `<option>${code}</option>`).join('')}
          </select>
        </label>
        <label>持有數量<input name="amount" type="number" min="0.0001" step="0.0001" required ${writable() ? '' : 'disabled'} /></label>
        <button class="btn primary" type="submit" ${writable() ? '' : 'disabled'}>新增／更新外幣</button>
      </form>
      <div class="table-wrap" style="margin-top:12px">
        <table>
          <thead><tr><th>幣別</th><th>數量</th><th>匯率</th><th>台幣價值</th><th>匯率日期</th><th></th></tr></thead>
          <tbody>
            ${state.fxHoldings.map((holding) => {
              const rate = rates[holding.currency] || 0;
              return `<tr>
                <td>${holding.currency}</td>
                <td>${money(holding.amount, 4)}</td>
                <td>${money(rate, 4)}</td>
                <td>${money((toNumber(holding.amount) || 0) * rate)}</td>
                <td>${rates.updatedAt || '—'}</td>
                <td><button class="btn danger" data-del-fx="${holding.id}" type="button" ${writable() ? '' : 'disabled'}>刪除</button></td>
              </tr>`;
            }).join('') || '<tr><td colspan="6" class="muted">尚未新增外幣持有</td></tr>'}
          </tbody>
        </table>
      </div>
    </article>
  `;
  $('refresh-fx')?.addEventListener('click', onRefreshFx);
  $('rate-form')?.addEventListener('submit', onSaveRates);
  $('stock-form')?.addEventListener('submit', onSaveStock);
  $('cancel-stock')?.addEventListener('click', () => { state.editingStockId = null; renderMarkets(); });
  $('fx-form')?.addEventListener('submit', onSaveFx);
  document.querySelectorAll('[data-quote]').forEach((btn) => btn.addEventListener('click', () => onQuote(btn.dataset.quote)));
  document.querySelectorAll('[data-edit-stock]').forEach((btn) => btn.addEventListener('click', () => {
    state.editingStockId = btn.dataset.editStock;
    renderMarkets();
  }));
  document.querySelectorAll('[data-del-stock]').forEach((btn) => btn.addEventListener('click', () => onDeleteStock(btn.dataset.delStock)));
  document.querySelectorAll('[data-del-fx]').forEach((btn) => btn.addEventListener('click', () => onDeleteFx(btn.dataset.delFx)));
  document.querySelectorAll('.manual-price').forEach((form) => form.addEventListener('submit', onManualPrice));
}

function scheduleTable(result) {
  if (!result) return '';
  return `
    <div class="grid-3">
      <article class="card"><div class="metric-label">每月應付</div><div class="metric-value">${money(result.monthlyPayment)}</div></article>
      <article class="card"><div class="metric-label">總還款</div><div class="metric-value">${money(result.totalPayment)}</div></article>
      <article class="card"><div class="metric-label">總利息</div><div class="metric-value">${money(result.totalInterest)}</div></article>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>期數</th><th>應付</th><th>本金</th><th>利息</th><th>剩餘本金</th></tr></thead>
        <tbody>
          ${result.schedule.map((row) => `
            <tr>
              <td>${row.period}</td>
              <td>${money(row.payment)}</td>
              <td>${money(row.principalPaid)}</td>
              <td>${money(row.interest)}</td>
              <td>${money(row.remaining)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderInstallment() {
  const result = state.installmentResult;
  $('tab-installment').innerHTML = `
    <article class="panel-block">
      <h2>分期試算（本息平均攤還）</h2>
      <form id="loan-form" class="form-grid">
        <label>名稱<input name="name" required value="示範貸款" /></label>
        <label>本金 P<input name="principal" type="number" min="1" step="0.01" required value="100000" /></label>
        <label>年利率 %<input name="rate" type="number" min="0" step="0.01" required value="0" /></label>
        <label>期數 n（月）<input name="periods" type="number" min="1" step="1" required value="12" /></label>
        <button class="btn primary" type="submit">開始試算</button>
      </form>
      <div id="loan-result" style="margin-top:16px">${scheduleTable(result)}</div>
      ${result ? `<button id="add-liability" class="btn" type="button" ${writable() ? '' : 'disabled'}>加入我的負債／分期清單</button>` : ''}
    </article>
    <article class="panel-block">
      <h2>多方案分期比較（2–3 組）</h2>
      <form id="compare-form" class="compare-grid">
        ${[1, 2, 3].map((index) => `
          <div class="card">
            <strong>方案 ${index}</strong>
            <label>本金<input name="p${index}" type="number" value="100000" /></label>
            <label>年利率 %<input name="r${index}" type="number" value="${index === 1 ? 0 : index === 2 ? 6 : 3}" /></label>
            <label>期數<input name="n${index}" type="number" value="${index === 3 ? 24 : 12}" /></label>
          </div>
        `).join('')}
      </form>
      <button id="compare-btn" class="btn primary" type="button" style="margin-top:12px">比較方案</button>
      <div class="table-wrap" style="margin-top:12px">
        <table>
          <thead><tr><th>方案</th><th>月付金</th><th>總還款</th><th>總利息</th></tr></thead>
          <tbody>
            ${state.compareResults.map((item) => `
              <tr>
                <td>${item.name}（${item.annualRatePercent}% / ${item.periods} 期）</td>
                <td>${money(item.monthlyPayment)}</td>
                <td>${money(item.totalPayment)}</td>
                <td>${money(item.totalInterest)}</td>
              </tr>
            `).join('') || '<tr><td colspan="4" class="muted">按下比較後顯示月付金與總利息差異</td></tr>'}
          </tbody>
        </table>
      </div>
    </article>
    <article class="panel-block">
      <h2>我的負債／分期清單</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>名稱</th><th>本金</th><th>年利率</th><th>期數</th><th>月付</th><th></th></tr></thead>
          <tbody>
            ${state.liabilities.map((item) => `
              <tr>
                <td>${item.name}</td>
                <td>${money(item.remainingPrincipal ?? item.principal)}</td>
                <td>${item.annualRatePercent}%</td>
                <td>${item.periods}</td>
                <td>${money(item.monthlyPayment)}</td>
                <td><button class="btn danger" data-del-loan="${item.id}" type="button" ${writable() ? '' : 'disabled'}>刪除</button></td>
              </tr>
            `).join('') || '<tr><td colspan="6" class="muted">尚未加入負債</td></tr>'}
          </tbody>
        </table>
      </div>
    </article>
  `;
  $('loan-form')?.addEventListener('submit', onCalcLoan);
  $('add-liability')?.addEventListener('click', onAddLiability);
  $('compare-btn')?.addEventListener('click', onCompare);
  document.querySelectorAll('[data-del-loan]').forEach((btn) => btn.addEventListener('click', () => onDeleteLoan(btn.dataset.delLoan)));
}

function renderAcl() {
  const owner = canManageAcl(state.role);
  $('tab-acl').innerHTML = `
    <article class="panel-block">
      <h2>權限設定</h2>
      <p class="muted">擁有者可新增其他 Email 為 <strong>read</strong>（唯讀）或 <strong>write</strong>（可寫）。驗收時可將老師帳號 willy117@gmail.com 加入。</p>
      <form id="acl-form" class="form-grid">
        <label>Email<input name="email" type="email" placeholder="willy117@gmail.com" ${owner ? '' : 'disabled'} /></label>
        <label>角色
          <select name="role" ${owner ? '' : 'disabled'}>
            <option value="read">read（可讀／唯讀）</option>
            <option value="write">write（可寫）</option>
          </select>
        </label>
        <button class="btn primary" type="submit" ${owner ? '' : 'disabled'}>新增／修改權限</button>
      </form>
      <div class="table-wrap" style="margin-top:12px">
        <table>
          <thead><tr><th>Email</th><th>角色</th><th></th></tr></thead>
          <tbody>
            ${state.grants.map((grant) => `
              <tr>
                <td>${grant.email}</td>
                <td><span class="badge ${grant.role}">${grant.role}</span></td>
                <td class="inline-actions">
                  <button class="btn" data-role-email="${grant.email}" data-next-role="${grant.role === 'read' ? 'write' : 'read'}" type="button" ${owner ? '' : 'disabled'}>改為 ${grant.role === 'read' ? 'write' : 'read'}</button>
                  <button class="btn danger" data-del-acl="${grant.email}" type="button" ${owner ? '' : 'disabled'}>移除</button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="3" class="muted">尚未授權其他帳號</td></tr>'}
          </tbody>
        </table>
      </div>
    </article>
  `;
  $('acl-form')?.addEventListener('submit', onSaveAcl);
  document.querySelectorAll('[data-del-acl]').forEach((btn) => btn.addEventListener('click', () => onDeleteAcl(btn.dataset.delAcl)));
  document.querySelectorAll('[data-role-email]').forEach((btn) => btn.addEventListener('click', () => onToggleAcl(btn.dataset.roleEmail, btn.dataset.nextRole)));
}

function render() {
  if (!state.user || !state.workspace) return;
  $('readonly-banner').classList.toggle('hidden', state.role !== 'read');
  $('user-label').textContent = `${state.user.displayName || ''} ${state.user.email}`;
  renderBookSwitcher();
  if (state.tab === 'overview') renderOverview();
  if (state.tab === 'cashflow') renderCashflow();
  if (state.tab === 'reports') renderReports();
  if (state.tab === 'markets') renderMarkets();
  if (state.tab === 'installment') renderInstallment();
  if (state.tab === 'acl') renderAcl();
}

async function onSeed() {
  if (!writable()) return;
  if (!confirm('將以官方期末測試資料覆寫目前收支、股票、外幣與預算，是否繼續？')) return;
  try {
    await loadOfficialSeed(state.viewingUid, state.role);
    showStatus('已載入期末測試資料，並將 willy117@gmail.com 設為可讀（擁有者操作時）。');
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onSaveCash(event) {
  event.preventDefault();
  const value = event.target.cashOverride.value;
  try {
    await saveWorkspaceFields(state.viewingUid, state.role, {
      cashOverride: value === '' ? null : toNumber(value),
    });
    showStatus(value === '' ? '現金已改回以收支結餘自動計算' : '已更新手動現金');
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onSaveTx(event) {
  event.preventDefault();
  const form = event.target;
  const amount = toNumber(form.amount.value);
  if (!isPositiveAmount(amount)) {
    showStatus('金額必須大於 0', true);
    return;
  }
  try {
    await saveTransaction(state.viewingUid, state.role, {
      id: state.editingTxId,
      date: form.date.value,
      type: form.type.value,
      category: form.category.value,
      name: form.name.value.trim(),
      amount,
    });
    state.editingTxId = null;
    showStatus('收支紀錄已儲存');
  } catch (error) {
    showStatus(error.message, true);
  }
}

function onFilterChange(event) {
  const form = event.currentTarget;
  const activeName = document.activeElement?.name;
  const selectionStart = document.activeElement?.selectionStart;
  state.cashflowFilters = {
    keyword: form.keyword.value,
    type: form.type.value,
    category: form.category.value,
    startDate: form.startDate.value,
    endDate: form.endDate.value,
  };
  renderCashflow();
  if (activeName) {
    const next = document.querySelector(`#filter-form [name="${activeName}"]`);
    if (next) {
      next.focus();
      if (typeof selectionStart === 'number' && next.setSelectionRange) {
        next.setSelectionRange(selectionStart, selectionStart);
      }
    }
  }
}

async function onDeleteTx(id) {
  if (!confirm('確定刪除此筆收支？')) return;
  try {
    await deleteTransaction(state.viewingUid, state.role, id);
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onSaveBudget(event) {
  event.preventDefault();
  const form = event.target;
  const categories = {};
  for (const category of EXPENSE_CATEGORIES) {
    const value = toNumber(form[`cat-${category}`].value);
    if (value > 0) categories[category] = value;
  }
  try {
    await saveWorkspaceFields(state.viewingUid, state.role, {
      budgets: {
        monthlyTotal: toNumber(form.monthlyTotal.value) || null,
        categories,
      },
    });
    showStatus('預算已儲存');
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onRefreshFx() {
  try {
    const result = await fetchExchangeRates();
    await saveWorkspaceFields(state.viewingUid, state.role, {
      rates: {
        ...ratesToTwd(),
        ...result.rates,
        source: 'api',
        provider: result.provider,
        updatedAt: result.updatedAt,
        fetchedAt: result.fetchedAt,
      },
    });
    showStatus(`匯率已更新：${result.updatedAt}`);
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onSaveRates(event) {
  event.preventDefault();
  const form = event.target;
  try {
    await saveWorkspaceFields(state.viewingUid, state.role, {
      rates: {
        ...ratesToTwd(),
        USD: toNumber(form.USD.value),
        JPY: toNumber(form.JPY.value),
        EUR: toNumber(form.EUR.value),
        source: 'manual',
        provider: '手動輸入',
        updatedAt: new Date().toISOString(),
      },
    });
    showStatus('已手動儲存匯率');
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onSaveStock(event) {
  event.preventDefault();
  const form = event.target;
  const shares = toNumber(form.shares.value);
  const price = toNumber(form.price.value);
  if (!isPositiveAmount(shares) || !isPositiveAmount(price)) {
    showStatus('股數與買入單價必須大於 0', true);
    return;
  }
  const existing = state.stocks.find((item) => item.id === state.editingStockId)
    || state.stocks.find((item) => item.symbol === form.symbol.value.trim() && item.market === form.market.value);
  const lots = [...(existing?.lots || []), { date: form.date.value, shares, price }];
  try {
    await saveStock(state.viewingUid, state.role, {
      id: existing?.id,
      symbol: form.symbol.value.trim().toUpperCase(),
      name: form.name.value.trim(),
      market: form.market.value,
      lots,
      currentPrice: existing?.currentPrice ?? price,
      priceDate: existing?.priceDate ?? form.date.value,
      priceSource: existing?.priceSource ?? 'manual',
    });
    state.editingStockId = null;
    showStatus('持股已更新');
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onManualPrice(event) {
  event.preventDefault();
  const form = event.target;
  const stock = state.stocks.find((item) => item.id === form.dataset.stockId);
  if (!stock) return;
  try {
    await saveStock(state.viewingUid, state.role, {
      ...stock,
      currentPrice: toNumber(form.price.value),
      priceDate: form.priceDate.value,
      priceSource: 'manual',
    });
    showStatus(`${stock.symbol} 現價已手動更新`);
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onQuote(id) {
  const stock = state.stocks.find((item) => item.id === id);
  if (!stock) return;
  showStatus(`正在查詢 ${stock.symbol} 參考現價…`);
  try {
    const quote = await fetchStockQuote(stock);
    await saveStock(state.viewingUid, state.role, {
      ...stock,
      currentPrice: quote.price,
      priceDate: quote.priceDate,
      priceSource: quote.source,
    });
    showStatus(`${stock.symbol} 參考現價 ${quote.price}，時間 ${quote.priceDate}`);
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onDeleteStock(id) {
  if (!confirm('確定刪除此持股？')) return;
  try {
    await deleteStock(state.viewingUid, state.role, id);
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onSaveFx(event) {
  event.preventDefault();
  const form = event.target;
  const amount = toNumber(form.amount.value);
  if (!isPositiveAmount(amount)) {
    showStatus('外幣數量必須大於 0', true);
    return;
  }
  try {
    await saveFxHolding(state.viewingUid, state.role, {
      id: form.currency.value,
      currency: form.currency.value,
      amount,
    });
    showStatus('外幣持有已更新');
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onDeleteFx(id) {
  try {
    await deleteFxHolding(state.viewingUid, state.role, id);
  } catch (error) {
    showStatus(error.message, true);
  }
}

function onCalcLoan(event) {
  event.preventDefault();
  const form = event.target;
  try {
    state.installmentResult = {
      name: form.name.value.trim(),
      ...amortizationSchedule(form.principal.value, form.rate.value, form.periods.value),
    };
    renderInstallment();
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onAddLiability() {
  const result = state.installmentResult;
  if (!result) return;
  try {
    await saveLiability(state.viewingUid, state.role, {
      name: result.name,
      principal: result.principal,
      annualRatePercent: result.annualRatePercent,
      periods: result.periods,
      monthlyPayment: roundMoney(result.monthlyPayment),
      totalPayment: roundMoney(result.totalPayment),
      totalInterest: roundMoney(result.totalInterest),
      remainingPrincipal: result.principal,
    });
    showStatus('已加入負債清單，並計入淨資產');
  } catch (error) {
    showStatus(error.message, true);
  }
}

function onCompare() {
  const form = $('compare-form');
  const plans = [1, 2, 3]
    .map((index) => ({
      name: `方案 ${index}`,
      principal: form[`p${index}`].value,
      annualRatePercent: form[`r${index}`].value,
      periods: form[`n${index}`].value,
    }))
    .filter((plan) => toNumber(plan.principal) > 0 && toNumber(plan.periods) > 0);
  try {
    state.compareResults = compareInstallments(plans.slice(0, 3));
    renderInstallment();
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onDeleteLoan(id) {
  try {
    await deleteLiability(state.viewingUid, state.role, id);
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onSaveAcl(event) {
  event.preventDefault();
  const form = event.target;
  try {
    await upsertGrant(state.viewingUid, state.role, form.email.value, form.role.value);
    showStatus('權限已更新');
    form.reset();
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onToggleAcl(email, role) {
  try {
    await upsertGrant(state.viewingUid, state.role, email, role);
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function onDeleteAcl(email) {
  try {
    await removeGrant(state.viewingUid, state.role, email);
  } catch (error) {
    showStatus(error.message, true);
  }
}

async function openBook(ownerUid) {
  if (state.unsubscribe) state.unsubscribe();
  state.viewingUid = ownerUid;
  state.workspace = null;
  const access = await loadAccess(ownerUid, state.user);
  state.role = access.role;
  if (access.role === 'unauthorized') {
    state.workspace = null;
    state.transactions = [];
    state.stocks = [];
    state.fxHoldings = [];
    state.liabilities = [];
    state.grants = [];
    $('readonly-banner').classList.add('hidden');
    showStatus('此帳號未被授權查看該帳本，因此不會顯示任何資料。', true);
    document.querySelectorAll('.panel').forEach((panel) => {
      panel.innerHTML = '<article class="panel-block"><h2>無法查看資料</h2><p class="muted">未登入或未被授權的帳號看不到任何帳本內容。</p></article>';
    });
    renderBookSwitcher();
    return;
  }
  state.unsubscribe = subscribeWorkspace(ownerUid, {
    onWorkspace(workspace) {
      state.workspace = workspace;
      render();
    },
    onCollection(name, rows) {
      if (name === 'acl') state.grants = rows;
      else state[name] = rows;
      render();
    },
    onError(error) {
      showStatus(error.message || '讀取資料失敗', true);
    },
  });
}

async function onLoggedIn(user) {
  state.user = user;
  $('login-view').classList.add('hidden');
  $('main-view').classList.remove('hidden');
  $('login-error').classList.add('hidden');
  try {
    await ensureOwnWorkspace(user);
    state.ownUid = user.uid;
    state.sharedBooks = await listSharedBooks(user.email);
    await openBook(user.uid);
  } catch (error) {
    showStatus(`無法載入帳本：${error.message}。請確認已部署 firestore.rules，且 Authentication 已啟用 Google 登入。`, true);
  }
}

function onLoggedOut() {
  if (state.unsubscribe) state.unsubscribe();
  Object.assign(state, {
    user: null,
    workspace: null,
    viewingUid: null,
    role: 'unauthorized',
    transactions: [],
    stocks: [],
    fxHoldings: [],
    liabilities: [],
    grants: [],
  });
  $('main-view').classList.add('hidden');
  $('login-view').classList.remove('hidden');
}

function bindShell() {
  $('login-btn').addEventListener('click', async () => {
    try {
      await loginWithGoogle();
    } catch (error) {
      $('login-error').textContent = friendlyAuthError(error);
      $('login-error').classList.remove('hidden');
    }
  });
  $('logout-btn').addEventListener('click', () => logout());
  $('tabs').addEventListener('click', (event) => {
    const tab = event.target.dataset.tab;
    if (tab) setTab(tab);
  });
  $('book-switcher').addEventListener('click', (event) => {
    const uid = event.target.dataset.book;
    if (uid) openBook(uid);
  });
}

async function boot() {
  bindShell();
  await completeRedirectLogin();
  watchAuth((user) => {
    if (user?.email) onLoggedIn(user);
    else onLoggedOut();
  });
}

boot();
