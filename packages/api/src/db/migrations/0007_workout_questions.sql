CREATE TABLE `workout_evaluation` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`workout_id` text NOT NULL,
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
	`hevy_derived` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_workout_evaluation_workout` ON `workout_evaluation` (`user_id`,`workout_id`);--> statement-breakpoint
CREATE INDEX `idx_workout_evaluation_user_run` ON `workout_evaluation` (`user_id`,`run_id`);