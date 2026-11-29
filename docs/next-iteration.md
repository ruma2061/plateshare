# PlateShare code review and next-iteration prompt

The review covered the Express routes and sessions, PostgreSQL schema and migrations, Handlebars pages, browser scripts, and test and Docker setup on `main`. The accompanying pull request improves appearance, adds ingredient search, and fixes problems with photo removal, profile privacy, rating saves, and small-screen layouts.

## Remaining findings

| Priority | Finding | Impact |
| --- | --- | --- |
| High for hosted use | Express uses the default in-memory session store. [App setup](../ProjectSourceCode/src/app.js) | A server restart signs users out. Multiple app instances cannot share logins or the session state used during rating comparisons. |
| Medium | The rating flow keeps a single active comparison per browser session. [Rating routes](../ProjectSourceCode/src/recipes/ratingRoutes.js) | Starting another comparison in a second tab can replace the first tab’s progress. |
| Medium | Recipe presentation applies imported-source cleanup to every recipe. [Recipe presentation](../ProjectSourceCode/src/recipes/presentation.js) | URLs authored by a cook can disappear from the rendered description or directions. The database keeps the original text. |
| Medium | The recipe form stores ingredient names only. [Create recipe route](../ProjectSourceCode/src/recipes/router.js) · [Recipe form](../ProjectSourceCode/src/views/pages/new-recipe.hbs) | Cooks can enter quantities in the ingredient name, but the app cannot reliably scale those quantities for a different serving count. |

Discovery already has a scrolling feed proposal. Review that branch alongside the catalog before changing navigation or adding a feed. [Discover pull request #43](https://github.com/ruma2061/plateshare/pull/43)

## Prompt to start the next iteration

> Work in `ruma2061/plateshare` from the latest `main`. Include the appearance and ingredient-search changes in your starting point. Read the existing tests, recipe privacy rules, and Discover pull request #43. Open focused pull requests following the repository’s review process.
>
> 1. Make sessions survive restarts and work across app instances. Use a shared PostgreSQL-backed session store for hosted use. Verify expiry, login, logout, and rating comparisons across two processes. Document the local and hosted configuration, including how HTTPS proxy settings affect session cookies.
> 2. Make rating comparisons independent across tabs. Bind each comparison to its recipe and session, keep in-progress comparisons bounded, and verify that interrupted saves can be retried. Cover two tabs rating different recipes without overwriting each other’s progress.
> 3. Let authors edit their recipes and enter an optional quantity, unit, and note for each ingredient. Preserve existing free-text ingredients and imported recipes. Limit edits to the recipe’s author and retain its ratings, saves, comments, and visibility. Keep source cleanup scoped to imported content so author-written links remain readable.
> 4. Review PR #43 for Discover changes before adding to the feed. If it is still open, coordinate with that branch. A good next feature is a Following filter that uses the existing recipe visibility rules and provides a way back to the full catalog.
>
> Verify the complete flow on mobile and desktop in both themes. Run the Node suite and the PostgreSQL integration tests, exercise existing and fresh databases for any migration, and report which checks ran in each pull request.
