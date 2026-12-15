ALTER TABLE `consents` ADD `locale` text;--> statement-breakpoint
DELETE FROM `deletion_ledger` WHERE `id` NOT IN (SELECT min(`id`) FROM `deletion_ledger` GROUP BY `subject`, `scope`, `at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_deletion_ledger` ON `deletion_ledger` (`subject`,`scope`,`at`);
