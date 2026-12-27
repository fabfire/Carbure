-- Fork: currency of the balances. The fork stores the balance since 2026-11-10_bank_account_owner_balance:
-- upstream's 2026-12-18_bank_account_balance finds this column and is recorded without being
-- run, so balance_currency, which it adds too, is missing. Added here, with the balance
-- widened as upstream has it (decimal(12,2) to decimal(15,2): no value changes). The balances
-- already read are kept; their currency is known after their next synchronization (NULL
-- until then: the one of the instance).
-- applied-if: SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bank_account' AND COLUMN_NAME = 'balance_currency'

ALTER TABLE `bank_account`
  MODIFY COLUMN `balance` decimal(15,2) DEFAULT NULL COMMENT 'Balance given by the bank at the last synchronization that read it',
  ADD COLUMN `balance_currency` char(3) DEFAULT NULL COMMENT 'ISO 4217 currency of the balance' AFTER `balance`,
  MODIFY COLUMN `balance_at` datetime DEFAULT NULL COMMENT 'When the balance was read';
