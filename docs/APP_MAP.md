# Application map

This map describes shared source with Mainnet defaults. The independent
[Shellnet build](../shellnet/README.md) substitutes network identifiers in copied
source, including the browser WASM engine. Screens and commands remain shared;
contracts, service state and data are separate.

This map is generated from the application source. Screen and command identifiers remain as code identifiers for review.

## Screens covered by the source map

- `about-platform`
- `ai-manager`
- `auto-lock`
- `data-privacy`
- `exchange-main`
- `help`
- `language`
- `main`
- `market-create`
- `market-event`
- `market-main`
- `notification-settings`
- `notifications-center`
- `rules`
- `settings`
- `wallet-activation`
- `wallet-backup`
- `wallet-batch-transfer`
- `wallet-code`
- `wallet-create`
- `wallet-dashboard`
- `wallet-enter`
- `wallet-forget`
- `wallet-history`
- `wallet-password`
- `wallet-restore`
- `wallet-seed`
- `wallet-settings`
- `wallet-start`
- `wallet-topup`
- `wallet-transfer`
- `web-features`

<!-- AUTO:BEGIN — раздел собирается командой node web/scripts/app-map.mjs, не править вручную -->

## Generated source inventory

This section is generated from the application source. Code identifiers are retained for review.

### Embedded application screens

| Screen | Source |
|---|---|
| `about-platform` | `web/src/generated/app/screens/about-platform.js` |
| `ai-manager` | `web/src/generated/app/screens/ai-manager.js` |
| `auto-lock` | `web/src/generated/app/screens/auto-lock.js` |
| `data-privacy` | `web/src/generated/app/screens/product-help.js` |
| `exchange-main` | `web/src/generated/app/screens/exchange-main.js` |
| `help` | `web/src/generated/app/screens/product-help.js` |
| `language` | `web/src/generated/app/screens/language.js` |
| `market-create` | `web/src/generated/app/screens/market-create.js` |
| `market-event` | `web/src/generated/app/screens/market-event.js` |
| `market-main` | `web/src/generated/app/screens/market-main.js` |
| `notification-settings` | `web/src/generated/app/screens/notification-settings.js` |
| `notifications-center` | `web/src/generated/app/screens/notifications-center.js` |
| `rules` | `web/src/generated/app/screens/rules.js` |
| `settings` | `web/src/generated/app/screens/settings.js` |
| `web-features` | `web/src/app-feature-entry.js` |

### Main-window screens

| Screen |
|---|
| `main` |
| `wallet-activation` |
| `wallet-backup` |
| `wallet-batch-transfer` |
| `wallet-code` |
| `wallet-create` |
| `wallet-dashboard` |
| `wallet-enter` |
| `wallet-forget` |
| `wallet-history` |
| `wallet-password` |
| `wallet-restore` |
| `wallet-seed` |
| `wallet-settings` |
| `wallet-start` |
| `wallet-topup` |
| `wallet-transfer` |

### Commands

| Command | Handler |
|---|---|
| `accept_private_invitation` | маркет: действие (`core/app-market-service.js`) |
| `ai_manager_ask` | общий (`core/app-feature-service.js`) |
| `buy_secondary_listing` | маркет: действие (`core/app-market-service.js`) |
| `cancel_event` | маркет: действие (`core/app-market-service.js`) |
| `check_wallet_code_update` | код кошелька (`core/app-settings-service.js`) |
| `claim_winnings` | маркет: действие (`core/app-market-service.js`) |
| `continue_market_settlement` | маркет: действие (`core/app-market-service.js`) |
| `copy_to_clipboard` | общий (`core/app-feature-service.js`) |
| `create_market_events_multi` | маркет: действие (`core/app-market-service.js`) |
| `create_private_bet` | маркет: действие (`core/app-market-service.js`) |
| `estimate_market_action_fee` | маркет (`core/app-market-service.js`) |
| `exchange_tokens_with_password` | обмен (`core/app-exchange-service.js`) |
| `finalize_event` | маркет: действие (`core/app-market-service.js`) |
| `financial_archive_action` | общий (`core/app-feature-service.js`) |
| `get_active_secondary_listings` | маркет (`core/app-market-service.js`) |
| `get_app_version` | общий (`core/app-feature-service.js`) |
| `get_creator_stats` | маркет (`core/app-market-service.js`) |
| `get_dispute_quote` | маркет (`core/app-market-service.js`) |
| `get_event_participant_counts` | маркет (`core/app-market-service.js`) |
| `get_exchange_operations` | обмен (`core/app-exchange-service.js`) |
| `get_exchange_preview` | обмен (`core/app-exchange-service.js`) |
| `get_exchange_rates` | обмен (`core/app-exchange-service.js`) |
| `get_invitation_rejection_quote` | маркет (`core/app-market-service.js`) |
| `get_listing_quote` | маркет (`core/app-market-service.js`) |
| `get_local_wallet_info` | общий (`core/app-feature-service.js`) |
| `get_market_activity_marker` | маркет (`core/app-market-service.js`) |
| `get_market_ban_status` | маркет (`core/app-market-service.js`) |
| `get_market_claim_quote` | маркет (`core/app-market-service.js`) |
| `get_market_config_values` | маркет (`core/app-market-service.js`) |
| `get_market_event` | маркет (`core/app-market-service.js`) |
| `get_market_events_page` | маркет (`core/app-market-service.js`) |
| `get_market_personal_page` | маркет (`core/app-market-service.js`) |
| `get_market_settlement_state` | маркет (`core/app-market-service.js`) |
| `get_my_bet` | маркет (`core/app-market-service.js`) |
| `get_platform` | общий (`core/app-feature-service.js`) |
| `get_private_invitation_ids` | маркет (`core/app-market-service.js`) |
| `get_private_invitation_quote` | маркет (`core/app-market-service.js`) |
| `get_publication_quote` | маркет (`core/app-market-service.js`) |
| `get_purchase_quote` | маркет (`core/app-market-service.js`) |
| `get_secondary_history` | маркет (`core/app-market-service.js`) |
| `get_user_trading_page` | маркет (`core/app-market-service.js`) |
| `get_wallet_balances` | маркет (`core/app-market-service.js`) |
| `get_wallet_info` | маркет (`core/app-market-service.js`) |
| `get_wallet_name` | общий (`core/app-feature-service.js`) |
| `get_web_creation` | маркет (`core/app-market-service.js`) |
| `get_web_creation_review` | маркет (`core/app-market-service.js`) |
| `get_web_profile` | маркет (`core/app-market-service.js`) |
| `get_web_secondary` | маркет (`core/app-market-service.js`) |
| `has_saved_admin_keys` | общий (`core/app-feature-service.js`) |
| `place_bet` | маркет: действие (`core/app-market-service.js`) |
| `plugin:PushNotificationPlugin\|check_permissions` | push браузера (`platform/app-web-push.js`) |
| `plugin:PushNotificationPlugin\|clear_wallet_challenge` | push браузера (`platform/app-web-push.js`) |
| `plugin:PushNotificationPlugin\|get_notification_permission_state` | push браузера (`platform/app-web-push.js`) |
| `plugin:PushNotificationPlugin\|get_token` | push браузера (`platform/app-web-push.js`) |
| `plugin:PushNotificationPlugin\|get_wallet_challenge` | push браузера (`platform/app-web-push.js`) |
| `plugin:PushNotificationPlugin\|open_notification_settings` | push браузера (`platform/app-web-push.js`) |
| `plugin:PushNotificationPlugin\|request_permissions` | push браузера (`platform/app-web-push.js`) |
| `plugin:opener\|open_url` | рамка (`platform/app-commands.js`) |
| `push_device_action` | общий (`core/app-feature-service.js`) |
| `register_creator_event_reminder` | маркет (`core/app-market-service.js`) |
| `reject_private_invitation` | маркет: действие (`core/app-market-service.js`) |
| `request_private_publication` | маркет: действие (`core/app-market-service.js`) |
| `resolve_event` | маркет: действие (`core/app-market-service.js`) |
| `resolve_wallet_name` | общий (`core/app-feature-service.js`) |
| `set_language` | общий (`core/app-feature-service.js`) |
| `start_exchange_sse` | обмен (`core/app-exchange-service.js`) |
| `start_market_sse` | маркет (`core/app-market-service.js`) |
| `start_market_subscription` | маркет (`core/app-market-service.js`) |
| `stop_exchange_sse` | обмен (`core/app-exchange-service.js`) |
| `submit_listing_action` | маркет: действие (`core/app-market-service.js`) |
| `trigger_timeout` | маркет: действие (`core/app-market-service.js`) |
| `upgrade_wallet_code_with_password` | код кошелька (`core/app-settings-service.js`) |
| `web_community` | маркет (`core/app-market-service.js`) |
| `web_notification_open` | общий (`core/app-feature-service.js`) |
| `web_notifications_flush` | общий (`core/app-feature-service.js`) |
| `web_notifications_sync` | общий (`core/app-feature-service.js`) |
| `web_sender_names` | общий (`core/app-feature-service.js`) |

### API routes

| Method | Path | Source |
|---|---|---|
| POST | `/api/ai-assistant/ask` | `media-server/server.js` |
| POST | `/api/archive/v1/account-history` | `media-server/archive-history-api.js` |
| POST | `/api/archive/v1/admin-challenge` | `media-server/archive-history-api.js` |
| POST | `/api/archive/v1/admin-notification-challenge` | `media-server/admin-notifications.js` |
| POST | `/api/archive/v1/admin-notification-confirm` | `media-server/admin-notifications.js` |
| POST | `/api/archive/v1/admin-notification-revoke` | `media-server/admin-notifications.js` |
| POST | `/api/archive/v1/admin-notification-settings` | `media-server/admin-notifications.js` |
| POST | `/api/archive/v1/admin-notification-status` | `media-server/admin-notifications.js` |
| POST | `/api/archive/v1/agent-check` | `media-server/agent-broker.js` |
| POST | `/api/archive/v1/agent-complete` | `media-server/agent-broker.js` |
| POST | `/api/archive/v1/agent-create` | `media-server/agent-broker.js` |
| POST | `/api/archive/v1/agent-delete` | `media-server/agent-broker.js` |
| POST | `/api/archive/v1/agent-list` | `media-server/agent-broker.js` |
| POST | `/api/archive/v1/agent-log` | `media-server/agent-broker.js` |
| POST | `/api/archive/v1/agent-next` | `media-server/agent-broker.js` |
| POST | `/api/archive/v1/agent-revoke` | `media-server/agent-broker.js` |
| POST | `/api/archive/v1/challenge` | `media-server/financial-archive.js` |
| POST | `/api/archive/v1/confirm` | `media-server/financial-archive.js` |
| POST | `/api/archive/v1/disconnect` | `media-server/financial-archive.js` |
| POST | `/api/archive/v1/exchange-put` | `media-server/archive-history-api.js` |
| POST | `/api/archive/v1/history` | `media-server/financial-archive.js` |
| POST | `/api/archive/v1/notification-feed` | `media-server/financial-archive.js` |
| POST | `/api/archive/v1/notification-history` | `media-server/archive-history-api.js` |
| POST | `/api/archive/v1/notification-push-config` | `media-server/financial-archive.js` |
| POST | `/api/archive/v1/notification-push-subscribe` | `media-server/financial-archive.js` |
| POST | `/api/archive/v1/notification-put` | `media-server/archive-history-api.js` |
| POST | `/api/archive/v1/notification-state` | `media-server/archive-history-api.js` |
| GET | `/api/archive/v1/wallet-stream` | `media-server/financial-archive.js` |
| GET | `/api/exchange/events` | `media-server/server.js` |
| GET | `/api/internal/chain-watcher/archive-status` | `media-server/server.js` |
| GET | `/api/internal/chain-watcher/creator-event-reminders` | `media-server/server.js` |
| POST | `/api/internal/chain-watcher/dispatch` | `media-server/server.js` |
| GET | `/api/internal/chain-watcher/wallets` | `media-server/server.js` |
| GET | `/api/market/events` | `media-server/server.js` |
| GET | `/api/market/read/v1/account` | `media-server/market-events-api.js` |
| POST | `/api/market/read/v1/community` | `media-server/community-api.js` |
| GET | `/api/market/read/v1/events` | `media-server/market-events-api.js` |
| GET | `/api/market/read/v1/likes` | `media-server/community-api.js` |
| POST | `/api/market/read/v1/private` | `media-server/market-events-api.js` |
| GET | `/api/market/read/v1/stream` | `media-server/market-events-api.js` |
| POST | `/api/mcp` | `media-server/server.js` |
| GET | `/api/network/events` | `media-server/server.js` |
| POST | `/api/push/v2/cancel` | `media-server/push-registry.js` |
| POST | `/api/push/v2/challenges` | `media-server/push-registry.js` |
| POST | `/api/push/v2/confirm` | `media-server/push-registry.js` |
| POST | `/api/push/v2/creator-event` | `media-server/push-registry.js` |
| POST | `/api/push/v2/disable` | `media-server/push-registry.js` |
| POST | `/api/push/v2/feed` | `media-server/push-registry.js` |
| POST | `/api/push/v2/preferences` | `media-server/push-registry.js` |
| POST | `/api/push/v2/recover` | `media-server/push-registry.js` |
| GET | `/api/web-readiness` | `media-server/server.js` |
| GET | `/health` | `media-server/server.js` |

### Contracts

| Contract |
|---|
| `ExchangeVault5.sol` |
| `PredictionMarketV5.sol` |
| `PrivateNoteV3.sol` |
<!-- AUTO:END -->
