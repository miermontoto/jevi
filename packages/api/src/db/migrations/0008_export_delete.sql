CREATE TABLE `app_meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `runner_client` (
	`user_id` integer NOT NULL,
	`client_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `client_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `consents` ADD `locale` text;--> statement-breakpoint
DELETE FROM `deletion_ledger` WHERE `id` NOT IN (SELECT min(`id`) FROM `deletion_ledger` GROUP BY `subject`, `scope`, `at`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_deletion_ledger` ON `deletion_ledger` (`subject`,`scope`,`at`);--> statement-breakpoint
CREATE INDEX `idx_meal_item_user` ON `meal_item` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_recipe_item_user` ON `recipe_item` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_saved_meal_item_user` ON `saved_meal_item` (`user_id`);--> statement-breakpoint
INSERT INTO `app_meta` (`key`, `value`) VALUES ('instance_id', lower(hex(randomblob(16))));
