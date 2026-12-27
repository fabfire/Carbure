/**
 * Balances Module
 *
 * Balances of the accounts of the household (GET /bank, every user), without the accounts
 * hidden in the Accounts tab. The balance of a synchronized account is the one its bank gave
 * at the last synchronization; the balance of a manual account is the sum of its transactions.
 *  - Home page, above the transactions (#652): the synchronized accounts with a known
 *    balance, and their total.
 *  - Balances tab: every account, grouped by owner (the name given to an account in the
 *    Accounts tab), then the transactions of one account for the month selected in the header.
 * The checking accounts come first; the totals are per currency.
 *
 * @module balancesModule
 */

import { sortAccounts } from './accountsModule.js';
import { currencySymbol } from '../utils/formatters.js';

/**
 * Synchronized accounts with a known balance, in the order given
 * @param {Array} accounts - Accounts of GET /bank
 * @returns {Array<{bankId: string, name: string, bank: string, balance: number, currency: string|null, at: string|null}>}
 */
export function syncedBalances(accounts) {
    return (Array.isArray(accounts) ? accounts : [])
        .filter(account => account && !account.manual && account.balance !== null && account.balance !== undefined
            && Number.isFinite(Number(account.balance)))
        .map(account => ({
            bankId: account.bankId,
            name: account.label || account.account_number,
            bank: account.bank_name,
            balance: Number(account.balance),
            currency: account.currency || null,
            at: account.balance_at || null
        }));
}

/**
 * Sum of the known balances by currency (an account without currency counts in the one of
 * the instance)
 * @param {Array<{balance: (number|null), currency?: (string|null)}>} accounts - Accounts
 * @param {string} fallback - Currency of the instance
 * @returns {Array<{currency: string, total: number}>} One total per currency, rounded to the
 *          cent; 0 in the currency of the instance when no balance is known
 */
export function totalsByCurrency(accounts, fallback) {
    const totals = new Map();
    for (const { balance, currency } of accounts) {
        if (balance !== null && balance !== undefined) {
            const key = currency || fallback;
            totals.set(key, (totals.get(key) || 0) + Number(balance));
        }
    }
    if (totals.size === 0) {
        totals.set(fallback, 0);
    }
    return [...totals].map(([currency, total]) => ({ currency, total: Math.round(total * 100) / 100 }));
}

/**
 * Totals of the home page, only when there are several accounts
 * @param {Array<{balance: number, currency: string|null}>} balances - Balances of syncedBalances()
 * @param {string} fallback - Currency of the instance
 * @returns {Array<{currency: string, total: number}>} One total per currency, rounded to the cent
 */
export function balanceTotals(balances, fallback) {
    return balances.length < 2 ? [] : totalsByCurrency(balances, fallback);
}

/**
 * Accounts grouped by owner, in the order of the names of the owners, the accounts of
 * nobody in a last group; each group has the totals of its known balances
 * @param {Array<{owner: (string|null), balance: (number|null)}>} accounts - Accounts (their order is kept)
 * @param {string} fallback - Currency of the instance
 * @returns {Array<{owner: (string|null), accounts: Array, totals: Array<{currency: string, total: number}>}>} The groups
 */
export function balancesByOwner(accounts, fallback) {
    const groups = new Map();
    for (const account of accounts || []) {
        const owner = account.owner || null;
        if (!groups.has(owner)) {
            groups.set(owner, []);
        }
        groups.get(owner).push(account);
    }
    return [...groups]
        .map(([owner, owned]) => ({ owner, accounts: owned, totals: totalsByCurrency(owned, fallback) }))
        .sort((a, b) => {
            if (a.owner === null || b.owner === null) {
                return (a.owner === null) - (b.owner === null);
            }
            return a.owner.localeCompare(b.owner);
        });
}

/** Filter of the accounts of nobody (an owner is never an empty text) */
export const NO_OWNER = '';

/**
 * Creates a balances module mixin for Vue components
 * @param {Function} getApiService - Function that returns the API service instance
 * @returns {Object} Vue mixin with balances data and methods
 */
export function createBalancesModule(getApiService) {
    return {
        data() {
            return {
                // Accounts shown, on the home page and in the tab: [{bankId, label, owner,
                // balance, currency, balance_at, manual...}]
                balanceAccounts: [],
                loadingBalances: false,
                // Owner whose accounts are shown: a name, NO_OWNER, or null for every account
                balanceOwnerFilter: null,
                // Account whose transactions are shown (null: the list of the accounts)
                balanceAccount: null,
                balanceTransactions: [],
                loadingBalanceTransactions: false,
                // Number of the last request of transactions: a late answer is ignored
                balanceRequest: 0
            };
        },

        computed: {
            /**
             * Home page: synchronized accounts with a known balance
             * @returns {Array}
             */
            accountBalances() {
                return syncedBalances(this.balanceAccounts);
            },

            /**
             * Home page: total of the balances, one per currency
             * @returns {Array<{currency: string, total: number}>}
             */
            accountBalanceTotals() {
                return balanceTotals(this.accountBalances, this.currency);
            },

            /**
             * Owners offered by the filter, in the order of the groups (nobody last)
             * @returns {Array<{key: string, owner: (string|null)}>}
             */
            balanceOwners() {
                return balancesByOwner(this.balanceAccounts, this.currency).map(group => ({ key: group.owner || NO_OWNER, owner: group.owner }));
            },

            /**
             * Accounts of the owner of the filter (every account without filter, or when
             * this owner has no account any more)
             * @returns {Array<Object>}
             */
            visibleBalanceAccounts() {
                const filter = this.balanceOwnerFilter;
                if (filter === null || !this.balanceOwners.some(o => o.key === filter)) {
                    return this.balanceAccounts;
                }
                return this.balanceAccounts.filter(a => (a.owner || NO_OWNER) === filter);
            },

            /**
             * Accounts shown, under their owner
             * @returns {Array<{owner: (string|null), accounts: Array, totals: Array}>}
             */
            balanceGroups() {
                return balancesByOwner(this.visibleBalanceAccounts, this.currency);
            },

            /**
             * Sum of the known balances of the accounts shown, one per currency
             * @returns {Array<{currency: string, total: number}>}
             */
            balancesTotals() {
                return totalsByCurrency(this.visibleBalanceAccounts, this.currency);
            }
        },

        methods: {
            /**
             * Loads the accounts and their balance, without those hidden in the Accounts tab
             * (a loan changes the total); a failure keeps those shown. In the Balances tab, the
             * account opened is refreshed too and a failure is told; on the home page, the
             * transactions report their own errors.
             * @returns {Promise<void>}
             */
            async loadBalances() {
                const apiService = getApiService();
                if (!apiService) {
                    return;
                }
                const home = this.activeTab === 'transactions';
                this.loadingBalances = true;
                try {
                    this.balanceAccounts = sortAccounts((await apiService.fetchAccounts()).filter(a => a.in_balances !== false));
                    if (this.balanceAccount && !home) {
                        const account = this.balanceAccounts.find(a => a.bankId === this.balanceAccount.bankId);
                        if (account) {
                            await this.openBalanceAccount(account, false);
                        } else {
                            this.closeBalanceAccount();
                        }
                    }
                } catch (error) {
                    if (home) {
                        console.warn('Balances not loaded:', error);
                    } else {
                        this.showToast(this.apiErrorText(error));
                    }
                } finally {
                    this.loadingBalances = false;
                }
            },

            /**
             * An amount with the symbol of its currency
             * @param {number} amount - The amount
             * @param {string|null} currency - ISO 4217 code, the one of the instance when null
             * @returns {string}
             */
            formatBalance(amount, currency) {
                const symbol = currency && currency !== this.currency
                    ? currencySymbol(currency, this.intlLocale)
                    : this.currencySymbol;
                return `${this.formatAmount(amount)} ${symbol}`;
            },

            /**
             * Shows the transactions of an account for the selected month, most recent first
             * @param {Object} account - Account of balanceAccounts
             * @param {boolean} focus - Move the focus to the title (opened by the user)
             * @returns {Promise<void>}
             */
            async openBalanceAccount(account, focus = true) {
                const request = ++this.balanceRequest;
                const same = this.balanceAccount && this.balanceAccount.bankId === account.bankId;
                this.balanceAccount = account;
                if (!same) {
                    this.balanceTransactions = [];
                    this.loadingBalanceTransactions = true;
                }
                if (focus) {
                    this.$nextTick?.(() => document.querySelector('.balance-detail-title')?.focus());
                }
                try {
                    const transactions = await getApiService().fetchAccountTransactions(account.bankId, this.selectedMonth, this.selectedYear);
                    if (request === this.balanceRequest) {
                        this.balanceTransactions = transactions;
                        // Icons of the rows: the categories of the transactions
                        this.ensureCategories();
                    }
                } catch (error) {
                    this.showToast(this.apiErrorText(error));
                } finally {
                    if (request === this.balanceRequest) {
                        this.loadingBalanceTransactions = false;
                    }
                }
            },

            /**
             * Back to the list of the accounts
             */
            closeBalanceAccount() {
                this.balanceRequest++;
                this.balanceAccount = null;
                this.balanceTransactions = [];
                this.loadingBalanceTransactions = false;
            },

            /**
             * Name of an account: the one given to it, else "BNP ···0001"
             * @param {Object} account - Account
             * @returns {string}
             */
            balanceAccountName(account) {
                return account.label || this.accountName(account);
            },

            /**
             * Where an account is held: "BNP ···0001", or a manual account
             * @param {Object} account - Account
             * @returns {string}
             */
            balanceAccountBank(account) {
                if (account.manual) {
                    return this.t('balanceManualAccount');
                }
                return `${String(account.bank_name).toUpperCase()} ···${String(account.account_number).slice(-4)}`;
            },

            /**
             * What the balance of an account is: its date, the sum of the transactions of a
             * manual account, or not known before the next synchronization
             * @param {Object} account - Account
             * @returns {string}
             */
            balanceDateText(account) {
                if (account.manual) {
                    return this.t('balanceManual');
                }
                if (account.balance === null || !account.balance_at) {
                    return this.t('balanceUnknown');
                }
                return this.t('balanceAt', { date: this.formatSyncDate(account.balance_at) });
            }
        }
    };
}
