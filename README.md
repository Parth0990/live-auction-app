# Live Auction App (Supabase backend)

One Node server serves the website (`public/`) and the REST API (`/api`). Supabase stores the data, so every device sees the same live auction.

## Setup
1. Create a project at supabase.com. In the SQL editor, run `schema.sql`.
2. In Project Settings > API copy the project URL and the **service_role** key.
3. Copy `.env.example` to `.env` and fill in the values. Keep the service_role key secret and change TOKEN_SECRET and the passwords.
4. `npm install` then `node --env-file=.env server.js` (Node 18.20+ or 20+).
5. Open http://localhost:3000 on any device on your network.

## Deploy (any Node host, e.g. Render or Railway)
Build command `npm install`, start command `npm start`, and add the same variables from `.env` as environment variables. Open the host URL on every device.

## API
| Method | Path | Access |
|---|---|---|
| POST | /api/login | public, returns a token |
| GET | /api/state, /api/rev, /api/live, /api/:table, /api/:table/:id | public read |
| POST, PUT, DELETE | /api/players, /api/teams, /api/events (and /:id) | admin token |
| PUT | /api/live | admin token |

Notes: photos and logos are stored in the table as base64 text, which is fine for small auctions. Devices refresh about once a second through `/api/rev`. Run a single server instance, because the change counter is held in memory.
