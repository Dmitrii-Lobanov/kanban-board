# Reliable Kanban Board

A production-deployed Kanban application demonstrating authenticated data access, optimistic UI, rollback, concurrency control, relational persistence, and automated testing.

## Demo

[![Watch the 1-minute Kanban sync demo on YouTube](https://img.youtube.com/vi/aviKU0_KtLk/hqdefault.jpg)](https://youtu.be/aviKU0_KtLk)

See how the board handles a lost reply, a late response, and missed live updates across two tabs.

## Live demo

- Web: https://kanban-board-psi-taupe.vercel.app
- API health: https://kanban-board-psi-taupe.vercel.app/api/health
- Repository: https://github.com/Dmitrii-Lobanov/kanban-board
- [Related Medium article](https://medium.com/@dmitriilobanov3/frontend-system-design-in-practice-building-a-reliable-kanban-board-in-react-9dc9f488a69f)

> The public demo intentionally uses a Clerk development instance because Clerk
> production instances require a custom domain with configurable DNS records,
> while this portfolio deployment uses a Vercel-provided `*.vercel.app` domain.
> Development-instance limits are acceptable for this demonstration.

The [private demo workspace roadmap](docs/KANBAN_IMPLEMENTATION_PLAN.md#planned-evolution--private-demo-workspaces-and-concurrent-editing)
describes the planned signed-out experience and the Alice/Bob concurrent edit
scenarios.

## What it demonstrates

- Clerk sign-up, sign-in, and protected API requests
- User-scoped workspaces and boards
- Create, edit, move, assign, prioritize, and delete tasks
- Optimistic updates with rollback and inline failure states
- Field revisions for concurrent edits and move revisions for card placement
- Live board updates over SSE, with reconnect and snapshot catch-up
- Safe move retries when a response is lost, plus recovery of drafts from deleted cards
- Stable column keys across the database and API boundary
- PostgreSQL persistence through Prisma migrations
- Shared TypeScript API contracts
- Unit, component, API integration, and database integration tests
- GitHub Actions CI and a unified Vercel deployment

## Architecture

```text
Browser
  |
  | Clerk session token
  v
React + Vite (Vercel)
  |
  | same-origin authenticated REST requests
  v
NestJS API (Vercel Function)
  |
  | Prisma
  v
PostgreSQL (Prisma Postgres)
```

The monorepo is organized as follows:

```text
apps/
  api/                  NestJS API, Prisma schema, migrations, tests
  web/                  React application and component tests
packages/
  contracts/            Shared request and response contracts
docs/                    Implementation notes and roadmap
```

The backend owns persistence models and maps Prisma values to an explicit API contract:

| Prisma        | API           |
| ------------- | ------------- |
| `TODO`        | `todo`        |
| `IN_PROGRESS` | `in-progress` |
| `DONE`        | `done`        |

The frontend uses these stable keys for behavior and treats column titles as display-only content.

## Tech stack

| Area           | Technology                                              |
| -------------- | ------------------------------------------------------- |
| Frontend       | React 19, TypeScript, Vite, TanStack Query, CSS Modules |
| Backend        | NestJS, Fastify/Express, TypeScript                     |
| Data           | PostgreSQL, Prisma                                      |
| Authentication | Clerk                                                   |
| Testing        | Jest, Vitest, React Testing Library                     |
| Delivery       | GitHub Actions, Vercel, Docker Compose                  |

## Run locally

### Prerequisites

- Node.js 22+
- Docker with Docker Compose
- A Clerk application

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy the example files and replace the Clerk placeholders with values from your Clerk application:

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

The API requires:

```dotenv
DATABASE_URL="postgresql://kanban:kanban@localhost:5433/kanban?schema=public"
CLERK_SECRET_KEY="your_clerk_secret_key"
CLERK_AUTHORIZED_PARTIES="http://localhost:5173"
```

The web application requires:

```dotenv
VITE_API_URL="http://localhost:3000"
VITE_CLERK_PUBLISHABLE_KEY="your_clerk_publishable_key"
```

Never commit real secret keys. Vite variables are included in the browser bundle, so only the Clerk publishable key belongs in `VITE_*` configuration.

Local development uses the Docker PostgreSQL URL above. Production uses a separate
Prisma Postgres connection string configured only as Vercel's `DATABASE_URL` secret.

### 3. Start PostgreSQL and apply migrations

```bash
docker compose up -d postgres
npm exec --workspace @kanban-board/api -- prisma migrate deploy
npm exec --workspace @kanban-board/api -- prisma generate
```

`prisma migrate deploy` applies existing migrations without creating or resetting data.

### 4. Start the API and web application

Run these in separate terminals:

```bash
npm run start:dev --workspace @kanban-board/api
```

```bash
npm run dev:web
```

Open http://localhost:5173. The API health endpoint is available at http://localhost:3000/health.

### Verify live board updates

Local development enables Server-Sent Events (SSE). The
`notify_board_changes` migration installs the PostgreSQL trigger that
notifies the API when a board change commits.

1. Open the same board in two signed-in browser windows.
2. Move a card in the first window. It should move in the second without a reload.
3. Set the second window offline in DevTools, move another card in the first,
   then bring the second back online. It should catch up after reconnecting.

### Reproduce synchronization failures locally

Use the Vite development server and open the same board in two signed-in
tabs. Open the scenario URL in tab A and the regular board at
`http://localhost:5173/` in tab B. Use a test card for each scenario.

#### Lost move response

1. Open `http://localhost:5173/?demo=lost-move-response` in tab A.
2. Move the test card in tab A. Tab B should show the committed move.
   Tab A should show **Retry move** after the original response and one
   automatic retry response are hidden from the UI.
3. Click **Retry move** in tab A. The prompt should clear and both tabs
   should show the card in the same column.
4. In DevTools, compare the three `/placement` request payloads. They
   should carry the same operation ID and move details. With no other
   moves of that card, its move revision should increase by exactly one.

#### Late move response

1. Open `http://localhost:5173/?demo=late-move-response` in tab A.
2. In tab A, move the test card from Todo to In Progress. Leave
   **Release move response** untouched.
3. Wait for the card to reach In Progress in tab B. In tab B, move it
   to Done and wait for that move to finish.
4. In tab A, click **Release move response**. The card should end up in
   Done in both tabs. The older response should never be applied over
   a newer board snapshot already received by tab A.

#### Catch-up after pausing live updates

1. Open `http://localhost:5173/?demo=disconnect-stream` in tab A.
2. Click **Pause live updates** in tab A, then move the test card in tab B.
3. Return to tab A. The warning should be visible, and the card should
   still be in its original column.
4. Click **Resume live updates**. Tab A should show the card in the new
   column without a page reload.

Reload the scenario URL to run it again.

## Verification

Run the standard local quality gate:

```bash
npm run check
```

It checks formatting and linting, runs API and frontend tests, and builds the web application. Build every workspace with:

```bash
npm run build
```

### PostgreSQL integration tests

Database integration tests use an isolated, ephemeral `kanban_test` database on port `5434`. The test setup refuses to run against another database name.

```bash
docker compose --profile test up -d --wait postgres-test
DATABASE_URL='postgresql://kanban:kanban@localhost:5434/kanban_test?schema=public' npm exec --workspace @kanban-board/api -- prisma migrate deploy
TEST_DATABASE_URL='postgresql://kanban:kanban@localhost:5434/kanban_test?schema=public' npm run test:integration
```

## Reliability decisions

- **Optimistic mutations:** the UI updates immediately, then confirms or rolls back based on the API response.
- **Per-task mutation state:** independent task operations do not unnecessarily block the entire board.
- **Optimistic concurrency:** task versions prevent stale clients from silently overwriting newer changes.
- **Authorization at the service boundary:** authenticated users only receive and mutate data available through their workspace membership.
- **Explicit API mapping:** persistence enums and database records do not leak directly into frontend behavior.
- **Isolated database tests:** integration tests run against a dedicated database and are included in CI.

## Deployment

- The React application and NestJS API are deployed together on Vercel.
- Production API requests use the same origin under `/api/*`.
- The production PostgreSQL database is hosted by Prisma Postgres.
- Prisma Client is generated during dependency installation; committed migrations are applied separately with `prisma migrate deploy`.
- The portfolio demo uses matching Clerk development keys in the Vercel frontend and API function; a custom-domain deployment can switch to Clerk production keys without application code changes.

Deployment secrets are configured in the hosting dashboards and are not stored in this repository.

Production SSE runs through the same-origin Vercel API under `/api`.
The function has a 60-second limit. The stream closes after 55 seconds
and the browser reconnects automatically.

Apply the `20261203070000_notify_board_changes` migration to the
production database before enabling SSE. In Vercel's Production
environment, set `BOARD_STREAM_DATABASE_URL` to the direct connection
URL for that database and set `VITE_BOARD_SSE=true`. Redeploy after
saving the variables so the frontend build picks up the flag.

## Further improvements

- Browser-level Playwright tests for the authenticated production flow
- Responsive and accessibility audit
- Structured production logging and error monitoring
- Board management and workspace invitations

## License

MIT
