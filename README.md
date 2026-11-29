# PlateShare

PlateShare is a web app for finding, saving, cooking, and sharing recipes with friends.

## What you can do

- Create an account, personalize your profile, and follow other cooks.
- Post recipes with ingredients, directions, and an optional photo upload or URL.
- Save recipes, comment, and rank dishes you have tried.
- Scroll the Discover and Following feeds, or search recipe titles, ingredients, and cuisines in the catalog, My Recipes, and profiles.
- Choose System, Light, or Dark from the header. System follows your device appearance.

## Running it locally

You need Docker Desktop installed and running.

1. Change to the `ProjectSourceCode` directory.
2. Copy `.env.example` to `.env`, then choose a database password and a long,
   random `SESSION_SECRET` (for example, generate it with
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
3. Run `docker compose up`.
4. Open http://localhost:3000.

Git ignores your local `.env` file. The repository includes the example configuration.

Docker only runs `src/init_data/*.sql` automatically for a **new database**.
To upgrade an **existing database**, run this from `ProjectSourceCode` before
starting the updated web server:

```sh
docker compose up -d --wait db
(
  set -e
  for migration in src/init_data/zz_*.sql; do
    docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$migration"
  done
)
```

The migrations are safe to rerun and preserve accounts, recipes, and ratings.
Do not reset the Docker volume to apply it. Future schema changes need their own
migrations; changing `create.sql` alone will not update an existing database.

### Sessions in production

Apply all pending migrations using the upgrade loop above before deploying
the updated server. Point every web process at the same PostgreSQL database and
configure the same long, random `SESSION_SECRET` across instances and restarts.
Logins expire after seven days. The first upgrade from in-memory sessions
requires users to sign in again.

Run hosted instances with `NODE_ENV=production` and serve the site over HTTPS.
If a reverse proxy terminates HTTPS, set `SESSION_TRUST_PROXY` to the proxy's
address or a narrow CIDR, and configure the proxy to overwrite
`X-Forwarded-Proto`. For a proxy on the same host, use `loopback` when the
proxy is the only process that should forward traffic. Local Compose serves
HTTP in development mode.

## Recipe nutrition, collections and profiles (#5, #11 and #12)

- **Recipes** (`/recipes`): browse database recipes by title, ingredient, or cuisine and
  sort by date, name or your rating. Results are paginated, 12 at a time.
- **Cook with what you have** (`/recipes/pantry`): enter up to eight ingredient names. Complete matches appear first, with missing ingredients listed on other results.
- **Recipe detail** (`/recipes/:recipeId`): ingredients, directions, your existing
  rating, save/remove buttons and nutrition. Recipe authors can edit nutrition.
- **My Recipes** (`/my-recipes`): a private Saved tab and Rated tab with separate
  counts, search and sorting, plus cuisines tried and a ranked rating list.
  Removing a bookmark does not remove a rating.
- **Profile** (`/profile` or `/profile/:username`): membership date, followers,
  following, posted recipes and rating history, with search and pagination.
  Your own profile links to your private saved collection, settings and follow
  requests. Other profiles retain follow/unfollow/request controls.
- **Discover** (`/discover`): scroll recent recipes and switch to Following for recipes from cooks you follow.
- **Find cooks** (`/discover/cooks`): search by username. Existing `/discover?q=…` links still lead to the cook directory.

These pages use forest green in light mode and a black-and-white dark mode, photo-led recipe cards,
rounded statistics and tabs, with bottom navigation on mobile. List positions
reflect the selected sort. Rating badges display their scale.
Bootstrap is served locally from the pinned npm package, so page layouts do not
depend on a third-party CDN being reachable.

The recipe catalog at `/recipes` includes ingredient search, sorting, and quick topic links. Recipe pages put
ingredients and directions first, with checkboxes for following along while cooking.
Login, registration, cook search and recipe posting share the same responsive style.

Imported `Source: ...` descriptions and raw recipe URLs are hidden in recipe reading
copy. The stored descriptions and original attribution in the seed data are preserved.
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

All new routes require login. The POST routes `/recipes/:recipeId/save`,
`/recipes/:recipeId/unsave` and `/recipes/:recipeId/nutrition` use a session-bound
`_csrf` form token. Bookmark ownership always comes from the session; nutrition
updates require the recipe author. An importer can populate official recipes'
nutrition directly in PostgreSQL.
Profile privacy, follow/request/follower changes and logout use the same
session-bound form protection.

Private accounts' recipes and activity are visible only to their owners and
established followers, including direct recipe links and collection counts.
Pending requests do not grant access. Saved collections are always account-only,
even for public profiles. A saved record is retained if its author becomes
private; it reappears when access is restored. The unsave endpoint can remove
the viewer's own bookmark even while its recipe is hidden.
The Saved tab also offers **Manage unavailable bookmarks**, which removes only
the current user's inaccessible bookmarks without exposing hidden recipe data.

The private **Shopping list** in My Recipes accepts missing ingredients from Pantry
and scaled amounts from Cook mode. Items with a matching name, unit and note combine.
Measured and unmeasured entries stay separate, and adding an item again after marking
it bought creates a new needed item. Open an item to edit or remove it.

### Testing

With Node.js 24, install dependencies and run the Node test suite.

```sh
cd ProjectSourceCode
npm ci
npm run test:node
```

Tests run the production Express app, sessions, Handlebars templates and SQL against
an in-memory PostgreSQL engine (PGlite), so they do not need Docker or modify your
database. They cover migrations, validation, account isolation, CSRF, save/remove,
nutrition ownership, rating history, profiles, follow/privacy transitions,
registration/login, pagination, escaping and error states.
Docker with PostgreSQL 17 remains the application runtime.
The complete imported catalog is checked for recipe-specific photos and hidden
source-only descriptions. Test migrations exclude the one-time catalog seed;
catalog coverage explicitly opts into seeding.

GitHub Actions runs both the Node suite and the Lab 10 Mocha suite. The Mocha
suite uses an isolated PostgreSQL database and test environment variables. See `ProjectSourceCode/test/README.md`
for its setup.

To check the pages manually, log in, open an existing recipe, save it, and verify
it appears under My Recipes. Remove it and verify its rating is still in Rated.
For a recipe you own, edit nutrition, reload, and check the per-serving values.
Use a second account to confirm that saved collections are private and nutrition
editing is restricted to the author.

See the implementation map for feature boundaries, wireframes, and manual checks. [Implementation map](docs/assigned-features.md)

The code review and next-iteration prompt capture the remaining product and engineering work. [Code review and follow-up prompt](docs/next-iteration.md)

## Where stuff is
- `ProjectSourceCode/src/index.js` - PostgreSQL connection and server startup
- `ProjectSourceCode/src/app.js` - application setup, auth and social routes
- `ProjectSourceCode/src/recipes` - recipe browsing, saving and nutrition
- `ProjectSourceCode/src/profiles` - profile recipe/rating content
- `ProjectSourceCode/src/views` - the pages (handlebars)
- `ProjectSourceCode/src/init_data` - database tables
- `MilestoneSubmissions` - project docs
- `TeamMeetingLogs` - meeting notes

## Contributing
Make your own branch, don't push to main. Open a PR and get someone to review it before merging.

## Recipe comments (#17)

Logged-in users can comment on recipes they can view, including official recipes,
their own recipes, public recipes and recipes from private accounts they follow.
Pending follow requests do not grant access. Comments show the author and UTC time,
preserve line breaks, and display newest first with 50 comments per page.
Comments must contain 1–2,000 Unicode characters after trimming whitespace.

Fresh Docker databases automatically apply `zz_004_recipe_comments.sql`. For an
existing database, run from `ProjectSourceCode` without deleting the database volume:

```sh
docker compose exec db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/zz_004_recipe_comments.sql'
```

Earlier schema upgrades must already be applied. Run `npm test` from
`ProjectSourceCode` to verify comments, privacy, CSRF, rendering and existing features.
