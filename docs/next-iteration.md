# PlateShare code review history and roadmap

## Completed milestones

All findings from the previous iteration review and the subsequent codebase architecture & security audit have been completed on `main` and in the `refactor/codebase-review-fixes` refactor:

| Area | Completed implementation |
| --- | --- |
| Persistent sessions | PostgreSQL-backed `PostgresSessionStore` (`src/sessions.js`) with `touch()` sliding expiry, null `cookie.expires` fallback, `app_sessions` pruning, and multi-process replica tests (`test/persistent-sessions.test.js`, `test/postgres-replicas.spec.js`). |
| Multi-tab rating comparisons | Per-comparison UUID rows in `rating_comparisons` (`src/recipes/ratingRoutes.js`) with set-based SQL rescoring, concurrent-insertion refresh handling, and automatic expiry pruning. |
| Structured ingredients & recipe editing | Author-only `GET`/`POST /recipes/:id/edit` (`src/recipes/compose.js`) with quantity/unit/notes fields, case-insensitive deduplication, cook-mode serving scaling (`src/recipes/cook.js`), and official-only source text cleanup (`src/recipes/presentation.js`). |
| Discover & Following feeds | Cursor-paginated `/discover` and `/discover/feed` (`src/recipes/discover.js`) respecting visibility rules, plus cook directory search (`/discover/cooks` and `/discover?q=`). |
| Modular architecture & migrations | Split monolithic `app.js` into `src/routes/auth.js`, `src/profiles/router.js`, `src/recipes/query.js`, `src/lib/*`, and `src/middleware/*`; added tracked transactional migrations (`src/db/migrate.js`, `zz_014_schema_integrity_and_indexes.sql`). |
| Security & privacy hardening | Added global CSP and security headers (`src/middleware/security.js`), `checkSameOrigin`, `X-CSRF-Token` support, constant-time `401` login, auth rate limiting, public HTTPS URL SSRF checks (`src/lib/urls.js`), 32-bit ID bounds (`parsePositiveInt32`), private profile metadata/count redaction, and global 404/error handlers without stack-trace exposure. |
| Frontend & accessibility polish | Removed inline `<style>` and unused Bootstrap JS for strict CSP, unified recipe collections and avatar partials, fixed dark-mode contrast and focus rings, and added `node:vm` client script tests (`test/client-scripts.test.js`). |

## Future roadmap

Remaining product and engineering enhancements for future iterations:

1. **Meal planning & grocery lists**: Weekly meal planner linking saved/authored recipes to days and meals, with aggregated shopping lists derived from structured `recipe_ingredients` quantities and units.
2. **Dedicated avatar photo storage**: Migrate uploaded profile avatars from inline `data:image/jpeg;base64,...` strings in `users.avatar_url` to a `profile_photos` `BYTEA` table and cacheable `/profiles/:username/photo` endpoint (matching `recipe_photos`).
3. **Case-insensitive usernames**: Add a `LOWER(username)` unique index migration (after resolving any case-colliding existing accounts) and case-insensitive login lookups.
4. **Full-text / trigram recipe & cook search**: Add `pg_trgm` GIN indexes for fast substring matching as the catalog and user base grow.
5. **External recipe import**: Optional structured recipe importer (JSON-LD / Schema.org) with per-serving nutrition population and preview before publishing.
