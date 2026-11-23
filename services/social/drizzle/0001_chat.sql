CREATE TABLE `messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`convo` text NOT NULL,
	`sender` text,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`data` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `messages_convo` ON `messages` (`convo`,`id`);--> statement-breakpoint
CREATE TABLE `chat_reads` (
	`user_id` text NOT NULL,
	`convo` text NOT NULL,
	`up_to` integer NOT NULL,
	PRIMARY KEY(`user_id`, `convo`)
);
