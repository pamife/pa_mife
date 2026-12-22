# Minecraft punishment forum cases

GuildPilot mirrors trusted TGGPunish (BetterPunish) webhook messages to a staff forum. It creates one case per punishment ID within the configured guild and source channel. The starter shows the current state. Replies retain webhook history, and staff can add notes, files, and tags directly in the post. The module is disabled by default.

## Discord setup

1. Use a dedicated test server or private test channels first. Create a text channel for webhook logs and a forum for cases. In the forum, deny **View Channel** to **@everyone**, then grant access to the bot and the staff roles that may review cases. Keep any source logs containing sensitive material private.
2. Create the forum tags **Ban**, **Mute**, **Active**, **Expired**, **Revoked**, **Replaced**, and **Evidence**. Add **Under Review** and **Appealed** for staff as desired. Configure only the seven managed IDs. GuildPilot preserves manual tags and fills Discord's five applied slots in this order: manual tags, status, type, evidence. If staff occupy the available slots, some managed tags are omitted. The case summary continues to show the authoritative status. Leave Discord's **Require a tag** setting off so warnings and kicks can be recorded.
3. Use Discord Developer Mode to copy server, channel, and role IDs. To find tag IDs, read the forum channel object through the authenticated Discord **Get Channel** API and match names in `available_tags`. The webhook ID is the numeric segment immediately after `/webhooks/` in its existing URL. Keep the token in the Minecraft plugin. [Discord channel resource](https://docs.discord.com/developers/resources/channel#get-channel)
4. Enable **Message Content Intent** for the existing bot in the Discord Developer Portal, with Discord approval if required for the application. GuildPilot already requests Guild Messages and Message Content and disables case ingestion and delivery if the client falls back without the privileged intent. [Discord Message Content Intent](https://docs.discord.com/developers/events/gateway#message-content-intent)
5. Grant the bot these channel permissions. [Discord thread and forum permissions](https://docs.discord.com/developers/topics/threads#permissions)

| Channel | Bot permissions |
| --- | --- |
| Source text channel | View Channel, Read Message History |
| Cases forum | View Channel, Read Message History, Send Messages, Send Messages in Threads, Embed Links, Manage Threads |
| Optional private error channel | View Channel, Send Messages |

Manage Threads allows the bot to update moderated tags and restore archived posts. It stops on staff-locked posts. Administrator and Manage Webhooks are unnecessary for the bot. Staff who upload evidence need Attach Files.

## Configuration

Select the Discord server in the dashboard and open **Plugins → Minecraft-Fälle → Konfigurieren**. Select the punishment log channel, private forum, and its seven managed tags. Enter the numeric webhook IDs and server display name. Save the settings, then activate the plugin from the settings screen or plugin card. Changes apply while the backend is running. Each guild has its own settings.

- `roleIds` is an additional allowlist for non-administrators. An empty array uses the existing moderation **Cases** permission and roles alone. Staff also need forum access. Guild administrators may manage imports and repairs.
- `errorChannelId` is optional and must identify a separate private text channel. Diagnostics go to the server log and terminal failures and worker health errors can also go to that channel.
- `lookupLimit` sets the one-time recent source lookup for an incomplete case. It accepts 0 to 100 and defaults to 50. A later webhook or import can fill in the original issue record.
- `importLimit` sets the default message scan bound, from 1 to 1,000. It defaults to 100. `retries` sets automatic retries after the initial attempt, from 0 to 8, and defaults to 3.
- The backend imports an existing enabled `PUNISHMENT_CASES_CONFIG` into the dashboard on startup if the guild has no saved plugin settings. Dashboard settings then take precedence. Run one backend worker for each configured source.

## Supported webhook payloads

The parser was checked against the adjacent TGGPunish repository's `PunishmentNotification.java`, `PunishmentNotificationFormatter.java`, and `PunishmentService.java`. It accepts English and German default Components V2 notifications, including Text Displays within Sections, plus legacy embeds with recognized titles and fields or labeled lines in the description. Keep the source event label recognizable when customizing the webhook heading.

| Event | Source fields and behavior |
| --- | --- |
| Player banned / temporarily banned, Player muted / temporarily muted | ID, player, moderator, reason, duration, issue time, and expiration when supplied |
| Player shadow-muted / temporarily shadow-muted, Player voice muted | Same creation format and Mute tag |
| Player warned, Player kicked | Standalone Recorded cases |
| Punishment edited | Reason, Duration, or Moderator. Reads Changed, Before, After, and optional Expires. Preserves the issuing moderator separately |
| Proof added / removed | Applies the reported Total proofs count. Links supplied evidence fields and Discord attachments when present |
| Punishment expired | Expired status based on the source event |
| Punishment replaced | Replaced status. Links cases only for an explicitly identified replacement ID. The current TGGPunish implementation normally omits the new ID |
| Player unbanned, Player unmuted, Voice mute removed | Revoked status using the original punishment ID supplied by the plugin |
| Webhook test | Recognized diagnostic message, ignored |

For example, the Components V2 duration edit has a `Punishment edited` heading and lines such as `**Changed** · Duration`, `**Before** · 30d`, `**After** · 12h`, and `**Punishment ID** · MUTE-000466`. A legacy embed can use plain field names or lines such as `Punishment ID: MUTE-000466`. A timezone-less timestamp is displayed as supplied and uses the Discord message time for ordering. Unknown events and missing or invalid IDs are logged with the source message ID. The standard TGGPunish proof event supplies the count. The underlying evidence remains in Minecraft unless the webhook includes links or attachments.

## Private slash commands

| Command | Behavior |
| --- | --- |
| `/cases id:BAN-000487` | Shows the Minecraft case summary and links the available forum post |
| `/cases name:gijs_letink [page]` | Case-insensitive exact Minecraft player search, ten IDs per page |
| `/cases user` | Existing Discord moderation history for a Discord user |
| `/case find id`, `/case player name [page]` | Alternate commands for the same Minecraft lookups |
| `/case status` | Reports health, last successful sync, pending work, and recent failed cases |
| `/case sync id` | Queues safe reconciliation for one case |
| `/case sync id repair [message]` | Administrator-only recovery controls |
| `/case backfill action:preview [from] [to] [limit]` | Read-only preview of candidate events and existing case IDs |
| `/case backfill action:start [from] [to] [limit]` | Administrator starts a bounded import. Dates are inclusive UTC calendar dates in YYYY-MM-DD |
| `/case backfill action:pause`, `resume`, or `status` | Pause safely, resume a durable checkpoint, or read the import summary |

All responses are ephemeral. One import per configured source/forum/allowlist can run at a time. The worker processes a staged import from oldest to newest, up to one event per worker tick. A paused or interrupted import retains its cursor. Import status reports scanned-payload failures and persisted event outcomes. Discord delivery runs separately and its failures appear under `/case status`. A restart resumes a previously authorized running import. Use a bounded import to catch up on logs sent while the backend was offline.

## Recovery and limitations

SQLite stores case IDs, event receipts, Discord message IDs, and a pending-write flag before outbound creation or history sends. If a response is lost, the bot looks for a stable footer marker on a bot-authored message before sending again. It checks active posts and the latest 100 archived posts for an uncertain creation, and the latest 100 thread messages for uncertain history. Discord and SQLite lack a shared transaction. A missing marker in a bounded search leaves the write unresolved.

- Run ordinary `/case sync id` first. Unlock a staff-locked thread before retrying. GuildPilot restores the previous archive state when it can.
- If the bot cannot find an existing marker within the search window, locate the bot-authored post starter or history reply, copy its message ID, and use **Bind a recovered bot message by ID**. GuildPilot verifies the forum, bot author, marker, and pending write.
- Use **Retry uncertain sends after checking markers** only after verifying that the unresolved Discord write did not happen. Incorrect confirmation can duplicate Discord output.
- Use **Recreate a verified deleted post** if Discord confirms that the saved thread ID no longer exists. The new post is built from persisted webhook events. Staff messages in a deleted Discord post cannot be recovered from this module.
- Late events are replayed in source time order to compute the summary. Late replies display their original event time and log link but appear at the end of the Discord discussion. A correction to the same webhook message edits its bot history entry in place. Receipt matching uses message ID and payload slot, so a change of punishment ID or event kind in the same slot is rejected.
- Separate messages with identical normalized payload and timestamp are treated as duplicate deliveries. Without a source timestamp, identical payloads can be indistinguishable. Keep TGGPunish's timestamp and ID fields enabled. Evidence links may expire or require source access. GuildPilot never downloads evidence.
- Moving existing mappings to a different forum needs an explicit migration.

## Test, deploy, and roll back

1. Run `npm run test:punishment-cases` and `npm run build` locally. The module tests use a temporary SQLite database and mocked Discord calls.
2. Save and enable the module in the dashboard for the test webhook, source, and private forum. Run `/case status`. Verify that a staff account without forum access cannot use the case commands. Use `/cases name:` with a Minecraft player name and `/cases id:` with a punishment ID.
3. Emit a temporary ban from test Minecraft, then a different punishment for the same player. Confirm two posts with distinct IDs. Repeat the first source payload to verify that its case remains singular. Edit the duration and reason, add and remove proof, then expire or revoke the punishment. Verify the summary, event replies, tags, and original issuer. Add a staff note and a manual tag before a change and check that both survive. Run `/case sync` after restarting and check that history is unchanged.
4. Archive a test case and send an update. Check that the event appears and the post is archived again. Repeat with a locked post and check that it requires staff recovery. Run a small `/case backfill action:preview`, then an explicitly authorized test import. Check pause/resume and the final totals.
5. On Debian, deploy only when approved for the target channels. Run `git pull --ff-only`, `docker compose build`, and `docker compose up -d` on the host. The existing Compose backend entrypoint backs up SQLite under `data/backups` before additive schema synchronization. Migration `20261222010000_punishment_cases` adds four tables and their indexes. On migration-managed installs, back up the database first and run `npx prisma migrate deploy` against the intended database. Local `db push` installs can continue using their existing non-destructive workflow.
6. To roll back, disable **Minecraft-Fälle** in the dashboard for the guild. This preserves existing posts, mappings, and the journal. If you roll back to the original environment-configured implementation, also set `PUNISHMENT_CASES_ENABLED=false` before restarting. Retain the backup and database if rolling back application images. A version predating the case tables may refuse to sync the schema because removing those tables would lose data. In that case use the disabled backend or coordinate a backed-up database rollback.
