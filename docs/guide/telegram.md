# Telegram Bridge

`nexum telegram` relays a running [`nexum serve`](/guide/server) host to one Telegram chat, so you can start runs, answer approvals and cancel work from your phone. It is a client of the host like `nexum chat`: runs, policy, approvals, sandboxing and the audit trail all stay in the host. The bridge only relays.

## Setup

1. Create a bot with [@BotFather](https://t.me/BotFather) and copy its token. Use a **dedicated** bot: Telegram allows one poller per token, so a bot that another process polls (or has a webhook on) will not work here.
2. Find your numeric user id (for example by messaging [@userinfobot](https://t.me/userinfobot)) and the chat id to use (your private chat with the bot has the same id as your user id).
3. Set the three required variables (shell, `~/.nexum/.env`, or a trusted workspace `.env`):

| Variable                   | Purpose                                                |
| -------------------------- | ------------------------------------------------------ |
| `NEXUM_TELEGRAM_BOT_TOKEN` | Token of the dedicated bot                             |
| `NEXUM_TELEGRAM_CHAT_ID`   | The only chat the bridge answers in                    |
| `NEXUM_TELEGRAM_OWNER_IDS` | Comma-separated user ids allowed to command the bridge |

4. Start the host, then the bridge:

```bash
nexum serve         # needs DATABASE_URL + REDIS_URL; see deploy/local/README.md for a local stack
nexum telegram      # or: nexum telegram --url http://127.0.0.1:3777
```

The bridge refuses to start when a variable is missing or the owner list is empty, and when no host answers at the URL. It uses the same token discovery as other local clients (`NEXUM_SERVER_TOKEN`, else `~/.nexum/server-token` for a loopback host).

## Using it

| Message        | Effect                                                                     |
| -------------- | -------------------------------------------------------------------------- |
| any plain text | Starts a run with that goal in this chat's session                         |
| `/status`      | Host health, session and active run                                        |
| `/cancel`      | Cancels the active run                                                     |
| `/new`         | The next task starts a fresh session (conversation context is per session) |
| `/help`        | Lists the commands                                                         |

One run is active at a time; a task sent while one runs is refused until it ends or is cancelled. While a run works, a single status message shows the plan steps and the latest tools, updated at most every 3 seconds. The final answer arrives as a new message, split into 4,000-character parts when long.

**Approvals** (`run.approval.required`) arrive with **Approve** / **Deny** buttons, including a preview of what the action writes. **Clarifications** arrive with one button per option. Each prompt answers once. Runs are started as interactive with the default `approvalMode: "ask"`, so every confirmation the host's policy asks for is asked here. MCP elicitations (free-text input for an MCP server) cannot be answered from Telegram; the bridge says so and you can `/cancel`.

## Security

- Only updates from a user in `NEXUM_TELEGRAM_OWNER_IDS`, in `NEXUM_TELEGRAM_CHAT_ID`, are handled. Everything else gets no reply at all.
- The bot token is never logged.
- Anyone who controls an owner account can start runs and approve actions. Keep the owner list to yourself and treat the bot token like the server token.
- The host's policy still applies: Telegram approvals are the same confirmations the TUI or `nexum chat` would ask, and denial rules cannot be overridden from the chat.
