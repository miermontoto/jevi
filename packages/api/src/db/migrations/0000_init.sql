CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`action` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_audit_user_at` ON `audit_log` (`user_id`,`at`);--> statement-breakpoint
CREATE TABLE `auth_session` (
	`token` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`user_agent` text,
	`readonly` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_session_expires` ON `auth_session` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_session_user` ON `auth_session` (`user_id`);--> statement-breakpoint
CREATE TABLE `consents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`version` text NOT NULL,
	`text_sha256` text NOT NULL,
	`granted_at` integer NOT NULL,
	`withdrawn_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_consents_user` ON `consents` (`user_id`,`kind`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_consents_active` ON `consents` (`user_id`,`kind`) WHERE withdrawn_at is null;--> statement-breakpoint
CREATE TABLE `deletion_ledger` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`subject` text NOT NULL,
	`scope` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_deletion_subject` ON `deletion_ledger` (`subject`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`oidc_sub` text NOT NULL,
	`email` text,
	`name` text,
	`locale` text,
	`timezone` text,
	`units` text DEFAULT 'metric' NOT NULL,
	`bmr_sex` text,
	`birth_year` integer,
	`height_cm` real,
	`showcase` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_oidc_sub_unique` ON `users` (`oidc_sub`);