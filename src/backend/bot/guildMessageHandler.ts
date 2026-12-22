import { Client, Events, Message } from "discord.js";
import { serializeModeration } from "../services/moderationService";
import { processAutoModMessage } from "./autoModHandler";
import { handleCountingEdit, handleCountingMessage } from "./countingHandler";
import { handleLevelingMessage } from "./levelingHandler";
import { inspectMessage } from "../openai/alerts";

export async function handleGuildMessage(message: Message) {
  // Application DMs have their own message listener.
  if (!message.guildId || message.author.bot || message.webhookId) return;

  const originalContent = message.content;
  let downstream: Promise<unknown> | undefined;
  await serializeModeration(`channel:${message.channelId}`, async () => {
    const deleted = await processAutoModMessage(message).catch(error => {
      console.error("[AutoMod] Could not process message:", error);
      return false;
    });
    if (deleted) return;
    inspectMessage?.(message);

    // Start Counting/Leveling in gateway order without holding up the channel for their Discord feedback.
    downstream = Promise.all([handleCountingMessage(message, originalContent), handleLevelingMessage(message)]);
  });
  await downstream;
}

export function setupGuildMessageHandler(client: Client) {
  client.on(Events.MessageUpdate, async (old, updated) => {
    if (!updated.guildId) return;
    if (updated.editedTimestamp && updated.editedTimestamp !== old.editedTimestamp) {
      void handleCountingEdit(updated);
    }
    try { const message = updated.partial ? await updated.fetch() : updated; await processAutoModMessage(message, true); }
    catch { console.warn("[AutoMod] Could not inspect edited message."); }
  });
  client.on(Events.MessageCreate, message => {
    void handleGuildMessage(message).catch(error => console.error("[Guild Messages] Processing failed:", error));
  });
}
