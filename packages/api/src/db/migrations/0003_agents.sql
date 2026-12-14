CREATE TABLE `agent_food_ref` (
	`user_id` integer NOT NULL,
	`run_id` integer NOT NULL,
	`food_ref` text NOT NULL,
	`seen_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `run_id`, `food_ref`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `agent_reply` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`run_id` integer NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_agent_reply_user_run` ON `agent_reply` (`user_id`,`run_id`);--> statement-breakpoint
CREATE TABLE `meal_estimate` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`local_date` text NOT NULL,
	`slot` text NOT NULL,
	`input` text NOT NULL,
	`input_text` text,
	`status` text DEFAULT 'estimating' NOT NULL,
	`run_id` integer,
	`requeued` integer DEFAULT false NOT NULL,
	`proposal` text,
	`ai_model` text,
	`ai_provider` text,
	`meal_id` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`meal_id`) REFERENCES `meal`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_meal_estimate_user_date` ON `meal_estimate` (`user_id`,`local_date`);--> statement-breakpoint
CREATE INDEX `idx_meal_estimate_user_run` ON `meal_estimate` (`user_id`,`run_id`);--> statement-breakpoint
CREATE TABLE `runner_notice` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`runner_id` integer NOT NULL,
	`label` text,
	`created_at` integer NOT NULL,
	`dismissed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_runner_notice` ON `runner_notice` (`user_id`,`runner_id`);