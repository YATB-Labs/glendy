-- Lookup tables go last: D1 enforces foreign keys, so dropping one while rows still reference it fails.
DROP TABLE `agent_call_ledger`;--> statement-breakpoint
DROP TABLE `agent_call_purchase`;--> statement-breakpoint
DROP TABLE `agent_call_balance`;--> statement-breakpoint
DROP TABLE `byom_subscription`;--> statement-breakpoint
DROP TABLE `carousel_charge`;--> statement-breakpoint
DROP TABLE `carousel_purchase`;--> statement-breakpoint
DROP TABLE `mcp_weekly_usage`;--> statement-breakpoint
DROP TABLE `wallet_ledger`;--> statement-breakpoint
DROP TABLE `wallet_topup`;--> statement-breakpoint
DROP TABLE `agent_call_entry_kind`;--> statement-breakpoint
DROP TABLE `byom_interval`;--> statement-breakpoint
DROP TABLE `wallet_entry_type`;--> statement-breakpoint
DROP TABLE `wallet_topup_status`;
