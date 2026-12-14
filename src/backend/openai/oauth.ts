import { createHash, randomBytes } from "node:crypto";
import express, { RequestHandler, Router } from "express";
import cookieParser from "cookie-parser";
import { pluginDb as db } from "../services/pluginService";
import { budget, Config } from "./config";

const client = "https://chatgpt.com/oauth/client.json";
const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
const nonce = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const tokenPattern = /^[\w-]{43}$/;
const options = () => ({ redirect: "error" as const, signal: AbortSignal.timeout(8000) });

async function verifyClient() {
  // Never fetch a client-supplied URL.
  const response = await fetch(client, options());
  const doc = await response.json();
  return response.ok && doc.client_id === client && Array.isArray(doc.redirect_uris) &&
    doc.redirect_uris.includes(redirect) && doc.token_endpoint_auth_methods_supported?.includes("none");
}

async function discordOwner(code: string, callback: string, owner: string) {
  const body = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID!, client_secret: process.env.DISCORD_CLIENT_SECRET!,
    grant_type: "authorization_code", code, redirect_uri: callback,
  });
  const result = await fetch("https://discord.com/api/oauth2/token", { ...options(), method: "POST", body });
  if (!result.ok) return false;
  const { access_token } = await result.json();
  if (!access_token) return false;
  const user = await fetch("https://discord.com/api/users/@me", {
    ...options(), headers: { Authorization: "Bearer " + access_token },
  });
  return user.ok && (await user.json()).id === owner;
}

interface Flow {
  scope: string;
  state: string;
  challenge: string;
  cookie: string;
  expires: number;
}

export function oauth(router: Router, c: Config) {
  const issuer = c.origin, guildId = c.guildId, resource = issuer + "/mcp";
  const callback = issuer + "/oauth/discord";
  const read = "management:read", request = "management:request";
  const scopes_supported = c.enabled.length ? [read, request] : [read];
  // An installed client may still ask only for read after actions are enabled.
  // Bind each grant to exactly what was approved, including on token rotation.
  function parseScope(value: unknown) {
    if (value === undefined) return read;
    if (typeof value !== "string") return;
    const parts = value.trim().split(/ +/);
    if (!parts.every(s => scopes_supported.includes(s) || s === "offline_access")) return;
    return scopes_supported.filter(s => parts.includes(s)).join(" ") || undefined;
  }
  const grants = new Map<string, string>();
  for (const scope of c.enabled.length ? [read, request, read + " " + request] : [read]) {
    const writes = scope.includes(request);
    grants.set(scope, hash(JSON.stringify([issuer, client, guildId, c.owner, scope, c.reads, c.channels, c.panels,
      c.questions, writes ? c.enabled : [], writes ? c.send : [], writes ? c.announce : [], c.ai?.model, process.env.OPENAI_GRANT_VERSION,
      ...(c.allChannels ? ["all-channels", c.privateChannel] : [])])));
  }
  const bindings = [...grants.values()];
  const metadata = "/.well-known/oauth-protected-resource";
  const challenge = 'Bearer resource_metadata="' + issuer + metadata + '/mcp"';
  router.get([metadata, metadata + "/mcp"], (_, res) => res.json({
    resource, authorization_servers: [issuer], scopes_supported, bearer_methods_supported: ["header"],
  }));
  router.get("/.well-known/oauth-authorization-server", (_, res) => res.json({
    issuer, authorization_endpoint: issuer + "/oauth/authorize", token_endpoint: issuer + "/oauth/token",
    authorization_response_iss_parameter_supported: true, client_id_metadata_document_supported: true,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"], scopes_supported: [...scopes_supported, "offline_access"],
  }));

  const flows = new Map<string, Flow>(), consents = new Map<string, Flow>(), codes = new Map<string, Flow>();
  const cookie = "__Host-openai";
  const allowed = budget(12);
  router.get("/oauth/authorize", (req, res, next) => {
    const q = req.query;
    const scope = parseScope(q.scope);
    if (q.client_id !== client || q.redirect_uri !== redirect || q.response_type !== "code" ||
        q.resource !== resource || !scope || q.code_challenge_method !== "S256" ||
        typeof q.code_challenge !== "string" || !tokenPattern.test(q.code_challenge) ||
        typeof q.state !== "string" || !q.state || q.state.length > 2048) return res.sendStatus(400);
    if (!allowed()) return res.sendStatus(429);
    for (const map of [flows, consents, codes]) for (const [id, flow] of map) if (flow.expires <= Date.now()) map.delete(id);
    const flow = { scope, state: q.state, challenge: q.code_challenge, cookie: nonce(), expires: Date.now() + 300000 };
    void verifyClient().then(valid => {
      if (!valid) return res.sendStatus(403);
      const state = nonce();
      flows.set(state, flow);
      res.cookie(cookie, flow.cookie, { secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: 300000 });
      const params = new URLSearchParams({ client_id: process.env.DISCORD_CLIENT_ID!, response_type: "code",
        redirect_uri: callback, scope: "identify", state, prompt: "consent" });
      res.redirect("https://discord.com/oauth2/authorize?" + params);
    }).catch(next);
  });

  router.get("/oauth/discord", cookieParser(), (req, res, next) => {
    const { state, code } = req.query;
    const flow = typeof state === "string" && flows.get(state);
    if (!flow || flow.expires <= Date.now() || req.cookies[cookie] !== flow.cookie || typeof code !== "string") return res.sendStatus(403);
    flows.delete(String(state));
    void discordOwner(code, callback, c.owner).then(valid => {
      if (!valid) return res.sendStatus(403);
      const csrf = nonce();
      consents.set(csrf, flow);
      // Only validated enum values and a server-generated nonce enter the HTML.
      // Keep Origin on the same-site form POST, without forwarding the callback URL or its code.
      res.set("Referrer-Policy", "strict-origin");
      res.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; form-action 'self' https://chatgpt.com; base-uri 'none'");
      res.send('<!doctype html><meta charset="utf-8"><title>OpenAI Integration</title><h1>OpenAI Integration</h1>' +
        '<p>ChatGPT für Server ' + guildId + ' verbinden? Nur fortfahren, wenn du diese Verbindung selbst gestartet hast.</p>' +
        '<p>Bis zu 30 Tage Zugriff. Die bisherige Verbindung wird ersetzt.</p>' +
        (c.allChannels ? '<p>Alle zugänglichen Serverkanäle, auch private und zukünftige Kanäle. Geschützte Bereiche bleiben ausgenommen.</p>' : '') +
        '<p>Lesen und an ChatGPT übertragen – ' + c.reads.join(", ") + '</p><p>Einzeln per Discord-DM zu bestätigen – ' +
        (flow.scope.includes(request) ? c.enabled.join(", ") : "keine Aktionen") + '</p>' + (c.ai ? '<p>Management-Analyse über die OpenAI API aktiviert.</p>' : '') +
        '<form method="post" action="/oauth/consent"><input type="hidden" name="csrf" value="' + csrf +
        '"><button name="accept" value="yes">Verbinden</button> <button name="accept" value="no">Ablehnen</button></form>');
    }).catch(next);
  });

  const form = express.urlencoded({ extended: false, limit: "8kb", parameterLimit: 16, inflate: false });
  router.post("/oauth/consent", cookieParser(), form, (req, res) => {
    const flow = consents.get(req.body.csrf);
    if (req.get("origin") !== issuer || !flow || flow.expires <= Date.now() || req.cookies[cookie] !== flow.cookie) return res.sendStatus(403);
    consents.delete(req.body.csrf);
    res.clearCookie(cookie, { secure: true, path: "/" });
    const params = new URLSearchParams({ state: flow.state, iss: issuer });
    if (req.body.accept === "yes") {
      const code = nonce();
      codes.set(code, { ...flow, expires: Date.now() + 60000 });
      params.set("code", code);
    } else params.set("error", "access_denied");
    res.redirect(303, redirect + "?" + params);
  });

  async function exchange(input: Record<string, unknown>) {
    if (input.client_id !== client || input.resource !== resource) return;
    const access_token = nonce(), expires_in = 1800;
    const access = { accessHash: hash(access_token), accessUntil: new Date(Date.now() + expires_in * 1000) };
    const tokens = { access_token, token_type: "Bearer", expires_in };
    if (input.grant_type === "authorization_code") {
      const flow = typeof input.code === "string" && codes.get(input.code);
      if (!flow || (input.scope !== undefined && parseScope(input.scope) !== flow.scope) ||
          flow.expires <= Date.now() || input.redirect_uri !== redirect || typeof input.code_verifier !== "string" ||
          !/^[\w.~-]{43,128}$/.test(input.code_verifier) || hash(input.code_verifier) !== flow.challenge) return;
      codes.delete(String(input.code));
      const family = nonce(), refresh_token = family + "." + nonce();
      const grant = { ...access, binding: grants.get(flow.scope)!, familyHash: hash(family), refreshHash: hash(refresh_token), expiresAt: new Date(Date.now() + 30 * 86400000) };
      await db.openAIGrant.upsert({ where: { guildId }, create: { guildId, ...grant }, update: grant });
      return { ...tokens, scope: flow.scope, refresh_token };
    }
    if (input.grant_type !== "refresh_token" || typeof input.refresh_token !== "string" || !/^[\w-]{43}\.[\w-]{43}$/.test(input.refresh_token)) return;
    const family = input.refresh_token.split(".")[0], refresh_token = family + "." + nonce();
    const familyHash = hash(family);
    const row = await db.openAIGrant.findFirst({ where: { guildId, familyHash }, select: { binding: true } });
    const scope = [...grants].find(([, binding]) => binding === row?.binding)?.[0];
    if (!scope || (input.scope !== undefined && parseScope(input.scope) !== scope)) return;
    const where = { guildId, binding: grants.get(scope)!, familyHash };
    const updated = await db.openAIGrant.updateMany({
      where: { ...where, refreshHash: hash(input.refresh_token), expiresAt: { gt: new Date() } },
      data: { ...access, refreshHash: hash(refresh_token) },
    });
    if (updated.count) return { ...tokens, scope, refresh_token };
    // A replay of a rotated credential revokes its whole family.
    await db.openAIGrant.deleteMany({ where });
  }
  router.post("/oauth/token", form, (req, res, next) => {
    void exchange(req.body).then(tokens => tokens ? res.json(tokens) : res.status(400).json({ error: "invalid_grant" })).catch(next);
  });

  const authenticate: RequestHandler = (req, res, next) => {
    const token = req.get("authorization")?.match(/^Bearer ([\w-]{43})$/i)?.[1];
    const unauthorized = () => res.set("WWW-Authenticate", challenge + ', scope="' + read + '"' +
      (token ? ', error="invalid_token"' : '')).sendStatus(401);
    if (!token) return unauthorized();
    const now = new Date();
    void db.openAIGrant.findFirst({ where: { guildId, binding: { in: bindings }, accessHash: hash(token), accessUntil: { gt: now }, expiresAt: { gt: now } },
      select: { binding: true } }).then(row => {
        if (!row) return unauthorized();
        res.locals.canRequest = row.binding !== grants.get(read);
        next();
      }).catch(next);
  };
  const stepUp = challenge + ', scope="' + read + ' ' + request + '", error="insufficient_scope", error_description="Reconnect to request actions"';
  return { authenticate, read, request, stepUp };
}
