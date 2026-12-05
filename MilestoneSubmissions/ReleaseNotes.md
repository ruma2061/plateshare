# PlateShare Release Notes

The updates merged into `main` between TA meetings, taken from the repository's pull-request history. Pull-request numbers link to GitHub.

## Sprint 0: project setup (through 10/29)

- **Base code:** the Lab 7 app adapted to a recipe database, and the required folder structure (Justin).
- [#1](https://github.com/ruma2061/plateshare/pull/1) Navigation that depends on login state, registration validation with error messages, and README setup steps (Yabe).
- Proposal PDF (Hamza). Figma wireframes for Discover, Recipe rating and My Recipes (Jeramiah).

## Sprint 1: 10/30 to 11/05 (reviewed at the Week 2 meeting)

- [#21](https://github.com/ruma2061/plateshare/pull/21), [#23](https://github.com/ruma2061/plateshare/pull/23) Profile page, profile privacy, follow requests and follower notifications (Justin).
- [#22](https://github.com/ruma2061/plateshare/pull/22) Ingredient and recipe dataset loaded into PostgreSQL (Yonas).
- [#24](https://github.com/ruma2061/plateshare/pull/24) Responsive layout for phones and small screens (Yabe).
- [#25](https://github.com/ruma2061/plateshare/pull/25) Rating with thumbs up, sideways or down, then comparison ranking (Hamza).
- [#36](https://github.com/ruma2061/plateshare/pull/36) Recipe comments with privacy checks and pagination (Russell).
- [#39](https://github.com/ruma2061/plateshare/pull/39) Per-serving nutrition, saved recipes and the rated-recipes library (Jeramiah).

## Sprint 2: 11/06 to 11/12 (reviewed at the Week 3 meeting)

- [#41](https://github.com/ruma2061/plateshare/pull/41) Recipe posting, the Lab 10 Mocha and Chai test suite, and extra-credit follow-request tests (Justin).
- [#42](https://github.com/ruma2061/plateshare/pull/42) Security fixes: a new session ID at login (stops session fixation), and passwords over bcrypt's 72-byte limit rejected (Jeramiah).

## Sprint 3: 11/13 to 11/19 (reviewed at the Week 4 meeting)

- [#44](https://github.com/ruma2061/plateshare/pull/44) Refreshed recipe UI and local food photography (Jeramiah).
- [#45](https://github.com/ruma2061/plateshare/pull/45) New-user onboarding, and a fix so followers can see a private account's recipes (Justin).
- [#46](https://github.com/ruma2061/plateshare/pull/46) Profile photo uploads with drag-and-drop and a preview (Jeramiah).
- [#47](https://github.com/ruma2061/plateshare/pull/47) Light and dark modes with a saved header switch (Jeramiah).

## Sprint 4: 11/20 to 12/04 (fall break and final week)

**Core features and quality**

- [#48](https://github.com/ruma2061/plateshare/pull/48) Better dark mode, search by ingredient, and GitHub Actions CI (Jeramiah).
- [#49](https://github.com/ruma2061/plateshare/pull/49) Scrolling Discover and Following feeds (Jeramiah).
- [#50](https://github.com/ruma2061/plateshare/pull/50) "Cook with what you have" pantry search (Jeramiah).
- [#51](https://github.com/ruma2061/plateshare/pull/51) Sessions saved in PostgreSQL, and rating comparisons that work across tabs (Jeramiah).
- [#52](https://github.com/ruma2061/plateshare/pull/52) Recipe editing, and Cook mode that scales servings (Jeramiah).
- [#59](https://github.com/ruma2061/plateshare/pull/59) Codebase refactor: modules, CSP and CSRF protection, privacy redaction, error pages and more tests (Jeramiah).

**Design and photos**

- [#56](https://github.com/ruma2061/plateshare/pull/56) Frontend redesign: motion and animations, the Discover layout, hover effects (Yabe).
- [#54](https://github.com/ruma2061/plateshare/pull/54), [#57](https://github.com/ruma2061/plateshare/pull/57), [#58](https://github.com/ruma2061/plateshare/pull/58), [#60](https://github.com/ruma2061/plateshare/pull/60), [#61](https://github.com/ruma2061/plateshare/pull/61) Better Find cooks, and a real, matching dish photo for each of the 1,427 catalog recipes (Jeramiah).
- [#67](https://github.com/ruma2061/plateshare/pull/67) Catalog photo migrations applied when the server starts (Hamza).

**AI fridge scan (extra credit)**

- [#62](https://github.com/ruma2061/plateshare/pull/62) Part A: Gemini vision client with retry and fallback (Hamza).
- [#63](https://github.com/ruma2061/plateshare/pull/63) Part B: scan route, photo handling and ingredient-catalog matching (Jeramiah).
- [#64](https://github.com/ruma2061/plateshare/pull/64), [#65](https://github.com/ruma2061/plateshare/pull/65) Part C: scan UI, docs and config, plus a fixed seed so repeat scans agree (Hamza).
- [#66](https://github.com/ruma2061/plateshare/pull/66) Ask the user to clarify vague scanned ingredients (Hamza).

**Planning, shopping and engagement**

- [#68](https://github.com/ruma2061/plateshare/pull/68) Meal-planning calendar and recipe scheduling (Russell).
- [#69](https://github.com/ruma2061/plateshare/pull/69) Shopping cart from planned meals, with repeated ingredients combined and Instacart integration (Russell).
- [#70](https://github.com/ruma2061/plateshare/pull/70), [#71](https://github.com/ruma2061/plateshare/pull/71) Kitchen rank, cook-voted difficulty, feature tour, notifications, ingredient swaps, cooking streaks and YouTube recipe import (Yabe).
- [#72](https://github.com/ruma2061/plateshare/pull/72) Checkout to a signed-in Kroger cart (Russell).
