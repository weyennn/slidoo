# Slidoo Docker deployment

Slidoo runs as one Node process (`server/src/index.mjs`). It builds the deck site at start-up, then serves the decks, the upload page at `/upload`, and its API. No database is required. Uploaded documents become files under `slides/`, which Docker Compose persists through bind mounts (`./slides`, `./themes`, `./assets`, `./.slidoo/*`) across container recreations.

## Build and run with Docker Compose

1. Copy `.env.example` to `.env`. The default serves Slidoo at the `/slidoo/` subpath; set `OPEN_SLIDE_BASE=/` only if the site is published at the root.
2. Choose a free local port in `.env`. The default binds to `127.0.0.1:8080`, suitable when a host reverse proxy routes to it.
3. On a host with Docker Compose v2, run:

   ```sh
   docker compose up -d --build
   docker compose ps
   ```

4. Check `http://127.0.0.1:8080/healthz` locally. The first start builds the site, so allow up to a minute. Route the `/slidoo/` prefix to this origin while preserving the prefix; the server accepts requests with or without it. Confirm deep links and asset URLs through the public reverse proxy before announcing availability.
5. To update, pull/release the intended source and run `docker compose up -d --build`. To stop without deleting decks, use `docker compose down` (the decks live in the host folders `./slides` and `./.slidoo`, so back them up before risky changes).

`OPEN_SLIDE_BASE` is a build argument passed to `open-slide.config.ts` and must match the externally served prefix. It is not a runtime-only setting: changing it requires rebuilding the image. Use `/slidoo/` when the reverse proxy preserves the prefix (the default); use `/` if the proxy strips the prefix before forwarding.

## Manual Docker build

```sh
docker build --build-arg OPEN_SLIDE_BASE=/slidoo/ -t slidoo:local .
docker run -d --name slidoo --restart unless-stopped \
  -p 127.0.0.1:8080:8080 slidoo:local
```

The example above serves the app at `/slidoo/`; use the build argument `/` for root hosting.

## Masuk dengan Google (opsional)

Slidoo can require a Google sign-in with a UGM mailbox before anyone may upload
or manage decks. It is off unless the server is given credentials, so an
unconfigured deployment behaves exactly as before.

Set these in `.env`:

| Variable | Purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth client for Slidoo itself (Web application) |
| `GOOGLE_CLIENT_SECRET` | Secret for that client |
| `GOOGLE_REDIRECT_URI` | Registered redirect URI, exactly as in the console |
| `SLIDOO_SESSION_SECRET` | Random key signing the session cookie (`openssl rand -base64 48`) |
| `SLIDOO_ALLOWED_DOMAINS` | Optional; defaults to `ugm.ac.id,mail.ugm.ac.id` |
| `SLIDOO_SESSION_DAYS` | Optional; session lifetime, default 7 |
| `SLIDOO_COOKIE_SECURE` | Set `1` when served over HTTPS |

Register this redirect URI on the client:

```text
https://<host>/slidoo/api/auth/callback
```

What changes once it is configured:

- The deck list, upload and delete require a signed-in UGM account
  (`GET /api/decks` answers 401 without a session).
- Every deck records its owner in `slides/<id>/meta.json`. A deck without that
  file is treated as shared and visible to every signed-in user, so decks that
  predate ownership do not disappear.
- A deck belonging to someone else answers exactly like a missing one: 404,
  both on the API and for its built bundle under `assets/`, so guessing a URL
  does not open another person's deck.
- Auth routes: `GET /api/auth/me`, `GET /api/auth/login`, `GET /api/auth/callback`,
  `POST /api/auth/logout`.
- Login uses the authorization-code flow with PKCE (S256) and a `nonce`; the
  state, nonce and verifier live in a short-lived httpOnly cookie, never in the
  URL, and the verifier is only ever sent to Google's token endpoint.

Generate the session key with:

```sh
openssl rand -base64 48
```

Until the credentials are filled in, `GET /api/auth/me` reports
`"authEnabled": false` and the Google button stays hidden.

## Release checks

- Confirm the image build succeeds from a clean checkout.
- Verify `/healthz`, the `/slidoo/` entry route, `/slidoo/upload`, hashed JS/CSS/font/image assets, and a client-side deep link through the actual reverse proxy.
- If the upload page is public, set `SLIDOO_UPLOAD_TOKEN` in `.env`, or anyone who can reach the site can create decks.
- Set `SLIDOO_AI=on` and `ANTHROPIC_API_KEY` in `.env` to draft with Claude; without them the upload page uses the rule-based outline.
- Check that requests under `/slidoo/` use the prefix in emitted asset URLs and browser navigation.
- Do not mount the repository over `/app` in production: the image's `node_modules` and build would be hidden.
- The outline text editor is at `/sunting-teks?deck=<id>`; the live/chat editor stays at `/edit`.
- `SLIDOO_RETENTION_DAYS` defaults to 30 in production. Set it to `0` first if existing decks must not be removed automatically.
