CREATE TABLE IF NOT EXISTS `client_item_rate_history` (
  `id` int AUTO_INCREMENT NOT NULL,
  `client_id` int NOT NULL,
  `item_id` int NOT NULL,
  `rate` decimal(12,3) NOT NULL,
  `effective_from` date NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `client_item_rate_history_id` PRIMARY KEY (`id`),
  CONSTRAINT `client_item_rate_history_client_fk` FOREIGN KEY (`client_id`) REFERENCES `client_names` (`id`),
  CONSTRAINT `client_item_rate_history_item_fk` FOREIGN KEY (`item_id`) REFERENCES `item_master` (`id`),
  CONSTRAINT `uq_client_item_rate_month` UNIQUE (`client_id`, `item_id`, `effective_from`)
);
