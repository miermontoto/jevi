CREATE TABLE `recipe` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`servings` real NOT NULL,
	`cooked_weight_g` real,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_recipe_user_name_key` ON `recipe` (`user_id`,`name_key`);--> statement-breakpoint
CREATE TABLE `recipe_item` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`recipe_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`food_ref` text NOT NULL,
	`source` text NOT NULL,
	`name` text NOT NULL,
	`brand` text,
	`grams` real NOT NULL,
	`kcal` real NOT NULL,
	`protein` real NOT NULL,
	`carbs` real NOT NULL,
	`fat` real NOT NULL,
	`fiber` real,
	`sugars` real,
	`sat_fat` real,
	`salt` real,
	`alcohol` real,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipe`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_recipe_item_recipe` ON `recipe_item` (`recipe_id`);--> statement-breakpoint
CREATE TABLE `saved_meal` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`slot` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_saved_meal_user` ON `saved_meal` (`user_id`);--> statement-breakpoint
CREATE TABLE `saved_meal_item` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`saved_meal_id` integer NOT NULL,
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
	FOREIGN KEY (`saved_meal_id`) REFERENCES `saved_meal`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_saved_meal_item_meal` ON `saved_meal_item` (`saved_meal_id`);--> statement-breakpoint
ALTER TABLE `user_food` ADD `name_key` text;--> statement-breakpoint
CREATE INDEX `idx_user_food_name_key` ON `user_food` (`user_id`,`name_key`);