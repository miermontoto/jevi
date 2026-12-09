CREATE TABLE `hevy_connection` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`hevy_user_id` text NOT NULL,
	`username` text,
	`access_enc` text NOT NULL,
	`refresh_enc` text NOT NULL,
	`expires_at` integer NOT NULL,
	`scopes` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`events_watermark` integer,
	`events_page` integer,
	`events_walk_at` integer,
	`routines_synced_at` integer,
	`workouts_page` integer,
	`measurements_page` integer,
	`last_sync_at` integer,
	`last_active_at` integer,
	`connected_at` integer NOT NULL,
	`hevy_derived` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hevy_connection_hevy_user_id_unique` ON `hevy_connection` (`hevy_user_id`);--> statement-breakpoint
CREATE TABLE `hevy_routine` (
	`user_id` integer NOT NULL,
	`id` text NOT NULL,
	`title` text,
	`updated_at` integer,
	`payload_json` text NOT NULL,
	`synced_at` integer NOT NULL,
	`hevy_derived` integer DEFAULT true NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `hevy_stale_week` (
	`user_id` integer NOT NULL,
	`week_start` text NOT NULL,
	`marked_at` integer NOT NULL,
	`hevy_derived` integer DEFAULT true NOT NULL,
	PRIMARY KEY(`user_id`, `week_start`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `hevy_template` (
	`user_id` integer NOT NULL,
	`id` text NOT NULL,
	`title` text,
	`type` text,
	`primary_muscle_group` text,
	`secondary_muscle_groups` text,
	`equipment` text,
	`is_custom` integer DEFAULT false NOT NULL,
	`synced_at` integer NOT NULL,
	`hevy_derived` integer DEFAULT true NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `hevy_workout` (
	`user_id` integer NOT NULL,
	`id` text NOT NULL,
	`title` text,
	`start_time` integer,
	`end_time` integer,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`payload_json` text,
	`input_hash` text,
	`synced_at` integer NOT NULL,
	`hevy_derived` integer DEFAULT true NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_hevy_workout_start` ON `hevy_workout` (`user_id`,`start_time`);--> statement-breakpoint
CREATE TABLE `weight_entry` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`local_date` text NOT NULL,
	`kg` real NOT NULL,
	`fat_pct` real,
	`source` text NOT NULL,
	`hevy_derived` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_weight_entry` ON `weight_entry` (`user_id`,`local_date`,`source`);