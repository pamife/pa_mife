# OpenAI Integration

Der vorhandene Discord-Client, Express auf Port 3001 und Prisma/SQLite reichen aus. Ein einzelner Discord-Server und `ALLOWED_USER_ID` sind die Vertrauensgrenze. Die Person muss auf diesem Server **Server verwalten** haben. Es gibt keine automatische Moderation. ChatGPT ruft Tools auf Anfrage ab. Proaktive Meldungen verschickt der Bot selbst, auch bei geschlossenem ChatGPT. Kein OpenAI-API-Schlüssel für MCP erforderlich.

## Inbetriebnahme auf Debian 13

1. Im Discord-Entwicklermodus die Server-ID und die gewünschten Channel-IDs kopieren. Für den Bot die bereits genutzten Intents **Server Members** und **Message Content** im Discord Developer Portal prüfen. DMs vom Bot zulassen. Das Konto und der Bot brauchen Sicht- und Leserechte für die ausgewählten Channels, für Nachrichten auch Senderechte. Zum Schließen und Wiederöffnen brauchen beide zusätzlich die nötigen Channel- und Rollenrechte.
2. Einen eigenen HTTPS-Host festlegen, z. B. `mcp.example.org`. In der **bestehenden** [Discord-Anwendung](https://discord.com/developers/applications) unter OAuth2 die Redirect-URL `https://mcp.example.org/oauth/discord` **ergänzen**. Den bisherigen Dashboard-Redirect behalten.
3. Den Abschnitt aus [.env.example](../.env.example) in der privaten `.env` ergänzen. Für einen ersten Test genügen folgende Werte mit eigener ID und Domain.

```dotenv
OPENAI_ENABLED=true
OPENAI_GUILD_ID=123456789012345678
OPENAI_MCP_ORIGIN=https://mcp.example.org
OPENAI_SOURCES=status,management
OPENAI_ACTIONS=
OPENAI_ALERTS=
OPENAI_API_ENABLED=false
```

4. Auf dem Host den Stand mit der Änderung ausrollen. Compose liest die vorhandene `.env` ein. Der bestehende Entrypoint sichert die DB vor dem Schemaabgleich. Dieselbe Datei `/data/guildpilot.db` erhält Management-Einträge, eine OAuth-Verbindung mit Token-Hashes, den Wartebeginn an Tickets und einen Audit-Index. Die SQL-Migration liegt für Installationen mit Prisma Migrate bei. Keine DB zurücksetzen. Im lokalen Windows-Betrieb vor dem Schemaabgleich `prisma/dev.db` bei gestopptem Bot sichern.

```sh
git pull --ff-only
docker compose build
docker compose up -d
docker compose ps
docker compose logs --tail=50 backend
```

5. Den HTTPS-Zugang wie unten begrenzen. Nach späteren Änderungen der `.env` genügt `docker compose up -d --force-recreate backend`. Bei ungültigen IDs, unbekannten Regeln oder widersprüchlichen Freigaben bleibt die Integration aus und das Backend protokolliert einen Hinweis.

## Kostenlos mit vorhandenem Tailscale auf Debian

Eine eigene Domain ist für [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) entbehrlich. Der Dienst macht die HTTPS-Adresse öffentlich. Die erste Aktivierung kann die Funnel-Berechtigung im Tailnet für alle Mitglieder freischalten. Vorher die Richtlinie prüfen. Diese Variante ersetzt den Cloudflare-Schritt.

Im Projektverzeichnis auf dem Host den Namen ermitteln und prüfen, ob bereits ein Dienst auf HTTPS-Port 443 liegt.

```sh
tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))'
tailscale serve status
```

In der privaten `.env` die ermittelte Adresse mit `https://` als `OPENAI_MCP_ORIGIN` eintragen und `OPENAI_MCP_UNIX=true` setzen. Die übrigen Einstellungen und die Discord-Rückleitung wie oben einrichten. Nach dem Build im Projektverzeichnis mit freiem HTTPS-Port 443 ausführen.

```sh
docker compose up -d --force-recreate backend
test -S "$PWD/data/openai-mcp.sock" && sudo tailscale funnel --bg "unix:$PWD/data/openai-mcp.sock"
tailscale funnel status
```

Nur den dedizierten Socket veröffentlichen. Er gehört zum selben Bot-Prozess und stellt ausschließlich die OAuth- und MCP-Routen bereit. Das Dashboard, Socket.IO und die Backend-Ports bleiben außerhalb des Tunnels. Die HTTPS-Prüfungen weiter unten mit dem Tailscale-Namen durchführen. Zum Abschalten dieser Regel `sudo tailscale funnel --https=443 off` verwenden.

## Erreichbarkeit mit Cloudflare Tunnel

Ein vorhandener oder auf dem Host installierter `cloudflared` kann den vorhandenen Host-Port 3101 erreichen. **Keine Portweiterleitung am Router.** Die bereits in Compose veröffentlichten Ports 3100/3101 auf das vertrauenswürdige Heimnetz bzw. Tailscale begrenzen. Kein Tunnel auf das ganze Backend oder auf Socket.IO. Für einen lokal verwalteten Tunnel die folgende Regel vor der abschließenden 404-Regel einfügen. DNS für den eigenen Host auf diesen Tunnel legen. Weitere Regeln dürfen diesen Host nicht auffangen.

```yaml
ingress:
  - hostname: mcp.example.org
    path: '^/(mcp|oauth/(authorize|discord|consent|token)|\.well-known/(oauth-protected-resource(/mcp)?|oauth-authorization-server))$'
    service: http://127.0.0.1:3101
    originRequest:
      httpHostHeader: mcp.example.org
  - service: http_status:404
```

Am Proxy HTTPS erzwingen, `Host` auf den konfigurierten Host setzen, `X-Forwarded-Proto: https` vertrauenswürdig setzen und `Authorization`, Cookies und MCP-Header weiterreichen. Kein vorgelagertes interaktives Login, keine Antwort-Caches, keine Protokollierung von Headern, Bodies oder OAuth-Querystrings. Der Hostname muss sich von der Dashboard-Domain unterscheiden. [Cloudflare-Ingress](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/)

```sh
cloudflared tunnel ingress validate
curl -i https://mcp.example.org/.well-known/oauth-protected-resource/mcp
curl -i https://mcp.example.org/.well-known/oauth-authorization-server
curl -i -H 'Content-Type: application/json' --data '{}' https://mcp.example.org/mcp
curl -i https://mcp.example.org/api/health
```

Erwartet werden zweimal 200 mit korrektem HTTPS-Issuer und Resource, dann 401 mit `WWW-Authenticate` und zuletzt 404. GET auf `/mcp` ergibt absichtlich 405. Erst bei erfolgreicher Prüfung verbinden.

## ChatGPT verbinden

Stand 14.12.2026 laut [OpenAI Help Center](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) und [Verbindungsanleitung](https://developers.openai.com/plugins/deploy/connect-chatgpt).

- OpenAI dokumentiert vollständige eigene MCP-Verbindungen einschließlich Schreibaktionen für **ChatGPT Business, Enterprise und Edu im Web**. Keine Zusage für private Tarife. Business erfordert Admin oder Owner. In Enterprise/Edu können Admins die Berechtigung **Create plugins with MCPs** per RBAC vergeben. Nur Admins/Owner können für den Workspace veröffentlichen. Unternehmensrichtlinien können den Zugriff weiter einschränken.
- Im aktuellen Menü **Plugins → + → Add custom MCP server** wählen. Kein vorheriges Aktivieren von Developer Mode erforderlich. In der alten Oberfläche **Settings → Apps → Create** und **Scan Tools** verwenden.
- Als Namen **OpenAI Integration**, als URL `https://mcp.example.org/mcp` und als Authentifizierung **OAuth** wählen. Bei Auswahl der Registrierung **Client ID Metadata Document (CIMD)** verwenden. Keine Discord-Zugangsdaten in ChatGPT eintragen. Risikohinweis prüfen, **Create as a plugin** wählen und die Tools kontrollieren.
- Mit dem Discord-Eigentümerkonto über den Browser anmelden. Server-ID und Freigaben prüfen, dann **Verbinden**. Nur selbst gestartete Verbindungen bestätigen. Die feste ChatGPT-Rückleitung lautet `https://chatgpt.com/connector_platform_oauth_redirect`. Sie gehört nicht ins Discord-Portal.
- Privat testen, z. B. „Zeige den Serverstatus und die offenen Aufgaben an.“ Für persönliche Nutzung den Entwurf privat lassen. Bei einer Workspace-Freigabe Zugriff und Aktionen auf das notwendige Minimum beschränken. Nach Änderungen von Quellen, Actions, Channels oder Modell erneut verbinden und die Tool-Liste über **Refresh** aktualisieren. Bestehende Workspace-Freigaben werden dadurch nicht automatisch erweitert.

## Freigaben

Eine bestehende Anmeldung mit `management:read` kann auch nach Aktivierung von Aktionen weiter lesen. Für Schreibanfragen ist zusätzlich `management:request` erforderlich. Die Tools in ChatGPT aktualisieren und die erweiterte Berechtigung bei Bedarf neu bestätigen. Falls ChatGPT die Standard-Scopes manuell abfragt, für beide Rechte `management:read management:request` verwenden. Die Freigabe per Discord-DM bleibt bei jedem Auftrag erforderlich.

Alle Listen sind kommasepariert. Leere Listen geben nichts frei. `OPENAI_MCP_ORIGIN` leer lassen, wenn ausschließlich Discord-Benachrichtigungen gewünscht sind. Die Origin hat keinen Pfad und keinen abschließenden Slash.

| Variable | Funktion |
| --- | --- |
| `OPENAI_SOURCES` | `status`, `management`, `tickets`, `applications`, `moderation`, `staff`, `messages`, `rules`, `events`, `updates`. Nur die ersten beiden sind voreingestellt. |
| `OPENAI_ALL_CHANNELS` | Standard `false`. Mit `true` gelten die aktivierten Quellen und `send_message` für alle zugänglichen Serverkanäle einschließlich privater und zukünftiger Kanäle. Ersetzt die Lese- und Sendelisten und erweitert aktivierte Ticketfunktionen auf alle Server-Tickets. Für Nachrichten gelten die Discord-Rechte von Bot und Eigentümer. Ticketverläufe bleiben separat, Bewerbungs- und Logkanäle sowie der Alarmkanal sind vor allgemeinen Nachrichtenabrufen geschützt. Private, archivierte und gesperrte Threads sind ausgenommen. Ankündigungen behalten ihre eigene Liste. Nach Änderung OAuth erneut verbinden. Jede Schreibaktion erfordert weiterhin eine DM-Bestätigung. |
| `OPENAI_CHANNELS` | Discord-IDs für Nachrichten, Kanalregeln, geplante Posts, Events mit Channel und einzeln freigegebene Tickets. Normale Text- und Ankündigungs-Channels. Für Staff-Richtlinien, Feedback oder Reports entsprechende Channels mit `messages` freigeben. |
| `OPENAI_TICKET_PANELS` | Optionale interne Panel-UUIDs. Gibt auch künftige Tickets dieser Panels für Ticket-Tools und Erinnerungen frei. Ohne Panel oder einzelne Channel-ID kein Zugriff. |
| `OPENAI_APPLICATION_QUESTIONS` | Nur explizit ausgewählte Fragen-UUIDs, höchstens fünf Antworten je Bewerbung. Sonst nur Formular, Nummer, Status, Fortschritt und Zeitpunkt. Keine Dateien oder Notizen. Staff und Builder über Formularnamen suchen. |
| `OPENAI_ACTIONS` | Nur einzeln gewünschte Werte aus `send_message,announce,reply_ticket,close_ticket,reopen_ticket,send_dm,create_item,update_item`. Auch mit Freigabe keine Lösch- oder Strafaktionen. |
| `OPENAI_SEND_CHANNELS`, `OPENAI_ANNOUNCEMENT_CHANNELS` | Getrennte Ziele für normale Nachrichten bzw. Ankündigungen. Ankündigungen werden direkt als Text gepostet, ohne Crosspost oder Ping. `send_dm` geht ausschließlich an den Eigentümer. |
| `OPENAI_RPM` | Maximal 40 Tool-Aufrufe pro Minute voreingestellt, 5–120 möglich. Zusätzlich 180 HTTP-Anfragen pro Minute für den Host und fünf Freigabeanfragen in zehn Minuten. |

Die internen IDs bei Bedarf auf dem Host mit diesem lesenden Befehl für den konfigurierten Server ermitteln.

```sh
docker compose exec -T backend node <<'JS'
const { PrismaClient } = require('@prisma/client')
const db = new PrismaClient()
const guildId = process.env.OPENAI_GUILD_ID
if (!guildId) throw Error('OPENAI_GUILD_ID fehlt')
Promise.all([
  db.ticketPanel.findMany({ where: { guildId }, select: { id: true, name: true } }),
  db.appForm.findMany({ where: { guildId }, select: { name: true, questions: { select: { id: true, label: true } } } })
]).then(data => console.dir(data, { depth: null })).finally(() => db.$disconnect())
JS
```

`rules` liefert die vorhandenen Regeltexte aus den Gemini-Einstellungen, ohne Gemini aufzurufen. `staff` zählt Ticket-, Bewerbungs- und Moderationsaktionen zusammengefasst. `updates` liefert Entwurfstitel und geplante Nachrichten. `events` enthält kommende Discord-Events. Für Reports, Bugs und Feedback stehen die ausgewählten Nachrichten und Management-Einträge zur Verfügung.

Management unterstützt `task,decision,issue,feature,report,bug,feedback,priority,event,update,rule,policy`, Status `open,planned,active,blocked,done`, Prioritäten `low,normal,high,critical` und optionale ISO-Zeitpunkte mit Zeitzone. Änderungen brauchen ID und aktuelle Revision. Standardmäßig erscheinen unerledigte Einträge. Listen liefern bis zu 15 Einträge mit `nextOffset`. Nachrichten werden live seitenweise von Discord geladen und auf 600 Zeichen gekürzt. Suchbegriffe filtern die geladene Seite. Auch eine leere Trefferliste kann mit `nextBefore` fortgesetzt werden.

**Jede Schreibaktion** erzeugt zunächst eine DM mit Ziel und Inhalt. Nur der Eigentümer kann innerhalb von fünf Minuten einmal freigeben oder ablehnen. Nach einem Neustart verfallen ausstehende Aufträge. `pending_discord_approval` bedeutet noch keinen Erfolg. Die DM zeigt das Ergebnis an. Bei unklarem Ausgang vor Wiederholung in Discord nachsehen. Das bestehende `AuditLog` enthält Auftrag, Ziel, Akteur und Ergebnis ohne Nachrichtentext.

## Benachrichtigungen und API

- `OPENAI_ALERTS=tickets,applications,reports,bugs,tasks,joins` aktiviert alle Regeln unabhängig von den MCP-Quellen. Nur benötigte Regeln wählen. Standardmäßig sind alle aus. `OPENAI_ALERT_CHANNEL` leer bedeutet Eigentümer-DM. Sonst einen dedizierten privaten Server-Textchannel angeben. Für `@everyone` muss **Kanal ansehen** explizit verweigert sein. Auch alle Rollenfreigaben prüfen. Dieser Channel darf nicht zugleich als Lese- oder Sendeziel eingetragen sein. Bei Zustellfehlern gibt es keinen öffentlichen Ersatz.
- `OPENAI_REPORT_CHANNELS` und `OPENAI_BUG_CHANNELS` sind Teilmengen von `OPENAI_CHANNELS`. Neue Nachrichten nach AutoMod lösen bei einem Treffer aus `OPENAI_URGENT_WORDS` einen Hinweis mit Discord-Link aus. Keine automatische Bewertung oder Sanktion. `OPENAI_JOINS_PER_MINUTE` meldet auffällige Beitrittszahlen ab 15. Neue Bewerbungen werden nach erfolgreichem Speichern gemeldet.
- Ein lokaler Abgleich beim Start und alle zehn Minuten prüft überfällige Aufgaben, kritische Reports/Bugs, offene Tickets ab `OPENAI_TICKET_MINUTES=240` und wartende Bewerbungen ab `OPENAI_APPLICATION_MINUTES=1440`. Bei alten Tickets ohne Zeitstempel wird eine fehlende erste Antwort über die vorhandenen Staff-Zähler geschätzt. Die bestehende Ticketlogik zählt auch andere Teilnehmer als den Ersteller als Antwortende.
- Der Abgleich fasst neu hinzugekommene Fälle in einer stillen Discord-Karte (Components V2) zusammen. Bei Tickets und Bewerbungen stehen bis zu zehn Fallnummern pro Kategorie dabei. Bereits gemeldete Fälle bleiben auch nach einem Neustart still, solange derselbe Zustand anhält. Beim ersten Abgleich nach dem Update wird der vorhandene Rückstand einmal gemeldet.
- `OPENAI_COOLDOWN_MINUTES=360` begrenzt Sofortmeldungen derselben Art über Neustarts hinweg. Dazu gehören neue Bewerbungen, Stichworttreffer und Beitrittswellen. Die Sammelmeldung folgt dem Zehn-Minuten-Abgleich.
- Optional `OPENAI_API_ENABLED=true`, `OPENAI_MODEL` auf ein verfügbares Responses-Modell und `OPENAI_API_KEY` auf einen eigenen Projekt-Key setzen. Mit Quelle `management` steht dann `analyze_management` zur Verfügung. Der Aufruf kann zusätzliche API-Kosten verursachen und verarbeitet höchstens zehn gekürzte offene Management-Einträge, maximal dreimal pro Stunde und Backend-Prozess, ohne Tools und mit `store: false`. [Datenverarbeitung bei OpenAI](https://developers.openai.com/api/docs/guides/your-data/)

## Sicherheit und Tests

Die OAuth-Verbindung ist für eine Person und einen Backend-Prozess ausgelegt. Discord bestätigt per `identify` die Identität. OAuth verwendet PKCE S256, festes [ChatGPT-CIMD](https://chatgpt.com/oauth/client.json), geprüfte Rückleitung, Issuer und Resource. Access Tokens gelten 30 Minuten, rotierende Refresh Tokens bis zu 30 Tage. Erneute Verbindung ersetzt die bisherige. Zum Widerruf `OPENAI_GRANT_VERSION` auf einen neuen, nie wiederverwendeten Wert setzen und das Backend neu erstellen. Zum Abschalten `OPENAI_ENABLED=false` setzen, Backend neu erstellen und die Tunnelregel entfernen. Backups der SQLite-Datei schützen.

Nur geeignete Quellen freigeben. Die Integration filtert typische Geheimnisse, Kontakte, Erwähnungen und Links. Freitext kann dennoch personenbezogene Angaben oder irreführende Anweisungen enthalten. Discord-Inhalte gelten als unvertrauenswürdige Daten. Es gibt keine automatische Ausführung daraus. Vor jeder Freigabe den vollständigen Auftrag lesen. ChatGPT erhält die abgerufenen Inhalte auch bei ausgeschalteter separater API.

`npm run test:openai` verwendet temporäres SQLite, lokales HTTP sowie simulierte Discord- und OpenAI-Antworten. `npm run test:migrations` prüft das Upgrade einschließlich Schemaabgleich. `npm run build` baut Backend und Frontend. Nach der Einrichtung zusätzlich mit einer Testaufgabe erst die Ablehnung, dann die Freigabe und den erneuten Abruf prüfen. Keine echten personenbezogenen Daten zum Testen verwenden.

Protokollreferenzen – [OpenAI OAuth](https://developers.openai.com/plugins/build/auth), [MCP Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), [Versionen](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning). Unterstützt werden JSON-Antworten auf Streamable HTTP mit `server/discover` (2026-07-28) und `initialize` (2025-03-26, 2025-06-18, 2025-11-25).
