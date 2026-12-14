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
CREATE UNIQUE INDEX `uq_agent_reply_user_run` ON `agent_reply` (`user_id`,`run_id`);--> statement-breakpoint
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
CREATE TABLE `meal_photo` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`estimate_id` integer NOT NULL,
	`n` integer NOT NULL,
	`sha256` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `meal_estimate`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_meal_photo_estimate_n` ON `meal_photo` (`estimate_id`,`n`);--> statement-breakpoint
CREATE INDEX `idx_meal_photo_user` ON `meal_photo` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_meal_photo_sha` ON `meal_photo` (`sha256`);--> statement-breakpoint
CREATE TABLE `oauth_access_token` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`client_id` text NOT NULL,
	`audience` text NOT NULL,
	`scope` text NOT NULL,
	`grant_json` text DEFAULT '{}' NOT NULL,
	`run_id` integer,
	`run_segment` integer,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `oauth_client`(`client_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_oauth_access_expires` ON `oauth_access_token` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_oauth_access_run` ON `oauth_access_token` (`run_id`);--> statement-breakpoint
CREATE TABLE `oauth_client` (
	`client_id` text PRIMARY KEY NOT NULL,
	`name` text,
	`redirect_uris_json` text NOT NULL,
	`grant_types_json` text NOT NULL,
	`token_endpoint_auth_method` text DEFAULT 'none' NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer
);
--> statement-breakpoint
CREATE TABLE `oauth_code` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`client_id` text NOT NULL,
	`redirect_uri` text NOT NULL,
	`code_challenge` text NOT NULL,
	`audience` text NOT NULL,
	`scope` text NOT NULL,
	`grant_json` text DEFAULT '{}' NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `oauth_client`(`client_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_oauth_code_expires` ON `oauth_code` (`expires_at`);--> statement-breakpoint
CREATE TABLE `oauth_refresh_token` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`client_id` text NOT NULL,
	`audience` text NOT NULL,
	`scope` text NOT NULL,
	`grant_json` text DEFAULT '{}' NOT NULL,
	`expires_at` integer NOT NULL,
	`replaced_by_hash` text,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `oauth_client`(`client_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_oauth_refresh_expires` ON `oauth_refresh_token` (`expires_at`);--> statement-breakpoint
CREATE TABLE `rh_run_event` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`tool` text,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `rh_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_rh_run_event_seq` ON `rh_run_event` (`run_id`,`seq`);--> statement-breakpoint
CREATE TABLE `rh_run_message` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`summary` text,
	`question_id` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `rh_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_rh_run_message_run` ON `rh_run_message` (`run_id`);--> statement-breakpoint
CREATE TABLE `rh_question` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`options_json` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`answer_option_id` text,
	`answer_text` text,
	`expires_at` integer NOT NULL,
	`answered_at` integer,
	`created_at` integer NOT NULL,
	`form_json` text,
	`answers_json` text,
	FOREIGN KEY (`run_id`) REFERENCES `rh_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_rh_question_run` ON `rh_question` (`run_id`);--> statement-breakpoint
CREATE INDEX `idx_rh_question_user` ON `rh_question` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_rh_question_status` ON `rh_question` (`status`);--> statement-breakpoint
CREATE TABLE `rh_run` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`public_id` text,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`input_text` text,
	`session_id` text,
	`model` text,
	`result` text,
	`cost_usd` real,
	`num_turns` integer,
	`tool_calls` integer,
	`error` text,
	`profile` text,
	`segment_tool_calls` integer,
	`segment` integer,
	`session_cost_base` real,
	`isolation` text,
	`runner_id` integer,
	`runner_label` text,
	`requires_json` text,
	`queued_at` integer NOT NULL,
	`claimed_at` integer,
	`started_at` integer,
	`last_heartbeat_at` integer,
	`ended_at` integer,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`subject_kind` text,
	`subject_id` integer,
	`hevy_derived` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_rh_run_user` ON `rh_run` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_rh_run_status` ON `rh_run` (`status`);--> statement-breakpoint
CREATE INDEX `idx_rh_run_runner` ON `rh_run` (`runner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_rh_run_public_id` ON `rh_run` (`public_id`);--> statement-breakpoint
CREATE TABLE `rh_runner` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`client_id` text NOT NULL,
	`machine_id` text,
	`name` text,
	`label` text,
	`backend` text DEFAULT 'claude_code' NOT NULL,
	`version` text,
	`backend_version` text,
	`slots` integer,
	`paused` integer DEFAULT false NOT NULL,
	`accepts` text DEFAULT 'all' NOT NULL,
	`max_slots` integer,
	`features_json` text,
	`backend_info_json` text,
	`confirmed_at` integer,
	`last_seen_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_rh_runner_user_client` ON `rh_runner` (`user_id`,`client_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_rh_runner_user_machine` ON `rh_runner` (`user_id`,`machine_id`) WHERE machine_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_rh_runner_user_seen` ON `rh_runner` (`user_id`,`last_seen_at`);--> statement-breakpoint
CREATE TABLE `rh_run_segment` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`runner_id` integer,
	`segment` integer NOT NULL,
	`profile` text NOT NULL,
	`claimed_at` integer NOT NULL,
	`ended_at` integer,
	`cost_delta_usd` real,
	`tool_calls` integer,
	`reported_status` text,
	`model` text,
	`effort` text,
	FOREIGN KEY (`run_id`) REFERENCES `rh_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_rh_run_segment` ON `rh_run_segment` (`run_id`,`segment`);--> statement-breakpoint
CREATE INDEX `idx_rh_run_segment_user_claimed` ON `rh_run_segment` (`user_id`,`claimed_at`);--> statement-breakpoint
CREATE INDEX `idx_rh_run_segment_runner_claimed` ON `rh_run_segment` (`runner_id`,`claimed_at`);--> statement-breakpoint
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