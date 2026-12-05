# PlateShare Test Results

Team 014-1 (Kalshi). This document records the results of the automated tests and the user acceptance tests (UAT) from the Lab 10 plan in [`UAT_Plan.md`](UAT_Plan.md).

## 1. Summary

| Suite | Where it ran | Result |
|---|---|---|
| Node test suite (`npm run test:node`, PGlite) | Local, commit `139516a`, 2026-12-04 | **256 / 256 passed**, 0 failed, about 14 s |
| Lab 10 Mocha suite (`npm run test:lab10`, PostgreSQL 17) | GitHub Actions | 10 tests, passing in CI |
| Full CI (`npm test`: syntax check, all SQL loaded into PostgreSQL 17, both suites) | [GitHub Actions run on `139516a`](https://github.com/ruma2061/plateshare/actions/runs/47226578222) | **Success** |
| CI history | All 68 completed workflow runs on pull requests and `main` | 68 successful |
| UAT acceptance criteria, checked by automated tests | Local and CI | 6 / 6 criteria verified |
| UAT session with real users | Classmates outside the team, Engineering Center (section 4) | Registration worked. Account privacy confused new testers, which led to the onboarding flow (#45) |

## 2. Automated tests

**Local environment:** macOS, Node.js 23.10.0, PGlite in-memory PostgreSQL, commit `139516a` (`main` on 2026-12-04).
**CI environment:** Ubuntu, Node.js 24, PostgreSQL 17 service container.

| Area | Test files | Tests | Passed |
|---|---|---:|---:|
| Security and sessions | security-hardening, session-security, password-security, persistent-sessions | 22 | 22 |
| Recipes, posting, photos, nutrition, schema | recipes, recipe-posting, recipe-photo, recipe-presentation, nutrition, schema | 57 | 57 |
| Comparison ratings | rating, rating-routes | 25 | 25 |
| Profiles, privacy, onboarding | profiles, profile-photo, onboarding | 40 | 40 |
| AI fridge scan (Gemini stubbed) | fridge-scan-client, fridge-scan-route, fridge-scan-ui | 38 | 38 |
| Streaks, swaps, difficulty, tour, notifications, YouTube import | new-features | 21 | 21 |
| Meal planner and shopping cart | planner, shopping-cart, shopping-catalog | 15 | 15 |
| Discover feed and cook search | discover | 11 | 11 |
| Theme and client scripts | theme, client-scripts | 11 | 11 |
| Comments | comments | 9 | 9 |
| Pantry search | pantry | 7 | 7 |
| **Total** | **27 files** | **256** | **256** |

**Lab 10 Mocha suite** (`test/*.spec.js`, real PostgreSQL 17):

| # | Test | Type |
|---|---|---|
| 1 to 3 | Registration validation rejects a short password and an invalid username, and accepts valid input | Unit |
| 4 | `GET /welcome` returns 200 and the expected JSON | Integration |
| 5 | A valid registration redirects (302), inserts one user, and stores a bcrypt hash | Integration |
| 6 | An invalid registration returns 400 and inserts nothing | Integration |
| 7 | A signed-in user's follow request to a private account creates one pending request and no follow | Integration (extra credit) |
| 8 | A signed-out follow request redirects to login and creates nothing | Integration (extra credit) |
| 9 | Two app processes share one PostgreSQL session; a private photo is visible only to the author and an approved follower | Integration |
| 10 | Two requests that schedule the same empty planner slot at once force a review | Integration |

**Observation:** in one of several local runs, a single PGlite-backed file (`persistent-sessions.test.js`) stopped responding. Run on its own twice, it passed 5 of 5 both times. Teammates saw the same rare hang on Node 23 while building the fridge scan. CI, which uses Node 24, has never failed.

## 3. UAT acceptance criteria, checked by automated tests

The Lab 10 plan listed six UAT cases. Recipe creation (UAT-03 and UAT-04) was still in development when the plan was written. It is now built and tested. Each acceptance criterion is also checked by an automated test that runs on every pull request:

| UAT case | Acceptance criterion | Automated check | Result |
|---|---|---|---|
| UAT-01 Register a valid account | A new account is created and can log in | `server.spec.js`: "registers a valid user"; `profiles.test.js`: "registration and login reach a working profile" | Pass |
| UAT-02 Reject a short password | A password under 8 characters shows an error and creates no account | `validation.spec.js`: "rejects a password shorter than 8 characters"; `server.spec.js`: "rejects an invalid registration" | Pass |
| UAT-03 Save a valid recipe | A signed-in user can save a recipe and see it | `recipe-posting.test.js`: "recipe saves under the logged-in account" | Pass |
| UAT-04 Reject an incomplete recipe | A missing required field blocks saving and explains why | `recipe-posting.test.js`: "missing required fields are rejected" | Pass |
| UAT-05 Approve a follow request | The owner of a private account can approve a request, and the follower then gets access | `server.spec.js`: "creates a follow request for a private account"; `profiles.test.js`: "real follow and privacy routes update access to profile recipes" | Pass |
| UAT-06 Hide private content | A private account's content stays hidden from non-followers, including direct URLs | `profiles.test.js`: "private profile content and counts stay hidden until an established follow exists"; `recipe-posting.test.js`: "private recipes appear in Discover only for approved followers"; `postgres-replicas.spec.js` | Pass |

## 4. UAT with real users

**Where:** the Engineering Center on campus.
**Testers:** classmates from outside our team. Each one created their own PlateShare account and then used the app.
**What we looked for:** whether a new user could register (UAT-01) and then find their way around their account, including the privacy behavior that UAT-05 and UAT-06 cover.

| Case | What the testers did | What we observed | Matched the use case? | Deviation and reason | Change made |
|---|---|---|---|---|---|
| UAT-01 Register an account | Created their own accounts | Registration worked and they got into the app | Yes | None | None |
| Account privacy (UAT-05, UAT-06) | Tried to find their way around their new account and its privacy | They got confused about how to navigate the app, especially account privacy: what public and private accounts mean and how they affect the account | No | At the time, a new account went straight to its profile page. Nothing walked a new user through privacy, so they had to work it out on their own. | We built a new-user onboarding flow ([#45](https://github.com/ruma2061/plateshare/pull/45)), described below |

**The change: new-user onboarding.** New accounts now go through a three-step setup before reaching the rest of the app:

1. **Profile:** display name, bio, photo, and an "Account visibility" choice that spells out the difference: *Public (anyone can see your recipes)* or *Private (only approved followers can see your recipes)*.
2. **Friends:** suggested cooks to follow. The page explains that public accounts can be followed right away and private accounts need approval, and the button reads "Request to follow" for private accounts.
3. **Taste:** rate a few recipes to start building the user's personal scores.

A user can skip or finish at any step, and an unfinished user starts again at the profile step at their next login. The flow is covered by 11 tests in `onboarding.test.js`, including saving the privacy choice, keeping follow requests to private accounts private until approved, and accepting pending followers when a user switches back to public.

**Overall observations:** creating an account worked, but account privacy confused new users when nothing explained it to them. The onboarding flow now explains privacy at the moment the user makes the choice, instead of leaving them to work it out from the profile page.
