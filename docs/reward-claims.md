# Reward Claims

In the dashboard, open **Nachrichten & Embeds → Reward Claims** and enable the plugin if needed. Create the campaign, configure its roles and schedule, and save it as a draft. The Discord preview updates while you edit. To publish, choose a channel for a saved campaign and confirm publication.

The same campaigns are available in Discord:

1. Enable **Reward Claims** on the server's **Plugins** page in the dashboard if it is still disabled.
2. As a Discord administrator, run `/rewards` and choose **Create campaign**. The campaign ID is unique within the server and stays the same after creation. Use lowercase letters, digits and hyphens.
3. Use **Edit rules** to choose at least one reward role. Members must have every required role. Enter start and end times in UTC using `YYYY-MM-DD HH:MM`. A blank start opens claims on publication, a blank end keeps claims open, and a blank limit allows unlimited claims.
4. Use **Edit appearance** to set the hex accent, button text, optional emoji and button color. **Preview** shows the Components V2 announcement privately. **Publish** posts it to the selected text or announcement channel.
5. To reopen the control panel, use `/rewards` or `/rewards campaign:<id>`. Pause, resume or end the campaign from its panel. A campaign ends automatically at its deadline. Duplicate an existing campaign to create a draft with the same roles, limit and appearance. The copy has a new ID and a fresh schedule.

The bot needs **Manage Roles**, with its highest role above every reward role, and permission to view and send messages in the announcement channel. When choosing reward roles or publishing, those roles must also be below the administrator's highest role unless they own the server.

**Claims and stats** shows completed, pending, failed and reset claims. **Export CSV** includes claim history with Discord user IDs, UTC timestamps and role IDs. Use **Next CSV** if the export spans multiple files. **Reset a claim** frees one place and preserves its history and the member's current roles. Administrative changes and exports are recorded in the existing database audit log.

A claim reserves one place before the bot assigns any roles and completes after every reward role is present. If Discord fails partway through a multi-role grant, roles already assigned stay with the member and the place becomes available again. A retry applies any missing roles. The bot resumes interrupted reservations after reconnecting, including claims accepted just before the deadline. The announcement updates automatically at its start and end, and the bot checks the current status on every new claim.

Deploy with the repository's usual Prisma migration and Docker Compose procedure. Locally, run `npm run test:rewards` to exercise migrations, concurrency, restart recovery, deadlines and Discord role failures on a temporary SQLite database.
