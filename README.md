# MCP Gateway

[![CI](https://github.com/mustarishafiq/mcp-gateway/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mustarishafiq/mcp-gateway/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Turn any HTTP API into an MCP server.** Many systems have an API but no MCP support, so they cannot be used from Claude, ChatGPT, Cursor and other AI apps. MCP Gateway sits in between: import the API once, choose which endpoints the AI may use, and get an MCP URL that works in any compatible client. The original system does not need to change.

![Live map: systems on the left, the gateway in the middle, AI apps on the right](docs/images/live-map.gif)

*All names and figures in these screenshots are sample data.*

## Contents

- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [A tour of the system](#a-tour-of-the-system)
- [Live display for a TV](#live-display-for-a-tv)
- [Install with Docker](#install-with-docker)
- [Connect an AI app](#connect-an-ai-app)
- [Configuration](#configuration)
- [Security](#security)
- [Limits of this version](#limits-of-this-version)
- [Development](#development)
- [License](#license)

## What it does

| Area | Features |
|---|---|
| **Import** | OpenAPI 3, Swagger 2 and Postman v2 collections (by URL or file), a pasted cURL command, or manual entry |
| **Tools** | Each endpoint becomes one MCP tool. Rename it, describe it for the AI, set fixed values, test it and switch it on or off |
| **API authentication** | API key (header or query), fixed Bearer token, or username and password (Basic), plus extra headers |
| **Clients** | One MCP URL per system over Streamable HTTP, with OAuth login. Personal tokens for apps without OAuth |
| **Access control** | Admin and member roles, access per system, and separate read and write permission |
| **Monitoring** | 24-hour charts, success rate, most used tools and a call log you can filter by system or failures |
| **Live display** | A full-screen map for a TV that shows every call as it happens |
| **Interface** | Animated dashboard for desktop, tablet and mobile from 320px. Respects the "reduce motion" setting |

## How it works

```mermaid
flowchart LR
  A[Claude] --> G
  B[ChatGPT] --> G
  C[Cursor and others] --> G
  G{{MCP Gateway}} --> X[Warehouse API]
  G --> Y[CRM API]
  G --> Z[Invoicing API]
  G --- D[(PostgreSQL)]
```

When the AI uses a tool:

1. The client calls the MCP URL of the system with its own access token.
2. The gateway checks the token, the user, their access to that system, and whether the tool is allowed.
3. It validates the input, builds the HTTP request and adds the stored API credential. The AI never sees the credential.
4. It calls the API, removes the credential from the response if the API echoed it, and shortens very large responses.
5. It returns the result to the AI and records the call in the log.

### Roles

| | Admin | Member |
|---|---|---|
| Add and edit systems, tools and credentials | Yes | No |
| Manage users | Yes | No |
| Connect AI apps | All systems | Assigned systems only |
| See the call log | Everyone's calls | Own calls only |

## A tour of the system

### Log in

The first visit asks for a setup code from the server log and creates the admin account. After that, users log in here.

![Login page](docs/images/login.png)

### Systems

The live map shows which systems are plugged in and which AI apps are connected. Every system has its own colour, tool count and 24-hour activity.

![Systems page](docs/images/systems.png)

### Add a system

Three steps: choose a source, pick endpoints, then enter the base URL and credential. `GET` endpoints are preselected. A short list of tools works best, because too many can confuse the AI.

![Choosing endpoints while adding a system](docs/images/add-system.png)

### Tools

Read tools are on from the start. Write tools stay off until an admin turns them on.

![Tools of one system](docs/images/tools.png)

Any tool can be tested against the real API before the AI uses it. The cable turns green on success and red on failure.

![Testing a tool](docs/images/test-tool.png)

### Connect

Each system has its own MCP URL, with steps for Claude, Claude Code, ChatGPT, Cursor and others.

![Connect tab](docs/images/connect.png)

The user then approves the app and chooses **Read only** or **Read and write**.

![Approval page for a new connection](docs/images/consent.png)

### Connections

See every connected app and disconnect it at any time. Access stops immediately.

![Connections page](docs/images/connections.png)

### Log

Call volume, success rate, typical response time and most used tools, followed by the details of each call.

![Log page](docs/images/log.png)

### Users

Add staff and choose which systems each person can use.

![Users page](docs/images/users.png)

### Tablet and mobile

Pop-ups become panels: from the right on tablets, from the bottom on phones.

![Tablet and mobile layouts, with panels open](docs/images/responsive.png)

## Live display for a TV

Open `/tv` to show the gateway at work on a big screen. Each moving light is a real tool call: it leaves the AI app, passes through the gateway, reaches the system, and comes back green for success or red for failure. Lights, glow and colour get livelier as calls increase.

When no call has come in for 20 seconds, the display changes scenes by itself:

- **Replay:** the calls of the last 24 hours, played back in under a minute. It is always labelled "Replay" so nobody mistakes it for live activity.
- **Close-up:** one of the busiest systems, with its calls per hour and most used tools.
- **The last 24 hours:** a clock face of calls per hour, with the busiest hour, success rate and typical time.

A new call brings the live map back immediately.

![Live display showing calls travelling between AI apps and systems](docs/images/tv.gif)

**Connect a TV**

1. On the TV, open the web browser and go to `https://mcp.example.com/tv`. A 6-character code appears.
2. On your phone or computer, go to **Log → TV display → Connect a TV** and enter the code.

The TV starts by itself, so nobody has to type a password with a remote control. An admin who is already logged in can also open `/tv` directly.

- **What it shows:** company name, system names, app or token names, tool names, results and timings for the last 24 hours. It never receives inputs, API responses, error text or user accounts.
- **Remove a screen** at any time under **TV display**. It goes dark immediately, and a connected TV has no access to the dashboard or to any tool.
- It fits landscape and portrait screens, tablets and phones. It reconnects by itself after a network problem and asks the TV not to sleep, where the browser supports it.
- Slow devices automatically get simpler effects. It needs a reasonably modern browser. If the one built into the TV is too old, use a streaming stick or a small computer.

| Close-up | The last 24 hours |
|---|---|
| ![Close-up of one system](docs/images/tv-focus.png) | ![Calls by hour on a clock face](docs/images/tv-day.png) |

![Choosing TV display in the dashboard](docs/images/tv-display.png)

## Install with Docker

You need a server with Docker, and a subdomain (for example `mcp.example.com`) that points to it with ports 80 and 443 open.

```bash
git clone https://github.com/mustarishafiq/mcp-gateway
cd mcp-gateway
cp .env.example .env          # set PUBLIC_URL, ENCRYPTION_KEY and POSTGRES_PASSWORD
docker compose up -d --build
docker compose logs gateway   # copy the setup code
```

Open `PUBLIC_URL`, enter the setup code and create the admin account.

Caddy, included in `compose.yml`, handles the HTTPS certificate. If the server already has a reverse proxy, remove the `caddy` service and point your proxy to port 3000 of the gateway.

> **Keep a copy of `ENCRYPTION_KEY`.** Without it, the API credentials in the database or in a backup cannot be read again.

**Update**

```bash
git pull && docker compose up -d --build
```

**Back up the database**

```bash
docker compose exec -T db pg_dump -U gateway gateway > backup.sql
```

## Connect an AI app

Open a system, choose the **Connect** tab and copy its MCP URL: `https://mcp.example.com/mcp/<system>`.

| App | Steps |
|---|---|
| **Claude** | Settings → Connectors → Add custom connector → paste the URL → Connect |
| **Claude Code** | `claude mcp add --transport http <name> <url>`, then type `/mcp` to log in |
| **ChatGPT** | Turn on Developer mode, add an MCP app or connector, paste the URL and choose OAuth |
| **Cursor and others** | Add the URL to the MCP configuration of the app |

For an app without OAuth, create a token under **Connections** and send it as `Authorization: Bearer <token>`.

## Configuration

Set these in `.env`.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `PUBLIC_URL` | Yes | | Public address of the gateway. HTTPS, except on localhost |
| `ENCRYPTION_KEY` | Yes | | 32 bytes in base64. Encrypts API credentials |
| `POSTGRES_PASSWORD` | Yes (Docker) | | Password of the bundled database |
| `DATABASE_URL` | Without Docker | Set by `compose.yml` | PostgreSQL connection string |
| `ALLOWED_PRIVATE_HOSTS` | No | None | Internal hosts the gateway may call, separated by commas |
| `LOG_RETENTION_DAYS` | No | `90` | Days to keep call logs |
| `MAX_RESULT_CHARS` | No | `60000` | Longest API response passed to the AI |
| `REQUEST_TIMEOUT_MS` | No | `30000` | Time limit for each API call |
| `OUTBOUND_PROXY` | No | None | Proxy for outgoing API calls |
| `TRUST_PROXY` | No | `0` (`1` in `compose.yml`) | Number of reverse proxies in front of the gateway |
| `PORT` | No | `3000` | Port the gateway listens on |

## Security

- **Credentials** are encrypted with AES-256-GCM, never shown again in the dashboard, and filtered out of API responses before they reach the AI.
- **Client login** uses OAuth 2.1 with PKCE. A token works for one user and one system. Access tokens last one hour and refresh tokens rotate.
- **Write tools need two permissions:** an admin turns the tool on, and the user chooses "Read and write" when connecting.
- **Internal addresses** (LAN, localhost, cloud metadata) are blocked, unless listed in `ALLOWED_PRIVATE_HOSTS`.
- **Rate limits** cover login attempts, client registration and MCP calls (120 per minute for each connection).
- **Logs contain the input of each call.** Fields such as `password` and `token` are masked, but other personal data stays in the log until it expires.

Never commit `.env`. It is already in `.gitignore`.

## Limits of this version

- API authentication by OAuth and by request signature (HMAC) is not supported yet.
- File uploads (multipart), SOAP, WebSocket and dedicated GraphQL support are not included.
- Rate limits are kept in memory, so run a single gateway instance.
- Data is separated by company (`workspace_id`), but there is no sign-up for a second company, billing or password reset by email yet.

## Development

Node.js 22 or newer, TypeScript, Express 5, PostgreSQL 16 and the official MCP SDK. The dashboard is plain JavaScript and CSS with no build step.

```bash
npm install
cp .env.example .env   # for local use: PUBLIC_URL=http://localhost:3000, and add DATABASE_URL
npm run dev
```

```bash
# WARNING: this empties the test database
TEST_DATABASE_URL=postgres://user:password@localhost:5432/gateway_test npm test
```

| Path | Contents |
|---|---|
| `src/importers.ts` | Reads OpenAPI, Swagger, Postman and cURL |
| `src/tools.ts`, `src/execute.ts` | Tool validation, and running a tool against the API |
| `src/mcp.ts`, `src/oauth.ts` | MCP endpoint, and OAuth for clients |
| `src/outbound.ts` | Outgoing requests and blocking of internal addresses |
| `src/api.ts`, `src/session.ts` | Dashboard API and login sessions |
| `public/tv.js`, `public/scene.js` | Live display: words and scenes, and the animated map |
| `src/live.ts` | Live display: paired screens and realtime events |
| `src/db.ts` | Database schema and migrations |
| `public/` | Dashboard |
| `test/` | Importer tests and end-to-end gateway tests |

## License

[MIT](LICENSE)
