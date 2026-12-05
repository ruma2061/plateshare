# PlateShare implementation map

PlateShare is a social recipe book: people discover dishes, keep recipes they
want to cook, rate meals they have tried, comment, and follow other cooks. The product
brief is `MilestoneSubmissions/ProjectProposal_014-1.pdf`. The app uses Express
and Handlebars on the server, local Bootstrap CSS plus custom CSS/JS in the browser,
PostgreSQL-backed sessions for authentication, and PostgreSQL 17 for persistent accounts and recipe data.

## Feature boundaries

| Feature | Implemented behavior | Main implementation |
| --- | --- | --- |
| Auth & sessions | Registration, constant-time `401` login, session regeneration, logout, PostgreSQL session store with `touch()` | `src/routes/auth.js`, `src/sessions.js`, `src/validateRegistration.js`, `src/middleware/{auth,csrf,security}.js` |
| #5 Calories and macros | Per-serving calories, protein, carbs and fat; unknown differs from zero; validated owner-only edits | `src/recipes/nutrition.js`, `src/recipes/router.js`, `partials/nutrition.hbs` |
| #6 Recipe posting & editing | Create/edit user recipes with structured ingredients, serving-scaled cook mode, and resized JPEG photo uploads | `src/recipes/compose.js`, `src/recipes/ingredients.js`, `src/recipes/cook.js`, `src/recipes/photo.js`, `src/photos.js` |
| #10 Rating comparisons | 0–10 pairwise comparison scores with multi-tab `rating_comparisons` state and 1–5 legacy display compatibility | `src/recipes/rating.js`, `src/recipes/ratingRoutes.js`, `pages/rate.hbs` |
| #11 Saved recipes and ratings | Private saved book, independent rating history, search/sort/pagination, cuisine counts, pantry matching, and ranked rows | `src/recipes/router.js`, `src/recipes/query.js`, `src/recipes/pantry.js`, `pages/recipes.hbs`, `partials/recipe-collection.hbs` |
| #12 Profile, privacy & social | Account identity, avatars/bios, onboarding, posted recipes, ratings, follow requests, privacy settings, and private metadata redaction | `src/profiles/router.js`, `src/profiles/content.js`, `src/profiles/follows.js`, `src/profiles/photo.js`, `src/onboarding/*`, `pages/profile.hbs` |
| #15/#16 Discover & cook directory | Cursor-paginated Discover and Following feeds plus cook search (`/discover/cooks` and `/discover?q=`) | `src/recipes/discover.js`, `src/profiles/router.js`, `pages/discover.hbs`, `pages/find-cooks.hbs` |
| #17 Recipe comments | Paginated comments (50/page, 1–2,000 Unicode chars) respecting recipe visibility | `src/recipes/comments.js`, `partials/recipe-comments.hbs` |

Paths above are relative to `ProjectSourceCode`; template paths are below `src/views`.

## Data and access

- `users` owns account identity, display name, bio, avatar URL, privacy (`is_private`), and `onboarding_completed`.
- `recipes` owns directions, timing, servings, images, `image_source_url`, cuisine, and optional per-serving nutrition; `recipe_photos` stores uploaded JPEG bytes (`BYTEA`).
- `ingredients` and `recipe_ingredients` store structured ingredients with optional quantity, unit, notes, and ordering (`position`).
- `ratings` stores both 1–5 legacy ratings and 0–10 comparison scores (`sentiment`, `rank_position`, `score`); `rating_comparisons` stores active per-tab comparison state.
- `saved_recipes` stores bookmarks independently; `recipe_comments` stores comments; `app_sessions` stores persistent sessions; `schema_migrations` tracks applied `zz_*.sql` migrations.
- `follows` grants access to private accounts; `follow_requests` does not.

`src/recipes/visibility.js` defines the shared recipe access policy (`recipeVisibility` / `buildVisibilityClause`). Catalogs, details, photos, comments, nutrition, saving, feeds, onboarding taste ratings, profile activity, and collection counts apply it.
Private profiles redact display name, bio, avatar, membership date, follower/following counts, and recipe/rating content from unauthorized viewers.
Bookmarks never appear on another user's profile.

`src/recipes/presentation.js` and `src/lib/urls.js` enforce consistent optional nutrition, official-only source cleanup, and safe public `https://` URLs (blocking private/loopback/link-local IP literals and credentials).
All searches use parameterized SQL, explicit `ESCAPE '\\'` wildcard escaping, and allowlisted sorts.
Unsafe HTTP methods (`POST`/`PUT`/`PATCH`/`DELETE`) enforce same-origin validation (`checkSameOrigin`), and authenticated mutations require the session-bound `_csrf` token or `X-CSRF-Token` header (`verifyCsrf`).
Saved includes a generic cleanup control for unavailable bookmarks, with no private recipe details or counts.

## Wireframe mapping

| Reference | Corresponding app behavior |
| --- | --- |
| `Wireframes/MyRecipesWireframe.png` | Recipe-book identity, three summary counts, Saved/Rated tabs, ranked rating rows and image cards |
| `Wireframes/RecipeRatingWireframe.png` | Photo-led detail, saved state, 0–10 personal rating and pairwise comparison flow, ingredient/step/nutrition links |
| `Wireframes/DiscoverWireframe.png` | Green/cream light theme and high-contrast dark theme, rounded cards, Discover/Following tabs, and mobile navigation |

## Migrations & checks

Run `npm run migrate` (or `node src/db/migrate.js`) from `ProjectSourceCode` to apply all pending `src/init_data/zz_*.sql` migrations transactionally and record them in `schema_migrations`. Do not delete Docker volumes to upgrade.

From `ProjectSourceCode`:

- `npm ci && npm run test:node` runs the PGlite-backed Node test suite (real Express app, Handlebars templates, sessions, migrations, client script `node:vm` tests, and SQL without requiring Docker).
- `npm run test:lab10` runs the Mocha integration suite against an isolated PostgreSQL 17 database (`NODE_ENV=test`, `POSTGRES_DB` ending in `_test`).
- `npm test` runs both `test:lab10` and `test:node`.

For a manual walkthrough:

1. Register and log in, complete or skip onboarding, and open Profile; switch between Recipes and Ratings.
2. Save a recipe and verify it appears under My Recipes. Remove it and confirm any independent rating stays in Rated.
3. Post and edit a recipe you own (including structured ingredients, photo upload, and nutrition). Confirm another account cannot edit it.
4. Search, sort, and paginate across `/recipes`, `/my-recipes`, `/recipes/pantry`, `/discover`, and `/discover/cooks`.
5. Make an account private. Confirm a pending follow request hides metadata, counts, recipe titles, and photos until accepted.
6. Test navigation, forms, and theme switching at phone and desktop widths in both light and dark modes.
