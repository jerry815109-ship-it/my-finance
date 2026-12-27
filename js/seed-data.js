import {
  OFFICIAL_TEACHER_EMAIL,
  officialTestBudgets,
  officialTestFxHoldings,
  officialTestStocks,
  officialTestTransactions,
} from './finance-core.js';

export function buildOfficialSeed(year = new Date().getFullYear()) {
  return {
    transactions: officialTestTransactions(year),
    stocks: officialTestStocks(year),
    fxHoldings: officialTestFxHoldings(),
    budgets: officialTestBudgets(),
    grants: [
      {
        email: OFFICIAL_TEACHER_EMAIL,
        role: 'read',
      },
    ],
    liabilities: [],
    cashOverride: null,
  };
}
