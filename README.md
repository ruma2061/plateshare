# PlateShare

PlateShare is a web app for finding, saving, cooking, and sharing recipes with friends.

## What you can do

- Create an account, personalize your profile, and follow other cooks.
- Post recipes with structured ingredients, directions, and an optional photo upload or HTTPS URL.
- Save recipes, comment, and rank dishes you have tried.
- Scroll the Discover and Following feeds, or search recipe titles, ingredients, and cuisines in the catalog, My Recipes, and profiles.
- Choose System, Light, or Dark from the header. System follows your device appearance.
- Scan a photo of your fridge to find recipes for what you already have (see [AI fridge scan](#ai-fridge-scan)).

## Tech stack

- Node.js 24 and Express 4, with Handlebars server-rendered pages and Bootstrap 5.3
- PostgreSQL 17 through pg-promise, with sessions stored in PostgreSQL
- Multer and sharp for photo uploads and re-encoding
- Google Gemini API (gemini-3.5-flash-lite) for the AI fridge scan
- node:test with PGlite, plus Mocha and Chai, for tests
- Docker Compose for local development

## Running it locally

You need Docker Desktop installed and running.

1. Change to the `ProjectSourceCode` directory.
2. Copy `.env.example` to `.env`, then choose a database password and a long,
   random `SESSION_SECRET` (for example, generate it with
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
3. Install container dependencies on first run (or after lockfile changes):
   `docker compose run --rm --no-deps web npm ci`
4. Run `docker compose up`.
5. Open http://localhost:3000.

Git ignores your local `.env` file. The repository includes the example configuration.

### Database migrations

Docker runs `src/init_data/*.sql` automatically only for a **new database**.
PlateShare applies pending database migrations before accepting requests when started with
`npm start` or `node src/index.js`. This also backfills catalog photos on existing Render databases.
The migration runner (`src/db/migrate.js`) tracks applied `src/init_data/zz_*.sql` files in the `schema_migrations` table and executes any pending migrations transactionally in sorted filename order.

To apply pending migrations manually against an existing database from `ProjectSourceCode`:

```sh
npm run migrate
```

Or via Docker Compose:

```sh
docker compose up -d --wait db
docker compose run --rm web npm run migrate
```

All `zz_*.sql` migrations are idempotent and preserve accounts, recipes, comments, and ratings.
Do not reset the Docker volume to apply upgrades. Future schema changes should be added as new `src/init_data/zz_*.sql` files rather than editing `create.sql` alone.

### Sessions in production

The server applies pending migrations at startup. You can also run `npm run migrate` as a pre-deploy step. Point every web process at the same PostgreSQL database and configure the same long, random `SESSION_SECRET` (at least 16 characters; example placeholders are rejected in production) across instances and restarts.
Sessions are stored in PostgreSQL (`app_sessions`) with sliding expiry updates (`touch()`) and expire after seven days.

Run hosted instances with `NODE_ENV=production` and serve the site over HTTPS.
If a reverse proxy terminates HTTPS, set `SESSION_TRUST_PROXY` to the proxy's address or a narrow CIDR, and configure the proxy to overwrite `X-Forwarded-Proto`. For a proxy on the same host, use `loopback` when the proxy is the only process that should forward traffic. Local Compose defaults to `NODE_ENV=${NODE_ENV:-development}` over HTTP.

## Recipe nutrition, collections and profiles (#5, #11 and #12)

- **Recipes** (`/recipes`): browse database recipes by title, ingredient, or cuisine and
  sort by date, name or your rating. Results are paginated, 12 at a time.
- **Cook with what you have** (`/recipes/pantry`): enter up to eight ingredient names. Complete matches appear first, with missing ingredients listed on other results.
- **Recipe detail** (`/recipes/:recipeId`): ingredients, directions, your existing
  rating, save/remove buttons and nutrition. Recipe authors can edit nutrition and recipe details.
- **My Recipes** (`/my-recipes`): a private Saved tab and Rated tab with separate
  counts, search and sorting, plus cuisines tried and a ranked rating list.
  Removing a bookmark does not remove a rating.
- **Profile** (`/profile` or `/profile/:username`): membership date, followers,
  following, posted recipes and rating history, with search and pagination.
  Your own profile links to your private saved collection, settings and follow
  requests. Other profiles retain follow/unfollow/request controls.
- **Discover** (`/discover`): scroll recent recipes and switch to Following for recipes from cooks you follow.
- **Find cooks** (`/discover/cooks`): search by username or display name. Existing `/discover?q=…` links also route to the cook directory.

These pages use forest green in light mode and a black-and-white dark mode, photo-led recipe cards,
rounded statistics and tabs, with bottom navigation on mobile. List positions
reflect the selected sort. Rating badges display their scale.
Bootstrap CSS is served locally from the pinned npm package, so page layouts do not
depend on a third-party CDN being reachable.

Imported `Source: ...` descriptions and raw recipe URLs are hidden in recipe reading
copy for official catalog recipes only; author-written notes on user recipes are preserved.
Recipe pages show the photo supplied with that recipe. Curated catalog photos link
to the source that published the matching dish. Recipes with a missing or unavailable
photo keep their text and actions visible. Use `zz_009_catalog_photos.sql` as the model
for further verified catalog matches, keeping any image already assigned to a recipe.

`recipes.calories` (kcal), `protein_g`, `carbs_g` and `fat_g` (grams) always refer
to **one serving**, not the whole recipe. Values are optional, nonnegative and
have at most two decimal places. `NULL` means unknown; zero is displayed as zero.
The app does not estimate nutrition or call a third-party nutrition API. Recipe
importers should populate these fields with per-serving data when available.

New ratings use a 0–10 comparison score. Older ratings can still display on
the original 1–5 scale. A fresh database loads the bundled recipe catalog at
`/recipes`. Newly posted recipes appear alongside the imported recipes.
Each rating comparison has its own tab URL and stays available in the same
login session for an hour. PlateShare keeps the 20 newest comparisons in
progress per account.

### Security, CSRF, and privacy protections

- **Authentication & sessions**: All application routes require login (returning `401` JSON for JSON callers and redirecting HTML requests to `/login`). `POST /login` runs constant-time `bcrypt.compare` (including a dummy cost-10 comparison for missing users), returns uniform HTTP `401` on invalid credentials, regenerates session IDs on success, and applies rate limiting (`createAuthRateLimiter`). Authenticated responses set `Cache-Control: private, no-store`.
- **CSRF & Origin checks**: All unsafe HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`) enforce same-origin validation via `Sec-Fetch-Site` and `Origin` headers (`checkSameOrigin`). Authenticated mutations (recipes, nutrition, saves, comments, ratings, onboarding, profile details/privacy, follows/requests/followers, and logout) additionally require a session-bound `_csrf` form token or `X-CSRF-Token` header (`verifyCsrf`, verified early before Multer buffering when sent as a header).
- **HTTP security headers & uploads**: `X-Powered-By` is disabled and strict headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`) are applied globally. External image/avatar URLs must be public `https://` URLs (blocking credentials, `localhost`, `.local`/`.internal`, and private/loopback/link-local IP literals). Uploaded images are validated and re-encoded as stripped JPEGs with `sharp`.
- **Private accounts**: Private accounts' metadata (display name, bio, avatar, member-since date, follower/following counts), recipes, and activity are visible only to their owners and established followers. Pending follow requests do not grant access. Saved collections are always account-only. Removing a bookmark via `/unsave` works for the current user's own saved entry even after an author turns private, and **Manage unavailable bookmarks** clears inaccessible bookmarks without revealing hidden recipe details.

## AI fridge scan

**What it does.** On **Cook with what you have** (`/recipes/pantry`), **📷 Scan my fridge** takes a photo of
your fridge, pantry or counter. Google Gemini lists the food it can see, and PlateShare matches each name
to its ingredients catalog. Matched ingredients appear as checkboxes, the most confident first, and up to
eight are checked for you. Ingredients we don't have in the catalog appear greyed out as
"not in our catalog". Gemini also adds one or two short cooking ideas under "Suggested by AI". Nothing is
searched until you choose **Find recipes**, which runs the existing pantry search with the ingredients you
left checked. Requests use a fixed `seed`, so scanning the same photo again gives the same list; a new photo of
the same fridge can still differ a little.

**Get a key.** Open [Google AI Studio](https://aistudio.google.com/), create a **new project with no billing
account attached**, then choose **Get API key**. Use a free-tier project: a project with billing attached
but no credits answers every request with HTTP 402.

**Configure it.** Add these to `ProjectSourceCode/.env` (see `.env.example`). Docker Compose already loads
`.env` into the web container.

| Variable | Value | Purpose |
|---|---|---|
| `AI_API_KEY` | your AI Studio key | Sent only in the `x-goog-api-key` header. Never logged. |
| `AI_MODEL` | `gemini-3.5-flash-lite` | Model tried first. |
| `AI_FALLBACK_MODEL` | `gemini-3.5-flash` | Model tried once if the first one is unavailable. |

Without a key the rest of the site works normally, and the scanner shows its "busy" message.

**Render.** In the Render dashboard, open the web service, go to **Environment**, add all three variables
and save. Render redeploys with them.

**When Gemini is unavailable.** A busy answer (HTTP 429 or 503) is retried once after about 1.5 s. If it
still fails, the fallback model is tried once. If that fails too, or the whole call takes more than 15 s,
the page says *"The scanner is busy right now. Add ingredients by hand or try again in a minute."* and the
manual ingredient form keeps working. A bad key or unknown model fails at once without retrying. Each
account can scan once every 10 seconds.

**Privacy.**

- The photo is kept in memory only. It is re-encoded to a JPEG of at most 1024 px, which strips EXIF data
  such as GPS location, and it is never written to disk or the database.
- Only the re-encoded photo and a fixed prompt are sent to Gemini: no username, email or account ID.
- Gemini free-tier requests may be used by Google to improve its products. The scan form says so, and
  people shouldn't scan anything they wouldn't want Google to see.

**30-second demo.**

1. Sign in and open **Cook with what you have**.
2. Under **📷 Scan my fridge**, take or choose a photo of a fridge and select **Scan photo**. The button
   changes to "Scanning…".
3. A few seconds later, **Fridge scan results** lists what Gemini spotted. Matched ingredients are checked,
   unknown ones are greyed out, and two cooking ideas appear under "Suggested by AI".
4. Uncheck one ingredient and select **Find recipes**. The pantry search lists recipes, complete matches
   first.
5. To show the fallback, remove `AI_API_KEY`, restart, and scan again: you get the friendly "busy" message
   and can still type ingredients by hand.

**Code.** `src/ai/fridgeScan.js` (Gemini client and prompt), `src/recipes/pantryScan.js` (route and upload
handling), `src/recipes/ingredientMatch.js` (catalog matching and the view model),
`src/views/partials/pantry-scan-results.hbs` and `src/resources/js/fridge-scan.js` (results UI). Run
`npm run test:ai` for its tests, which use a stubbed scanner and never call Gemini.

## Testing

With Node.js 22.23.5+ (or Node.js 24), install dependencies and run the Node test suite:

```sh
cd ProjectSourceCode
npm ci
npm run test:node
```

`npm run test:node` runs the production Express app, sessions, Handlebars templates, and SQL against an in-memory PostgreSQL engine (PGlite), so it does not need Docker or modify your local database.

Targeted test scripts:

- `npm run test:security` — session security, password security, persistent sessions, and security hardening
- `npm run test:recipes` — recipes, posting, photos, presentation, ratings, nutrition, pantry, and comments
- `npm run test:profile` — profiles, follow/privacy transitions, and profile photos
- `npm run test:onboarding` — multi-step onboarding flows
- `npm run test:discover` — Discover and Following feeds and cook search
- `npm run test:theme` — theme preference persistence
- `npm run test:ai` — AI fridge scan: Gemini client, scan route and catalog matching, and the results UI

Full integration suite:

- `npm run test:lab10` — runs the Mocha suite (`test/**/*.spec.js`) against an isolated PostgreSQL 17 database. Requires `NODE_ENV=test` and a `POSTGRES_DB` name ending in `_test` (see `ProjectSourceCode/test/README.md`).
- `npm test` — runs `npm run test:lab10` followed by `npm run test:node`.

GitHub Actions (`.github/workflows/test.yml`) runs a static `node --check` syntax check across `src/` and `test/`, applies all `src/init_data/*.sql` scripts to PostgreSQL 17, and runs `npm test`.

See the implementation map for feature boundaries, wireframes, and manual checks: [Implementation map](docs/assigned-features.md).
See the review history and future roadmap: [Code review and roadmap](docs/next-iteration.md).

## Where stuff is

- `ProjectSourceCode/src/index.js` — environment validation, PostgreSQL connection pool, server startup, and graceful `SIGTERM`/`SIGINT` shutdown
- `ProjectSourceCode/src/app.js` — Express setup, security/session/CSRF/origin middleware, router wiring, 404 fallback, and global error handler
- `ProjectSourceCode/src/routes/auth.js` — login, registration, logout, and `/welcome` routes
- `ProjectSourceCode/src/profiles/` — profile pages, settings, follow/privacy routes (`router.js`), cook directory, profile content queries, and avatar photo helpers
- `ProjectSourceCode/src/recipes/` — recipe catalog, shared query helpers (`query.js`), visibility policy, pantry search, ratings, comments, discover feed, compose, and photo serving
- `ProjectSourceCode/src/onboarding/` — multi-step onboarding routes and profile detail validation
- `ProjectSourceCode/src/db/migrate.js` — transactional `schema_migrations` runner (`npm run migrate`)
- `ProjectSourceCode/src/lib/` — shared HTTP helpers (`http.js`) and safe external URL validation (`urls.js`)
- `ProjectSourceCode/src/middleware/` — auth guard (`auth.js`), CSRF + same-origin checks (`csrf.js`), security headers + auth rate limiter (`security.js`)
- `ProjectSourceCode/src/sessions.js` — PostgreSQL-backed `express-session` store with `touch()` and expired-session pruning
- `ProjectSourceCode/src/photos.js` — shared Multer upload middleware (`createImageUpload`) and `sharp` raster encoding
- `ProjectSourceCode/src/views` & `ProjectSourceCode/src/resources` — Handlebars templates, stylesheets, and client-side JavaScript
- `ProjectSourceCode/src/init_data` — base schema (`create.sql`), catalog seed (`insert.sql`), and numbered `zz_*.sql` migrations
- `MilestoneSubmissions` — project docs
- `TeamMeetingLogs` — meeting notes

## Contributing

Make your own branch, don't push to `main`. Open a PR and get someone to review it before merging.

## Recipe comments (#17)

Logged-in users can comment on recipes they can view, including official recipes,
their own recipes, public recipes and recipes from private accounts they follow.
Pending follow requests do not grant access. Comments show the author and UTC time,
preserve line breaks, and display newest first with 50 comments per page.
Comments must contain 1–2,000 Unicode characters after trimming whitespace.

Run `npm run migrate` from `ProjectSourceCode` to apply all pending migrations (including `zz_004_recipe_comments.sql` through `zz_014_schema_integrity_and_indexes.sql`), and run `npm run test:node` (or `npm test` with a PostgreSQL `_test` database) to verify comments, privacy, CSRF, rendering, and existing features.
