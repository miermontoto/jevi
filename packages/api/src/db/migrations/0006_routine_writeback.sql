CREATE TABLE `routine_proposal` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`source` text NOT NULL,
	`weekly_proposal_id` integer,
	`routine_id` text NOT NULL,
	`routine_title` text,
	`exercise_id` text NOT NULL,
	`exercise_title` text,
	`basis` text NOT NULL,
	`change` text NOT NULL,
	`before_state` text NOT NULL,
	`evidence` text NOT NULL,
	`base_updated_at` integer,
	`status` text DEFAULT 'proposed' NOT NULL,
	`failure` text,
	`hevy_before_json` text,
	`hevy_response_json` text,
	`applied_at` integer,
	`hevy_derived` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`weekly_proposal_id`) REFERENCES `weekly_proposal`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_routine_proposal` ON `routine_proposal` (`user_id`,`routine_id`,`exercise_id`,`basis`);--> statement-breakpoint
CREATE INDEX `idx_routine_proposal_weekly` ON `routine_proposal` (`weekly_proposal_id`);