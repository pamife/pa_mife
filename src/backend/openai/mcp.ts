import express, { ErrorRequestHandler, Express, Request, Response } from "express";
import { lstatSync, unlinkSync } from "node:fs";
import { Client, Events } from "discord.js";
import { z } from "zod";
import { server, warning } from "./access";
import { budget, Config } from "./config";
import { oauth } from "./oauth";
import { readTools } from "./tools";
import { approvals } from "./actions";
import { alerts } from "./alerts";

const modern = "2026-07-28";
const legacy = ["2025-11-25", "2025-06-18", "2025-03-26"];
const supportedVersions = [modern, ...legacy];
const serverInfo = { name: "OpenAI Integration", version: "1.0.0" };
const info = { capabilities: { tools: {} }, instructions: warning };
const prefix = "io.modelcontextprotocol/";
const record = z.record(z.string(), z.unknown());
const rpc = z.strictObject({
  jsonrpc: z.literal("2.0"), id: z.union([z.int(), z.string().max(512)]).optional(),
  method: z.string().min(1).max(128), params: record.optional(),
});

// Dedicated HTTP listener for Tailscale Funnel. Never attach dashboard routes or Socket.IO.
function listenOnSocket(app: Express, path: string) {
  const previous = lstatSync(path, { throwIfNoEntry: false });
  if (previous?.isSocket()) unlinkSync(path);
  else if (previous) throw new Error("Socket path already in use");
  return app.listen(path);
}

export function funnelEndpoint(c: Config, getClient: () => Client) {
  const endpoint = express().disable("x-powered-by");
  // Tailscale's Unix proxy rewrites Host to localhost. Only trust it on this private socket.
  const host = new URL(c.origin).host;
  endpoint.use((req, res, next) => {
    if (req.get("host") === "localhost" && req.get("x-forwarded-host") === host) req.headers.host = host;
    next();
  });
  const start = mount(endpoint, c, getClient);
  endpoint.use((_, res) => res.sendStatus(404));
  return { endpoint, start };
}

export function install(app: Express, c: Config, getClient: () => Client) {
  if (!c.origin || process.env.OPENAI_MCP_UNIX !== "true") return mount(app, c, getClient);
  const { endpoint, start } = funnelEndpoint(c, getClient);
  const failed = () => console.warn("[OpenAI Integration] MCP-Socket nicht verfügbar.");
  try {
    listenOnSocket(endpoint, "/data/openai-mcp.sock").on("error", failed);
  } catch { failed(); }
  return start;
}

function mount(app: Express, c: Config, getClient: () => Client) {
  const tools = readTools(c);
  const approve = approvals(c, tools);
  const router = express.Router({ strict: true, caseSensitive: true });
  const traffic = budget(180), calls = budget(c.rate);
  if (c.origin) app.use((req, res, next) => {
    if (req.get("host") !== new URL(c.origin).host) return next();
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
    if (req.get("x-forwarded-proto") !== "https") return res.sendStatus(403);
    if (!traffic()) return res.set("Retry-After", "60").sendStatus(429);
    router(req, res, () => res.sendStatus(404));
  });
  const { authenticate, read, request, stepUp } = oauth(router, c);
  const actions = new Set<string>(c.enabled);
  const catalog = Array.from(tools, ([name, t]) => {
    const securitySchemes = [{ type: "oauth2", scopes: actions.has(name) ? [read, request] : [read] }];
    return {
      name, description: t.description, inputSchema: t.inputSchema, securitySchemes, _meta: { securitySchemes },
      annotations: { readOnlyHint: !t.write, destructiveHint: ["close_ticket", "reopen_ticket", "update_item"].includes(name),
        openWorldHint: !["management", "create_item", "update_item"].includes(name), idempotentHint: !t.write },
    };
  });

  async function handle(req: Request, res: Response) {
    const parsed = rpc.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
    const { id, method, params = {} } = parsed.data;
    const error = (code: number, message: string, status = 400, data?: unknown) =>
      res.status(status).json({ jsonrpc: "2.0", id, error: { code, message, data } });
    const meta = record.safeParse(params._meta).data;
    const version = req.get("MCP-Protocol-Version");
    const declared = meta?.[prefix + "protocolVersion"];
    const current = version === modern;
    if (version && !supportedVersions.includes(version)) {
      return error(-32022, "Unsupported protocol version", 400, { supported: supportedVersions, requested: version });
    }
    if ((declared !== undefined && declared !== version) ||
        ((current || req.get("Mcp-Method")) && req.get("Mcp-Method") !== method) ||
        ((current || req.get("Mcp-Name")) && req.get("Mcp-Name") !== (method === "tools/call" ? params.name : undefined))) {
      return error(-32020, "Header mismatch");
    }
    if (current && (!declared || !record.safeParse(meta?.[prefix + "clientCapabilities"]).success)) return error(-32602, "Invalid params");
    if (!current && (declared !== undefined || method === "server/discover")) return error(-32020, "Missing modern protocol headers");
    if (id === undefined) {
      if (!current && ["notifications/initialized", "notifications/cancelled"].includes(method)) return res.status(202).end();
      return error(-32600, "Invalid request");
    }
    const result = (value: object, extra?: object) => res.json({ jsonrpc: "2.0", id, result: current ?
      { ...value, resultType: "complete", _meta: { [prefix + "serverInfo"]: serverInfo, ...extra } } : { ...value, _meta: extra } });
    if (current && method === "server/discover") return result({ ...info, supportedVersions });
    if (!current && method === "initialize") {
      const v = params.protocolVersion;
      if (typeof v !== "string") return error(-32602, "Invalid params");
      return result({ ...info, serverInfo, protocolVersion: legacy.includes(v) ? v : legacy[0] });
    }
    if (!current && method === "ping") return result({});
    if (method === "tools/list") return result({ tools: catalog });
    if (method !== "tools/call") return error(-32601, "Method not found", current ? 404 : 200);
    const tool = typeof params.name === "string" && tools.get(params.name);
    if (!tool) return error(-32602, "Unknown tool", 200);
    if (!calls()) return res.set("Retry-After", "60").sendStatus(429);
    if (actions.has(params.name as string) && !res.locals.canRequest) {
      res.status(403).set("WWW-Authenticate", stepUp);
      return result({ isError: true, content: [{ type: "text", text: "Für Schreibanfragen bitte die Verbindung erneut autorisieren." }] },
        { "mcp/www_authenticate": [stepUp] });
    }
    try {
      const { guild } = await server(getClient(), c);
      const data = await tool.run(guild, params.arguments === undefined ? {} : params.arguments);
      return result({ content: [{ type: "text", text: JSON.stringify({ warning, data }) }] });
    } catch (e) {
      const text = e instanceof z.ZodError ? "Ungültige Parameter. Prüfe das Tool-Schema." :
        "Vorgang nicht bestätigt. Freigaben, Discord-Rechte, Datenstand und Limits prüfen.";
      return result({ isError: true, content: [{ type: "text", text }] });
    }
  }

  router.all("/mcp", (req, res, next) => {
    if (req.get("origin") !== undefined && ![c.origin, "https://chatgpt.com"].includes(req.get("origin")!)) return res.sendStatus(403);
    if (req.method !== "POST") return res.set("Allow", "POST").sendStatus(405);
    if (!req.is("application/json")) return res.sendStatus(415);
    next();
  }, authenticate, express.json({ limit: "16kb", inflate: false }), (req, res, next) => {
    void handle(req, res).catch(next);
  });
  const failure: ErrorRequestHandler = (err, _, res, _next) => {
    if (err?.type === "entity.parse.failed") return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    res.sendStatus([400, 413, 415].includes(err?.status) ? err.status : 503);
  };
  router.use(failure);
  return () => {
    const client = getClient();
    if (c.enabled.length && c.origin) client.on(Events.InteractionCreate, i => {
      if (i.isButton() && i.customId.startsWith("openai:")) void approve(i).catch(() => console.warn("[OpenAI Integration] Freigabe fehlgeschlagen."));
    });
    if (c.alerts.length) {
      const { start } = alerts(client, c);
      if (client.isReady()) start();
      else client.once(Events.ClientReady, start);
    }
  };
}
