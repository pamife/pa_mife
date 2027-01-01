import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io } from "socket.io-client";

const owner = "100000000000000001", stranger = "100000000000000002", guildId = "100000000000000003";

async function main() {
  Object.assign(process.env, { JWT_SECRET: "live-events-test", ALLOWED_USER_ID: owner });
  const { broadcastEvent, initSocketIO } = await import("../src/backend/socket/socketManager");
  const server = createServer();
  initSocketIO(server);
  await once(server.listen(0, "127.0.0.1"), "listening");
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const connect = async (id?: string) => {
    const token = id && jwt.sign({ id, username: id, avatar: null }, process.env.JWT_SECRET!);
    const socket = io(url, { transports: ["websocket"], auth: { token } });
    const events: string[] = [];
    socket.onAny((name: string) => events.push(name));
    // The server sends the public status as soon as it accepts a client.
    await new Promise<void>(resolve => socket.once("botStatusChange", () => resolve()));
    return { socket, events };
  };
  const clients = await Promise.all([connect(owner), connect(stranger), connect()]);
  // Rooms are joined right after the public status, before this timer runs.
  await new Promise(resolve => setTimeout(resolve, 200));
  for (const client of clients) client.events.length = 0;

  const last = Promise.all(clients.map(({ socket }) => new Promise<void>(resolve => socket.once("botStatusChange", () => resolve()))));
  broadcastEvent("inviteCreate", { guildId, code: "secret" });
  broadcastEvent("updateProgress", { percent: 50 });
  broadcastEvent("botStatusChange", { ready: true });
  await last;

  const received = clients.map(({ events }) => events.filter(name => name !== "hostMetricsUpdate"));
  assert.deepEqual(received, [["inviteCreate", "updateProgress", "botStatusChange"], ["botStatusChange"], ["botStatusChange"]]);
  console.log("Live events reach the owner only; the public bot status reaches everyone.");
  process.exit(0);
}

main().catch(error => { console.error(error); process.exit(1); });
