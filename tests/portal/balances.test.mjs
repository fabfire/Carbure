// Balances: accounts grouped by owner and transactions of one account in the Balances tab, cards
// of the home page (portal/modules/balancesModule.js, #652)
import { mockFetch, json } from './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balancesByOwner, balanceTotals, createBalancesModule, NO_OWNER, syncedBalances, totalsByCurrency } from '../../portal/modules/balancesModule.js';
import { createApiService } from '../../portal/services/apiService.js';

const ACCOUNTS = [
    { bankId: '1@bnp', account_number: '1', bank_name: 'bnp', label: 'Compte joint', owner: null, balance: 100, balance_at: '2026-11-10 07:00:00', manual: false },
    { bankId: '2@bnp', account_number: '00002222', bank_name: 'bnp', label: null, owner: 'Paul', balance: -20.5, balance_at: '2026-11-10 07:00:00', manual: false },
    { bankId: '3@bnp', account_number: '3', bank_name: 'bnp', label: 'Livret', owner: 'Marie', balance: null, balance_at: null, manual: false },
    { bankId: 'M1@manual', account_number: 'M1', bank_name: 'manual', label: 'Espèces', owner: 'Marie', balance: 40, balance_at: null, manual: true },
];

/** A balances module bound to a fake component */
function balancesContext(api) {
    const module = createBalancesModule(() => api);
    const context = {
        ...module.data(), toasts: [], categoriesAsked: 0, selectedMonth: 11, selectedYear: 2026,
        activeTab: 'balances', currency: 'EUR',
        t: (key, params = {}) => `${key}${params.date ? ':' + params.date : ''}`,
        accountName: a => `${a.bank_name.toUpperCase()} ···${a.account_number.slice(-4)}`,
        formatSyncDate: value => value.slice(0, 10),
        apiErrorText: error => error.message,
        showToast(message) { this.toasts.push(message); },
        ensureCategories() { this.categoriesAsked++; },
    };
    for (const [name, method] of Object.entries(module.methods)) {
        context[name] = method.bind(context);
    }
    return context;
}

test('balancesByOwner: owners by name, the accounts of nobody last, totals of the known balances', () => {
    const groups = balancesByOwner(ACCOUNTS, 'EUR');
    assert.deepEqual(groups.map(g => [g.owner, g.accounts.map(a => a.bankId), g.totals]), [
        ['Marie', ['3@bnp', 'M1@manual'], [{ currency: 'EUR', total: 40 }]],
        ['Paul', ['2@bnp'], [{ currency: 'EUR', total: -20.5 }]],
        [null, ['1@bnp'], [{ currency: 'EUR', total: 100 }]],
    ]);
    assert.deepEqual(balancesByOwner(null, 'EUR'), []);
});

/** Computed values of the module for a filter (each one given those it reads) */
function filtered(balanceOwnerFilter) {
    const { computed } = createBalancesModule(() => null);
    const state = { balanceAccounts: ACCOUNTS, balanceOwnerFilter, currency: 'EUR' };
    state.balanceOwners = computed.balanceOwners.call(state);
    state.visibleBalanceAccounts = computed.visibleBalanceAccounts.call(state);
    return { ...state, groups: computed.balanceGroups.call(state), totals: computed.balancesTotals.call(state) };
}

test('the total of the household ignores the unknown balances', () => {
    const all = filtered(null);
    assert.deepEqual(all.totals, [{ currency: 'EUR', total: 119.5 }]);
    assert.deepEqual(all.balanceOwners, [{ key: 'Marie', owner: 'Marie' }, { key: 'Paul', owner: 'Paul' }, { key: NO_OWNER, owner: null }]);
});

test('the filter keeps the accounts of one owner, the total follows', () => {
    const marie = filtered('Marie');
    assert.deepEqual(marie.visibleBalanceAccounts.map(a => a.bankId), ['3@bnp', 'M1@manual']);
    assert.deepEqual(marie.groups.map(g => g.owner), ['Marie']);
    assert.deepEqual(marie.totals, [{ currency: 'EUR', total: 40 }]);

    const nobody = filtered(NO_OWNER);
    assert.deepEqual(nobody.visibleBalanceAccounts.map(a => a.bankId), ['1@bnp']);
    assert.deepEqual(nobody.totals, [{ currency: 'EUR', total: 100 }]);

    // An owner who has no account any more: every account
    assert.equal(filtered('Jean').visibleBalanceAccounts.length, 4);
});

test('texts of an account: its name, its bank, what its balance is', () => {
    const context = balancesContext(null);
    assert.equal(context.balanceAccountName(ACCOUNTS[0]), 'Compte joint');
    assert.equal(context.balanceAccountName(ACCOUNTS[1]), 'BNP ···2222');
    assert.equal(context.balanceAccountBank(ACCOUNTS[1]), 'BNP ···2222');
    assert.equal(context.balanceAccountBank(ACCOUNTS[3]), 'balanceManualAccount');
    assert.equal(context.balanceDateText(ACCOUNTS[0]), 'balanceAt:2026-11-10');
    assert.equal(context.balanceDateText(ACCOUNTS[2]), 'balanceUnknown');
    assert.equal(context.balanceDateText(ACCOUNTS[3]), 'balanceManual');
});

test('an account opened: its transactions of the selected month, then back to the list', async () => {
    const base = 'https://carbure.example.com/api';
    const calls = mockFetch(url => json(url.includes('/balance/transactions') ? [{ id: 7, label: 'CB', amount: -5 }] : ACCOUNTS));
    const context = balancesContext(createApiService(base, 't'));

    await context.loadBalances();
    assert.equal(context.balanceAccounts.length, 4);
    assert.equal(context.loadingBalances, false);

    await context.openBalanceAccount(context.balanceAccounts.find(a => a.bankId === '2@bnp'));
    assert.equal(calls.at(-1).url, `${base}/balance/transactions?account=2%40bnp&month=11&year=2026`);
    assert.deepEqual(context.balanceTransactions, [{ id: 7, label: 'CB', amount: -5 }]);
    assert.equal(context.loadingBalanceTransactions, false);
    assert.equal(context.categoriesAsked, 1);

    // The accounts reloaded (a synchronization, another month chosen in the header): the
    // open account stays open, its transactions asked for the selected month
    context.selectedMonth = 10;
    await context.loadBalances();
    assert.equal(context.balanceAccount.bankId, '2@bnp');
    assert.equal(calls.at(-1).url, `${base}/balance/transactions?account=2%40bnp&month=10&year=2026`);
    assert.equal(context.balanceTransactions.length, 1);

    context.closeBalanceAccount();
    assert.equal(context.balanceAccount, null);
    assert.deepEqual(context.balanceTransactions, []);
});

test('the list: the checking accounts first, then by name, without the accounts hidden in the Accounts tab', async () => {
    const accounts = [
        { ...ACCOUNTS[0], label: 'Zèbre' },
        { ...ACCOUNTS[1], label: 'Prêt maison', in_balances: false },
        { ...ACCOUNTS[2], label: 'Livret', in_balances: true },
        { ...ACCOUNTS[3], label: 'Courant', deposit: true },
        { ...ACCOUNTS[0], bankId: '5@bnp', label: 'Assurance vie', deposit: false },
    ];
    mockFetch(() => json(accounts));
    const context = balancesContext(createApiService('https://carbure.example.com/api', 't'));

    await context.loadBalances();
    assert.deepEqual(context.balanceAccounts.map(a => a.label), ['Courant', 'Assurance vie', 'Livret', 'Zèbre']);
});

// Home page: balances of the synchronized accounts (#652)
const BANK_ACCOUNTS = [
    { bankId: '111@bnp', account_number: '111', bank_name: 'bnp', label: 'Compte joint', manual: false, balance: -42.1, currency: 'EUR', balance_at: '2026-12-18 08:00:00' },
    { bankId: '222@bnp', account_number: '222', bank_name: 'bnp', label: null, manual: false, balance: 1000, currency: null, balance_at: '2026-12-18 08:00:00' },
    { bankId: '333@bnp', account_number: '333', bank_name: 'bnp', label: 'Jamais lu', manual: false, balance: null, currency: null, balance_at: null },
    { bankId: 'cash@manual', account_number: 'cash', bank_name: 'manual', label: 'Espèces', manual: true, balance: 12, currency: 'EUR', balance_at: null },
    { bankId: '444@wise', account_number: '444', bank_name: 'wise', label: 'Dollars', manual: false, balance: 10.5, currency: 'USD', balance_at: null },
];

test('syncedBalances keeps the synchronized accounts with a balance, named by their label or number', () => {
    assert.deepEqual(syncedBalances(BANK_ACCOUNTS).map(a => [a.bankId, a.name, a.balance, a.currency]), [
        ['111@bnp', 'Compte joint', -42.1, 'EUR'],
        ['222@bnp', '222', 1000, null],
        ['444@wise', 'Dollars', 10.5, 'USD'],
    ]);
    // An older server (no balance field), no answer
    assert.deepEqual(syncedBalances([{ bankId: '1@a', manual: false }]), []);
    assert.deepEqual(syncedBalances(null), []);
});

test('balanceTotals adds the balances by currency, the instance one for an account without', () => {
    assert.deepEqual(balanceTotals(syncedBalances(BANK_ACCOUNTS), 'EUR'), [
        { currency: 'EUR', total: 957.9 },
        { currency: 'USD', total: 10.5 },
    ]);
    // One account: its balance is the total
    assert.deepEqual(balanceTotals(syncedBalances(BANK_ACCOUNTS.slice(0, 1)), 'EUR'), []);
});

test('loadBalances reads GET /bank and keeps the balances shown when it fails', async () => {
    let api = { async fetchAccounts() { return BANK_ACCOUNTS; } };
    const module = createBalancesModule(() => api);
    const context = { ...module.data(), currency: 'EUR', activeTab: 'transactions' };
    Object.assign(context, module.methods);
    await context.loadBalances();
    assert.equal(module.computed.accountBalances.call(context).length, 3);

    api = { async fetchAccounts() { throw new Error('down'); } };
    const warn = console.warn;
    console.warn = () => {};
    try {
        await context.loadBalances();
    } finally {
        console.warn = warn;
    }
    // The same accounts, in the order of the lists (by name)
    assert.deepEqual(context.balanceAccounts.map(a => a.bankId).sort(), BANK_ACCOUNTS.map(a => a.bankId).sort());
    assert.equal(module.computed.accountBalances.call(context).length, 3);
});

test('formatBalance writes the symbol of the currency of the account', () => {
    const module = createBalancesModule(() => null);
    const context = {
        currency: 'EUR', currencySymbol: '€', intlLocale: 'en-US',
        formatAmount: amount => amount.toFixed(2),
    };
    assert.equal(module.methods.formatBalance.call(context, -42.1, 'EUR'), '-42.10 €');
    assert.equal(module.methods.formatBalance.call(context, 10.5, null), '10.50 €');
    assert.equal(module.methods.formatBalance.call(context, 10.5, 'USD'), '10.50 $');
});

test('an account hidden in the Accounts tab is neither on the home page nor in its total', async () => {
    const accounts = [
        { ...BANK_ACCOUNTS[0], in_balances: true },
        { ...BANK_ACCOUNTS[1], in_balances: true },
        { bankId: '999@bnp', account_number: '999', bank_name: 'bnp', label: 'Prêt maison', manual: false, balance: -150000, currency: 'EUR', in_balances: false },
    ];
    const module = createBalancesModule(() => ({ fetchAccounts: async () => accounts }));
    const context = { ...module.data(), ...module.methods, currency: 'EUR', activeTab: 'transactions' };
    await context.loadBalances();
    context.accountBalances = module.computed.accountBalances.call(context);
    assert.deepEqual(context.accountBalances.map(a => a.bankId), ['222@bnp', '111@bnp']);
    assert.deepEqual(module.computed.accountBalanceTotals.call(context), [{ currency: 'EUR', total: 957.9 }]);
});

test('the balance alerts and the balances keep their own accounts: opening the profile shows no hidden account', async () => {
    const { createNotificationsModule } = await import('../../portal/modules/notificationsModule.js');
    const { TAB_KINDS } = await import('../../portal/modules/changesModule.js');
    const loan = { ...BANK_ACCOUNTS[0], bankId: '999@bnp', label: 'Prêt maison', in_balances: false };
    const api = { fetchAccounts: async () => [BANK_ACCOUNTS[0], loan], fetchBalanceAlerts: async () => [] };
    const [balances, notifications] = [createBalancesModule(() => api), createNotificationsModule(() => api)];
    // Both mixins are in the same component: no name in common
    for (const part of ['methods', 'computed']) {
        assert.deepEqual(Object.keys(balances[part]).filter(name => name in notifications[part]), [], part);
    }
    assert.deepEqual(Object.keys(balances.data()).filter(name => name in notifications.data()), []);
    const context = { ...balances.data(), ...notifications.data(), ...balances.methods, ...notifications.methods, activeTab: 'transactions' };
    await context.loadBalances();
    await context.loadBalanceAlerts();
    assert.deepEqual(context.balanceAccounts.map(a => a.bankId), ['111@bnp']);
    // A hidden account can still be watched
    assert.deepEqual(context.balanceAlertAccounts.map(a => a.bankId), ['111@bnp', '999@bnp']);
    assert.ok(TAB_KINDS.transactions.includes('accounts') && TAB_KINDS.balances.includes('accounts'));
});

test('the totals of the tab are per currency, 0 in the one of the instance without any balance', () => {
    assert.deepEqual(totalsByCurrency(BANK_ACCOUNTS, 'EUR'), [{ currency: 'EUR', total: 969.9 }, { currency: 'USD', total: 10.5 }]);
    assert.deepEqual(totalsByCurrency([{ balance: null, currency: null }], 'EUR'), [{ currency: 'EUR', total: 0 }]);
});
