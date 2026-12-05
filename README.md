# PlateShare

[![PlateShare tests](https://github.com/ruma2061/plateshare/actions/workflows/test.yml/badge.svg)](https://github.com/ruma2061/plateshare/actions/workflows/test.yml)

PlateShare is a social recipe book for people who want to cook more at home. You can find recipes by what is already in your fridge, rate dishes by comparing them with ones you have tried, and follow friends to see what they are cooking. You can also plan the week's meals and send the ingredients to a grocery cart.

**Live app:** https://plateshare-t4z0.onrender.com (hosted on Render, free tier: the first load after a quiet period can take about a minute)

CSCI 3308, Section 014, Team 01 (Kalshi). Final report: [`MilestoneSubmissions/ProjectReport_014-1.pdf`](MilestoneSubmissions/ProjectReport_014-1.pdf).

**Presentation:** [ProjectPresentation_014-1.pdf](MilestoneSubmissions/ProjectPresentation_014-1.pdf) · **Demo (2m 44s):** [Download MP4](https://raw.githubusercontent.com/ruma2061/plateshare/main/VideoDemo/PlateShare_Demo.mp4)

---

## Contents

- [What you can do](#what-you-can-do)
- [Contributors](#contributors)
- [Technology stack](#technology-stack)
- [Prerequisites](#prerequisites)
- [Run it locally](#run-it-locally)
- [Run the tests](#run-the-tests)
- [Deployment](#deployment)
- [AI features](#ai-features)
- [Repository layout](#repository-layout)
- [Documentation](#documentation)

## What you can do

- **Cook with what you have.** List up to eight ingredients, or take a photo of your fridge and let AI find them. PlateShare shows recipes you can make, complete matches first.
- **Discover.** Scroll a photo-led feed of the 1,427-recipe catalog and community posts, switch to a Following feed, and find other cooks.
- **Rate by comparison.** Rate a dish as liked, fine or disliked, then compare it with dishes you have already rated. PlateShare turns those answers into a personal 0 to 10 score and ranking.
- **Post and cook.** Post recipes with structured ingredients, directions, a photo and per-serving nutrition. Cook mode scales the ingredients to any number of servings.
- **Import from YouTube.** Paste a YouTube cooking video link and AI drafts the recipe for you to check before posting.
- **Plan and shop.** Drag recipes onto a weekly meal-planner calendar. The planner combines repeated ingredients into one shopping cart, which you can send to Instacart or Kroger.
- **Social.** Follow cooks, keep a private account with follow requests, comment, save recipes, and get notifications.
- **Habits.** Log "I made this today" to build cooking streaks, vote on a recipe's real difficulty, suggest ingredient swaps, and track your kitchen rank.
- **Make it yours.** Choose System, Light or Dark appearance. Every page works on phones, with a bottom navigation bar.

## Contributors

| Name | GitHub | Main contributions |
|---|---|---|
| Hamza Hmimy | [@Hamoo7y](https://github.com/Hamoo7y) | Comparison rating and recommendations, AI fridge scan (Gemini client and UI), catalog photo migrations |
| Jeramiah Mendoza | [@UrielJMendoza](https://github.com/UrielJMendoza) | Nutrition, saved recipes, Discover feed, pantry search, cook mode, security hardening, CI, recipe photos, fridge-scan route |
| Justin Rhee | [@justinr1266](https://github.com/justinr1266) | Lab 7 base and database, profiles, privacy and follow requests, onboarding, Lab 10 test suite |
| Yabe Beneberu | [@yabe1x](https://github.com/yabe1x) | Auth and navigation, responsive layout, frontend redesign and motion, streaks, swaps, difficulty votes, tour, notifications, YouTube import |
| Russell Mazeika | [@ruma2061](https://github.com/ruma2061) | Repository and Slack setup, recipe comments, meal planner, shopping cart with Instacart and Kroger, meeting minutes |
| Yonas Hiluf | [@YonasHiluf](https://github.com/YonasHiluf) | Recipe and ingredient dataset, Slack and project-board setup, responsive testing |

## Technology stack

| Layer | Tools |
|---|---|
| Server | Node.js 24, Express 4 |
| Views | Handlebars (server-rendered), Bootstrap 5.3 served locally, custom CSS and JavaScript |
| Database | PostgreSQL 17 through pg-promise; sessions stored in PostgreSQL |
| Uploads | Multer and sharp (photos are re-encoded as JPEG with EXIF removed) |
| AI | Google Gemini API (`gemini-3.5-flash-lite`, falling back to `gemini-3.5-flash`) |
| Shopping | Instacart Developer Platform API, Kroger Products and Cart APIs |
| Testing | node:test with PGlite (in-memory PostgreSQL), Mocha, Chai and chai-http |
| Tooling | Docker Compose, GitHub Actions CI, GitHub Projects, Render hosting |

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/), running, to start the app and its database.
- [Git](https://git-scm.com/), to clone the repository.
- [Node.js](https://nodejs.org/) 24 (22.23.5 or later works), only to run the tests outside Docker.
- Optional: a free [Google AI Studio](https://aistudio.google.com/) API key for the AI features. Without one, the rest of the site works and the AI features show a friendly "busy" message.

## Run it locally

```bash
git clone https://github.com/ruma2061/plateshare.git
cd plateshare/ProjectSourceCode
cp .env.example .env
```

Open `.env` and set:

- `POSTGRES_PASSWORD`: any password for your local database.
- `SESSION_SECRET`: a long random string. To make one, run `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- `AI_API_KEY`: optional, see [AI features](#ai-features).

Then start the database and the web server:

```bash
docker compose up
```

Open http://localhost:3000 and register an account. The first start installs packages and loads the recipe catalog, so it takes a few minutes. To stop, press `Ctrl+C` and run `docker compose down`.

### Database and migrations

On a brand-new database, Docker runs every file in `src/init_data/` in order: `create.sql` (schema), `insert.sql` (recipe catalog), then the numbered `zz_*.sql` migrations. On an existing database, the server applies any migrations it has not run yet when it starts, and records them in the `schema_migrations` table. You can also run them yourself:

```bash
docker compose run --rm web npm run migrate
```

Don't delete the Docker volume to upgrade: every migration keeps existing accounts, recipes and ratings. New schema changes go in a new `src/init_data/zz_NNN_*.sql` file.

### Environment variables

| Variable | Needed | Purpose |
|---|---|---|
| `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Yes | Database connection (`db`, `5432` locally) |
| `SESSION_SECRET` | Yes | Signs session cookies. At least 16 characters; placeholder values are rejected in production. |
| `NODE_ENV` | Hosted | Set `production` when hosted |
| `PORT` | Hosted | Port to listen on (defaults to 3000) |
| `SESSION_TRUST_PROXY` | Hosted | Set when an HTTPS proxy sits in front of the app |
| `AI_API_KEY`, `AI_MODEL`, `AI_FALLBACK_MODEL` | Optional | Gemini key and models for the fridge scan and YouTube import |
| `INSTACART_API_KEY`, `INSTACART_ENVIRONMENT` | Optional | Send the cart to Instacart |
| `KROGER_CLIENT_ID`, `KROGER_CLIENT_SECRET`, `KROGER_REDIRECT_URI` | Optional | Send the cart to a Kroger account |
| `APP_TIMEZONE` | Optional | Time zone for cooking streaks (defaults to `America/Denver`) |

Git ignores `.env`. Only `.env.example` and `.env.test.example` are committed.

## Run the tests

The main suite runs the real Express app, templates, sessions and SQL against an in-memory PostgreSQL (PGlite), so it needs no Docker:

```bash
cd ProjectSourceCode
npm ci
npm run test:node
```

Smaller groups:

| Command | Covers |
|---|---|
| `npm run test:security` | Sessions, passwords and security hardening |
| `npm run test:recipes` | Recipes, posting, photos, ratings, nutrition, pantry and comments |
| `npm run test:profile` | Profiles, privacy, follows and profile photos |
| `npm run test:onboarding` | New-user onboarding |
| `npm run test:discover` | Discover and Following feeds and cook search |
| `npm run test:theme` | Light, dark and System appearance |
| `npm run test:ai` | Fridge scan with a stubbed Gemini (no real API calls) |

The Lab 10 Mocha suite (`test/*.spec.js`) runs against a separate PostgreSQL 17 test database in Docker:

```bash
cp .env.test.example .env.test   # then set the passwords
docker compose -p plateshare-lab10 -f docker-compose.test.yaml up -d --wait db-test
docker compose -p plateshare-lab10 -f docker-compose.test.yaml run --rm --no-deps tests npm ci
docker compose -p plateshare-lab10 -f docker-compose.test.yaml run --rm --no-deps tests npm test
```

`npm test` runs the Mocha suite and then `test:node`. GitHub Actions runs a syntax check, loads every SQL file into PostgreSQL 17 and runs `npm test` on every pull request and every push to `main`. Test results are in [`MilestoneSubmissions/TestResults.md`](MilestoneSubmissions/TestResults.md), and the Lab 10 details are in [`ProjectSourceCode/test/README.md`](ProjectSourceCode/test/README.md).

## Deployment

PlateShare runs on [Render](https://render.com/) as a Node web service with a Render PostgreSQL database.

**Live URL:** https://plateshare-t4z0.onrender.com

Render's free tier puts the app to sleep after a quiet period, so the first visit can take about a minute.

To deploy your own copy on Render:

1. Create a Render PostgreSQL database.
2. Create a Render web service from this repository with root directory `ProjectSourceCode`, build command `npm ci` and start command `npm start`. The start command applies any pending migrations before the server accepts requests.
3. Under **Environment**, add the `POSTGRES_*` values from the database's dashboard, a long random `SESSION_SECRET`, `NODE_ENV=production`, and any optional AI or shopping keys from the table above.
4. Load the schema and catalog once by running each file in `src/init_data/` against the database in order, for example with `psql "$EXTERNAL_DATABASE_URL" -f <file>`. Keep the database URL out of the repository.

## AI features

Both AI features use the Google Gemini API and the same three variables. To get a key, open [Google AI Studio](https://aistudio.google.com/), create a project **with no billing account attached**, and choose **Get API key**. A project with billing but no credits returns HTTP 402 for every request.

```bash
AI_API_KEY=your-key
AI_MODEL=gemini-3.5-flash-lite
AI_FALLBACK_MODEL=gemini-3.5-flash
```

**Fridge scan** (Recipes, then **Cook with what you have**, then **Scan my fridge**). Upload a photo of a fridge, pantry or counter. Gemini lists the food it sees, PlateShare matches each item to its ingredient catalog, and up to eight are pre-checked. You uncheck anything wrong and choose **Find recipes**. Gemini also suggests one or two cooking ideas. A fixed seed makes the same photo give the same list each time.

**YouTube import** (Recipes, then **Import from YouTube**). Paste a YouTube video or Shorts link. Gemini writes out only the ingredients and steps the video shows or says, and you check the draft before you post it.

**When Gemini is unavailable:** a busy answer is retried once, then the fallback model is tried. If the fridge scan still fails, or takes longer than 15 seconds, the page says the scanner is busy and the manual ingredient form keeps working.

**Privacy:** photos stay in memory, are shrunk to 1024 px and have EXIF (including GPS) removed, and are never saved. No username, email or account ID is sent to Gemini. Google may use free-tier requests to improve its products, and the scan form says so.

The prompts and a real request and response are in [`genAI_usage_extra_credit.txt`](genAI_usage_extra_credit.txt).

## Repository layout

```text
plateshare/
├── ProjectSourceCode/          the application
│   ├── docker-compose.yaml     app + PostgreSQL for local development
│   ├── docker-compose.test.yaml  isolated database for the Lab 10 tests
│   ├── package.json
│   ├── src/
│   │   ├── index.js            config, database pool, startup and migrations
│   │   ├── app.js              Express setup, security middleware, routers
│   │   ├── routes/ profiles/ recipes/ planner/ onboarding/ notifications/ tour/
│   │   ├── ai/                 Gemini clients (fridge scan, YouTube import)
│   │   ├── middleware/ lib/ db/
│   │   ├── init_data/          create.sql, insert.sql, zz_*.sql migrations
│   │   ├── views/              Handlebars layouts, pages and partials
│   │   └── resources/          CSS, client-side JavaScript, images
│   └── test/                   node:test (*.test.js) and Mocha (*.spec.js) suites
├── MilestoneSubmissions/       proposal, final report, UAT plan and results,
│                               release notes, wireframes, use case diagrams, docs
├── TeamMeetingLogs/            weekly TA meeting minutes
├── VideoDemo/                  the demo video
├── genAI_usage_extra_credit.txt
└── README.md
```

## Documentation

- [Final project report](MilestoneSubmissions/ProjectReport_014-1.pdf)
- [UAT plan](MilestoneSubmissions/UAT_Plan.md) and [test results](MilestoneSubmissions/TestResults.md)
- [Weekly release notes](MilestoneSubmissions/ReleaseNotes.md)
- [Implementation map](MilestoneSubmissions/Documentation/implementation-map.md): features, data model and privacy rules
- [Code review history and roadmap](MilestoneSubmissions/Documentation/code-review-and-roadmap.md)
- [Wireframes](MilestoneSubmissions/Wireframes/) and [use case diagrams](MilestoneSubmissions/)
- [Meeting minutes](TeamMeetingLogs/)
- [Project board](https://github.com/users/ruma2061/projects/3)

## Contributing

Work on your own branch and never push to `main`. Open a pull request, make sure CI passes, and get a teammate's review before merging.
