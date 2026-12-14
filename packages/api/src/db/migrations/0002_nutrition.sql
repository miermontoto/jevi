CREATE TABLE `day_log` (
	`user_id` integer NOT NULL,
	`local_date` text NOT NULL,
	`completeness` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `local_date`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `meal` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`local_date` text NOT NULL,
	`slot` text NOT NULL,
	`eaten_at` integer,
	`status` text DEFAULT 'confirmed' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_meal_user_date` ON `meal` (`user_id`,`local_date`);--> statement-breakpoint
CREATE TABLE `meal_item` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`meal_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`food_ref` text,
	`source` text NOT NULL,
	`name` text NOT NULL,
	`brand` text,
	`grams` real,
	`basis` text NOT NULL,
	`kcal` real NOT NULL,
	`protein` real NOT NULL,
	`carbs` real NOT NULL,
	`fat` real NOT NULL,
	`fiber` real,
	`sugars` real,
	`sat_fat` real,
	`salt` real,
	`alcohol` real,
	FOREIGN KEY (`meal_id`) REFERENCES `meal`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_meal_item_meal` ON `meal_item` (`meal_id`);--> statement-breakpoint
CREATE INDEX `idx_meal_item_user_ref` ON `meal_item` (`user_id`,`food_ref`);--> statement-breakpoint
CREATE TABLE `off_pending` (
	`ean` text PRIMARY KEY NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_off_pending_next` ON `off_pending` (`next_at`);--> statement-breakpoint
CREATE TABLE `off_product` (
	`ean` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`data` text,
	`fetched_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `off_seen` (
	`user_id` integer NOT NULL,
	`ean` text NOT NULL,
	`first_seen_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `ean`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `user_food` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`brand` text,
	`ean` text,
	`serving_g` real,
	`kcal` real NOT NULL,
	`protein` real NOT NULL,
	`carbs` real NOT NULL,
	`fat` real NOT NULL,
	`fiber` real,
	`sugars` real,
	`sat_fat` real,
	`salt` real,
	`alcohol` real,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_user_food_user` ON `user_food` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_user_food_ean` ON `user_food` (`user_id`,`ean`) WHERE ean is not null;--> statement-breakpoint
ALTER TABLE `audit_log` ADD `counts` text;