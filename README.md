# server.mtaprepair.com

MTap API: Node.js, Express, MongoDB and Socket.IO. Used by the storefront, admin panel and partner app.

## Run locally

Needs Node.js 20 or newer and MongoDB.

```
npm ci
cp .env.example .env    # then fill in the values
npm start
```

Runs on http://localhost:5000. Health check: `/api/health`.

## Site addresses

Set `APP_URL`, `CLIENT_URL`, `ADMIN_URL`, `PARTNER_URL` and `API_URL` in `.env`; the API only accepts requests
from these sites. `npm run check:env` checks the settings. Customer sign-in needs the API to be on the same
domain as the storefront (for example `server.mtaprepair.com` with `mtaprepair.com`).

The three sites are hosted separately from their own repositories. Never commit `.env`, `backups/` or `uploads/`.

## Tests

```
npm test
```
