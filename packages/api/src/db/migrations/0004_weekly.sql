CREATE TABLE `agent_opt_in` (
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `kind`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `user_goal` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`rate_pct` real NOT NULL,
	`targets` text,
	`hevy_derived` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `weekly_evaluation` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`week_start` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text DEFAULT 'evaluating' NOT NULL,
	`run_id` integer,
	`requeued` integer DEFAULT false NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`sent` text,
	`bundle_hash` text,
	`evaluation` text,
	`ai_model` text,
	`ai_provider` text,
	`reported_at` integer,
	`hevy_derived` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_weekly_evaluation_week` ON `weekly_evaluation` (`user_id`,`week_start`);--> statement-breakpoint
CREATE INDEX `idx_weekly_evaluation_user_run` ON `weekly_evaluation` (`user_id`,`run_id`);--> statement-breakpoint
CREATE TABLE `weekly_proposal` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`evaluation_id` integer NOT NULL,
	`kind` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'proposed' NOT NULL,
	`hevy_derived` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`evaluation_id`) REFERENCES `weekly_evaluation`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_weekly_proposal` ON `weekly_proposal` (`evaluation_id`,`kind`,`subject`);--> statement-breakpoint
CREATE INDEX `idx_weekly_proposal_user` ON `weekly_proposal` (`user_id`);--> statement-breakpoint
ALTER TABLE `rh_run` ADD `deadline_at` integer;