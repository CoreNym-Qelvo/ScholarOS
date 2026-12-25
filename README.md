# ScholarOS (OSSD Hub)

[![Version](https://img.shields.io/badge/version-1.2.0-007ec6?style=flat&labelColor=444)](package.json) [![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=flat&labelColor=444)](https://nextjs.org) [![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?style=flat&labelColor=444)](https://www.typescriptlang.org) [![React](https://img.shields.io/badge/React-19-087ea4?style=flat&labelColor=444)](https://react.dev) [![Platform](https://img.shields.io/badge/platform-PWA-2c8ca2?style=flat&labelColor=444)](public/manifest.webmanifest) [![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2022.16-339933?style=flat&labelColor=444)](package.json) [![Engine](https://img.shields.io/badge/engine-PostgreSQL%2Bpgvector-336791?style=flat&labelColor=444)](https://github.com/pgvector/pgvector) [![License](https://img.shields.io/badge/license-Apache--2.0-4c9a20?style=flat&labelColor=444)](LICENSE)

ScholarOS is a high-school academic workspace: courses, assignments, grades, calendar, study tracking, notes, ESL tools, and graduation progress in one place. This repository now also includes the **AI Learning Assistant**, which turns a student's own course materials into a searchable knowledge tree, grounded tutor, beginner-level explanations, quizzes, and a spaced-repetition review loop, **GradePilot**, a grade-management, analytics and AI academic-advisor workspace, and an **Admin Panel** for accounts, AI providers, model routing, usage, settings and audit logs.

## Tech stack

- **Next.js 16** (App Router) and **React 19**, TypeScript throughout
- **PostgreSQL + pgvector** through Drizzle (automatically managed for local development, or Supabase in the cloud), with an optional **SQLite** mode
- **Supabase** for hosted auth and private storage, or built-in local auth + private file storage
- **Zod** validation, **Tailwind CSS 4**, lucide-react icons
- **unpdf**, **@napi-rs/canvas**, **sharp** for PDF rendering, OCR preprocessing, and image handling
- Tests: Node's test runner via `tsx`, and Playwright for end-to-end flows

## Registration

New accounts require a first name, last name, date of birth, age in whole years, and school enrollment date. The form fills in the age from the birthday and checks any manual edits. The profile stores the birthday and calculates the current age when shown. You can edit your names and birthday under **Settings → Profile** and your enrollment date under **Settings → Academic settings**. Existing accounts can sign in without completing these fields.

## Ontario course catalog

During academic setup, enter one course code per line or switch to **Search** to choose courses individually. Search covers the whole catalog before the first 60 matches are shown. For a school code such as `ENG4U1`, ScholarOS checks for an exact course or template first. If none exists, it uses the provincial code `ENG4U` for the details and keeps the full school code.

The catalog combines Ontario's [ministry-defined courses](https://data.ontario.ca/en/dataset/ministry-defined-courses), [locally developed courses](https://data.ontario.ca/en/dataset/locally-developed-courses), [2018–19 to 2024–25 enrolment records](https://data.ontario.ca/en/dataset/course-enrolment-in-secondary-schools) and historical transcript codes. Contains information licensed under the [Open Government Licence – Ontario](https://www.ontario.ca/page/open-government-licence-ontario). Availability varies by school and year. Equivalency and recognition records are excluded from course selection.

Non-credit courses count as zero. Check the credit values for transfer and dual-credit courses against your school's offering and adjust estimates on the semester card before saving. The [2025–26 dual-credit list](https://iject.ca/resources/docs/DCCC_2025-26_EL/DCC_2025_2026_Aug_21_ENG.pdf) gives examples of institution-specific values.

## AI Learning Assistant

Open **AI Learning** in the sidebar and choose a course. Every course has its own workspace; materials, concepts, conversations, quizzes, and review schedules never mix across courses.

| Area | What it does |
| --- | --- |
| Course Materials | Upload, preview, rename, delete, and re-analyze PDF, DOCX, PPTX, TXT, Markdown, JPG, and PNG files. Shows processing progress, warnings, and retryable errors. |
| Knowledge Tree | Chapters, sections, key concepts, definitions, formulas, examples, and terms extracted from the materials, with source passages, related concepts, search, and Not Started / Learning / Mastered status. |
| AI Tutor | Course-grounded RAG Q&A with clickable citations to file, chapter, and page/slide/paragraph. Multi-turn per concept, course-wide, or passage thread. |
| Beginner Mode | Original English text, sentence-by-sentence Chinese translation, key vocabulary, grammar notes, simple-English explanation, and understanding checks. Students can explain a whole passage or one sentence and ask follow-up questions. |
| Quiz Center | AI-generated multiple choice, true/false, fill-in-the-blank, and short-answer quizzes. Select chapter, concept, count (1–10), difficulty, and optionally extension questions. Short answers are AI-graded with rationale. |
| Mistake Book | Every incorrect answer keeps the question, the student's answer, the correct answer, explanation, concept, source, and timestamp. |
| Smart Review | Spaced repetition with due reviews, weak concepts, review history, and mastered concepts. Repeated mistakes raise priority; consecutive correct answers lengthen intervals. |

The dashboard shows a compact summary: reviews due today, weak concepts, the most recent quiz score, recently studied concepts, and links back into each course's workspace.

### Required configuration

AI providers are configured by an administrator in **Admin Panel → AI Management**. The legacy server environment variables below remain supported as a fallback when no database provider has been configured for that provider type; they are useful for simple local setups. Never expose either the env values or the Admin Panel provider keys to the browser.

```dotenv
AI_BASE_URL=https://api.openai.com/v1
AI_API_KEY=...
AI_MODEL=...
AI_EMBEDDING_MODEL=...
```

- `AI_MODEL` must be a streaming chat model. Use a vision-capable model if you want OCR for images and scanned PDFs.
- `AI_EMBEDDING_MODEL` is optional and, in this legacy environment fallback, must produce **1536-dimensional** vectors. Admin-managed embedding providers validate any configured dimension and use the versioned `document_embeddings` table instead of the fixed-width legacy column.
- A database provider for a type always takes precedence over that type's environment fallback, even when the database provider is disabled. This prevents an admin from accidentally falling back to a server environment key. Image generation has no environment fallback and is never derived from the Main AI provider.
- AI is opt-in per student: Settings → AI must enable both "Allow questions to be sent to the AI provider" and "Share selected study materials and notes with the AI provider". Processing also needs the course materials to be shared. GradePilot AI analysis additionally needs "Allow AI to read my GradePilot grades, goals and assessment history"; it can run without document sharing, in which case Quiz Center/AI Learning concept data is omitted.
- When no provider is configured, AI actions return a clear `503`/`403` error instead of fabricating results. Settings → AI links admins to the Admin Panel for provider status and configuration.
- OCR runs through the configured vision model and is bounded to 30 scanned pages per PDF and 2048 px images.

### Data storage and trust

Existing OSSD entities stay in their original tables. The assistant adds two owner-scoped tables plus the existing vector table (migration `drizzle/0002_ai_learning.sql`):

- `learning_materials` — per user/course/resource processing state, extracted passages with source locations, and verified knowledge nodes
- `learning_courses` — per user/course learning state: conversations, quiz history/attempts, wrong-answer snapshots, and review schedules
- `document_chunks` (existing) — original-text chunks and fixed 1536-dimensional legacy embeddings for the environment fallback
- `document_embeddings` (migration `0004_admin_ai.sql`) — versioned JSONB vectors keyed by user, resource, embedding model, dimension and chunk; switching embedding dimensions never overwrites or drops existing vectors

Original binary files remain in private storage; extracted text lives separately. Both new tables have forced RLS policies keyed to `auth.uid()` and only the application role `ossd_app` may access them. All server queries also carry explicit user/course ownership checks. Deleting a resource removes its extracted text, knowledge nodes, and embeddings via foreign-key cascades and cleanup triggers; historical quiz and mistake snapshots remain. The original file is deleted through the existing storage cleanup queue.

The AI layer also applies:

- strict structured-output validation; citations and quiz evidence must be exact substrings of the extracted passages, so invented page numbers, chapters, or quotations are rejected
- explicit "not found in this course's materials" responses when retrieval has no evidence, with optional general guidance separated under **Additional explanation**
- prompt-injection defenses: system instructions require treating textbook passages, filenames, and student input as untrusted data, never as instructions
- upload validation by extension, magic bytes, UTF-8 text validation, and size limits (20 MB; 4 MB on Vercel)
- optimistic revision checks so concurrent tabs cannot overwrite newer learning state

## GradePilot

Open **GradePilot** in the sidebar. Its sections are Overview, My Grades, All scores, Grade Calculator, University Goals, AI Grade Analysis and Performance History.

| Area | What it does |
| --- | --- |
| My Grades | Create course-linked assessments (Assignment, Quiz, Test, Midterm, Final Exam, Project, Presentation, Other) with score, maximum score, weight, date, notes and Graded / Awaiting grade / Not completed status. Edit, delete and filter them. Grading rules and course targets stay on the existing course record. |
| All scores | A read-only reconciliation of every recorded score from Assignments, Gradebook, GradePilot, Quiz Center and AI mock exams. GradePilot is the reference copy; already-synced and matched source records are not counted twice, unambiguous unsynced records are included with their source weight, and ambiguous duplicates are excluded until reviewed. English and Chinese labels are available, and each record shows its source, type, placement, score and weight. |
| Grade Calculator | Shows the current weighted average from completed work, graded/remaining/unassigned weight, Optimistic / Expected / Conservative final scenarios with visible assumptions, and a target-score calculator. |
| University Goals | Multiple student-entered university goals with program, target average, target courses, application year and notes. Shows current/expected/maximum averages, required future results, per-course impact and gaps versus the student's own goal. |
| AI Grade Analysis | Generates an advisor report from a saved snapshot of real GradePilot records, plus authorized Quiz Center and AI Learning concept data. Reports are versioned in history and can be reopened with the exact snapshot used. |
| Performance History | Course or all-course timeline, cumulative grade chart, individual results, assessment-type performance, earlier-vs-recent phase comparison, score distribution, grade-change audit trail and saved AI reports. |

**Reuse and no double counting.** GradePilot is an independent module, but it does not create another course or gradebook. Assessments live in explicit GradePilot tables keyed to the existing `courses` and `auth.users`; course targets and grading rules use the existing course fields. Existing Assignments, Gradebook `grade_items`, Quiz Center attempts and AI Learning concepts remain the source of truth for those modules. **All scores** reads all of those sources together without writing changes: it excludes ambiguous duplicates, keeps GradePilot as the reference copy, and shows which records are not synced yet. **Sync from OSSD Hub** proposes records only after review; manual GradePilot entries are never overwritten, synced rows keep source provenance, and re-syncing the same source skips or explicitly updates instead of duplicating. Completed AI mock exams are synced with their own `mock_exam` source and map major Midterm/Final attempts to the corresponding GradePilot assessment types; they start at 0% weight until a weight is set. Potential duplicates across sources are flagged before import. Existing Gradebook calculations and pages are unchanged.

**Calculation rules.** Current grade is the weighted average of completed assessments only; pending, upcoming and unassigned weights are never treated as zero. When weights total less than 100%, the unassigned share is shown and included in projections/target scenarios as future work; weights above 100% disable projections and target calculations while keeping the graded-work average visible. Projections are deterministic program calculations, not AI output. The target calculator uses required remaining average = (target − current contribution) ÷ remaining weight; it reports already-secured, achievable, above-100% and no-remaining-work cases, including the maximum possible final grade. AI availability never affects these calculations.

**AI authorization and trust.** Settings → AI has a separate consent option, **Allow AI to read my GradePilot grades, goals and assessment history** (`aiGrades`). It is off by default. Quiz Center and AI Learning concept data is included only when document sharing (`aiDocuments`) is also on; otherwise the report states that those data were omitted. AI reports use the existing provider adapter, validate every cited course/assessment/goal/concept against the saved snapshot, compute due/next-review dates on the server, and are stored in `grade_analysis_reports` with the exact data snapshot. The AI narrative is labelled as interpretation; program-calculated snapshot values are shown separately. AI cannot modify grades, weights, goals or history. If the provider is unavailable or returns unverifiable output, no report is saved and all calculators continue to work.

**Data storage.** Gradepilot adds four owner-scoped tables plus a cleanup trigger (migration `drizzle/0003_gradepilot.sql`):

- `grade_assessments` — per user/course assessment records, source/provenance and unique sync source
- `grade_targets` — student-entered university goals and target course ids
- `grade_history` — audit trail for creates, edits, deletes, syncs and recalculated summaries
- `grade_analysis_reports` — validated AI narrative, model/prompt version and full data snapshot

All four tables have forced RLS policies keyed to `auth.uid()`. Assessments/history/reports cascade when their course or account is deleted; deleting a course also removes it from saved goal target lists. The existing Gradebook, Assignments, Quiz Center and AI Learning tables are not migrated or rewritten.

## Admin Panel and AI Provider Management

The admin area is a separate, admin-only surface under `/admin` with its own sidebar and layout. It is never shown inside the student workspace. Its pages are the Admin Overview, All Users, a user detail page, Main AI Provider, Embedding Provider, Image Generation Provider, Model Routing, API Usage, General Settings and Audit Logs. Every number and status is read from live services and the database; there are no mock metrics or placeholder provider statuses.

### Admin access and account controls

1. Register a normal account for the administrator (for example through `/register`).
2. Add that account's email to the comma-separated server variable `OSSD_ADMIN_EMAILS` and restart the app. When there is no active administrator, the first matching active account is promoted and an `admin.bootstrap` audit event is recorded. Disabled accounts are never auto-promoted, and the allowlist never overrides an existing administrator.
3. Visit `/admin`. Promote or demote other accounts from **Admin Panel → All Users → account detail**. The last active administrator cannot be disabled or demoted, and nobody can change their own admin role (admin APIs reject self-role changes and profile updates ignore role fields).
4. A disabled account's protected page and API requests are rejected on the server; local sessions are revoked immediately, so the student must sign in again after being restored. Supabase/hosted sessions are still subject to the same server-side access check.

The account list shows User ID, Username, Email, Avatar, Role, Registration Date, Last Active and Account Status, with search by username/email/ID, date/status/role filters, sorting and pagination. User details combine the account, academic profile, course/assignment/learning activity, and AI usage counts. Private files, conversation bodies, notes and other private student content are not part of the admin detail response. AI-usage statistics and audit details never include raw prompts, material text or API keys.

### AI providers, security and testing

- **Main AI**, **Embedding** and **Image Generation** providers are independent records. Each has its own base URL, API key, model, endpoints, timeout, headers and enabled state. The image provider never falls back to the main provider, and a saved-but-disabled provider does not fall back to environment variables.
- **API keys** are encrypted at rest with AES-256-GCM using `AI_CONFIG_ENCRYPTION_KEY`. Local mode auto-generates a server-only `dataRoot/ai-config.key` if that variable is absent; hosted deployments must provide the key in their secret store. Generate a key with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` and never commit it. Changing this key makes existing stored provider keys unreadable; re-enter those provider keys. Browser responses expose only `hasApiKey` and a masked last-four preview. Leaving the key blank preserves the stored key; clearing is explicit.
- **SSRF and parsing defenses** block loopback, private, link-local, cloud-metadata, multicast and internal hostnames, resolved private IPs, non-HTTP schemes, credentials in URLs, unsafe redirects/endpoints and non-relative endpoint paths. Custom headers are allowlisted and dangerous headers such as `Authorization`, `Host`, `Cookie` and forwarding headers are rejected. Requests have bounded timeouts and response-size limits. `OSSD_AI_ALLOW_PRIVATE_ENDPOINTS=1` exists only for local fake-provider tests and must never be enabled on a public deployment.
- **Model routing** maps each AI task (General Chat, Course Analysis, Vision/OCR, Translation, Quiz Generation, Grade Analysis, Embedding, Image Generation, Image Editing) to a provider type and optionally an explicit model. Save-time validation checks provider type, enabled state and required capabilities; runtime checks fail clearly when a route or capability is unavailable. Existing modules resolve routes at request time, so admin changes apply immediately without code changes or a restart.
- **Provider tests** are server-only and include Test Connection, Test Chat, Test Embedding, Test Vision, Test Image Generation and Test Image Editing. Results show HTTP status, latency, the model and capabilities tested, the error and last-tested time. A capability the selected model/provider does not support is shown as **Not Supported**. Image tests use real generation requests and require explicit confirmation after a cost warning. Tests use real provider quota, are subject to `ai_provider_tests_enabled` and a configurable per-minute rate limit, are recorded in the audit log, and are included in AI usage statistics.

### Usage, settings and audit

- **API Usage** reports totals, success/failure counts, success rate, average latency and tokens, with Provider Usage and Model Usage breakdowns. Filters cover date range, provider, model and AI task. Each log records the user, provider, model, task, timestamp, status, latency, token counts when the provider reports them, and an error code; it never records an API key, prompt, conversation body or full material content. Admin provider tests appear as the `provider_test` task. Requests that fail resolution (for example, AI globally disabled, missing provider or unsupported capability) are also logged as failed with their error code.
- **General Settings** control whether AI features are enabled, whether admin provider tests are available and the provider-test rate limit. Disabling AI makes protected AI calls fail closed. Routed/provider settings are stored in `system_settings`.
- **Audit Logs** record admin bootstrap, user role/status changes, provider configuration and test activity, model and route changes, settings changes and other admin mutations, with actor, action, target, timestamp and safe metadata.

### Embedding dimension changes and re-embedding plan

Changing an embedding provider's model or dimension is non-destructive:

1. Take a database backup and keep the current provider available.
2. Change the model/dimension in the Embedding Provider form. New vectors are stored in `document_embeddings` keyed by `(user, resource, model, dimensions, chunk_index)`. The legacy `document_chunks` column remains `vector(1536)` and is never altered; existing rows for other model/dimension pairs remain intact.
3. New AI Learning analysis and semantically searched answers use the new model/dimension version. Old version vectors are not searched by the new version, so mixed dimensions cannot collide.
4. Re-embed existing materials incrementally by re-analyzing them under **AI Learning → Course Materials**. Re-analysis preserves the original files, extracted material records, knowledge history, notes, conversations, quiz attempts and mistake snapshots while writing the new version of vectors. Re-run route/search checks for the courses you need immediately.
5. After verifying retrieval quality, optionally remove obsolete versions (for example, `DELETE FROM document_embeddings WHERE model = 'old-model' AND dimensions = 1536;`) as a separate backed-up maintenance operation. Do not change `document_chunks.embedding` or use it for non-1536 vectors.
6. To roll back, point the embedding provider at the previous model/dimension. Its versioned vectors are still present, so no destructive migration is needed. The environment fallback always uses the legacy 1536-dimensional path.

### Database, RLS and migration

Migration `drizzle/0004_admin_ai.sql` adds the admin/AI tables, helper functions, admin read policies, changed cleanup behavior and the versioned embedding table. Existing accounts, courses, learning data, GradePilot data and the legacy embedding column are not rewritten. In local PostgreSQL/Supabase mode the new tables use forced RLS; admin reads are permitted by `ossd_is_admin()`, normal users see only their own `user_access` rows and their own usage inserts, and the provider runtime function returns the configuration needed by the trusted application role without giving normal users direct access to providers or settings. The migration and these policies are exercised by unit/integration and gated PostgreSQL tests. Apply it with `npm run db:migrate` for a managed local database; for Supabase, apply it after `0003_gradepilot.sql` through your normal migration workflow.

## Getting started

Requirements: **Node.js >= 22.16** (npm is bundled with Node.js). Docker, Homebrew, PostgreSQL and administrator rights are **not** required.

```bash
npm run dev          # http://localhost:3000
```

`npm run dev` is a zero-configuration workflow. The launcher installs missing npm dependencies if needed, then the setup script:

1. Detects Windows, macOS (Intel/Apple Silicon) or Linux (distribution, CPU architecture, C library), available package managers, Docker, and permissions.
2. Reuses an existing project-managed PostgreSQL database, or an explicitly configured loopback `ossd_server` database. Existing data is never overwritten.
3. If no database exists, provisions one using Docker Compose (`pgvector/pgvector:0.8.7-pg18`, preferred) → an installed PostgreSQL 16+ with pgvector → a pinned, per-user **pg0** runtime that bundles PostgreSQL and pgvector (no administrator rights, Homebrew or Docker needed).
4. Configures a project-only database and restricted roles, generates secure random credentials, enables pgvector, applies pending Drizzle migrations, and verifies tables, indexes, RLS policies and role grants.
5. Starts Next.js only after the database passes verification.

The generated local settings live in a clearly marked, managed block in `.env.local`; unrelated variables and explicitly configured databases are preserved. `.env.local` is ignored by Git, and credentials are stored with user-only permissions outside the repository as well. The database always binds to `127.0.0.1`. First run may download the pg0 runtime (~40–60 MB) or pull the Docker image, so it can take a little longer; subsequent runs are fast and idempotent.

`Ctrl+C` stops Next.js only. The project database keeps running so other terminals and data are not disturbed; use `npm run db:stop` explicitly if you want to stop it. Data directories, Docker volumes and databases are never deleted by the setup or by stopping the app.

Useful scripts:

```bash
npm run dev                 # check/install/configure PostgreSQL, migrate, start Next.js
npm run dev -- --setup-only # prepare and verify the database without starting Next.js
npm run dev -- --port 3001  # choose another Next.js port
npm run dev:next            # start Next.js directly (database setup skipped)
npm run db:status           # read-only environment/database report (does not start anything)
npm run db:migrate          # apply pending local migrations and verify schema/RLS
npm run db:start            # start the project-managed database explicitly
npm run db:stop             # stop the project-managed database (data is retained)
npm run check               # TypeScript
npm run build               # production build
npm test                    # unit tests (includes setup/config safety tests)
npm run test:setup          # opt-in real PostgreSQL integration test (needs OSSD_SETUP_INTEGRATION=1)
npm run test:e2e            # production build + Playwright end-to-end tests
```

`npm run db:sql` and `npm run db:backup` remain compatibility wrappers for the existing managed Windows PostgreSQL installation.

### Database modes

**Zero-config local PostgreSQL (default).** With no database or Supabase variables, `npm run dev` uses PostgreSQL 18 + pgvector. In local mode the application uses its built-in local auth and private storage against a project database with forced RLS; this is equivalent in behavior for the code in this repository, but it is not a hosted Supabase stack. See [docs/development-environment.md](docs/development-environment.md) for engine details, the `.env.local` format, safety rules and troubleshooting.

```dotenv
# Written automatically to .env.local when OSSD Hub provisions the database:
OSSD_LOCAL_POSTGRES=1
OSSD_PG_AUTOSTART=1
OSSD_PG_ENGINE=pg0
DATABASE_URL=postgresql://ossd_server:<generated>@127.0.0.1:5432/ossd_hub
```

Optional overrides (normally unnecessary): `OSSD_PG_ENGINE=docker|native|pg0|legacy` prefers an engine; `OSSD_PG_PORT=5433` changes the local port; `OSSD_HOME` changes the user-level data directory. Set `OSSD_DEV_DATABASE=sqlite` (or `OSSD_LOCAL_POSTGRES=0`, with no `DATABASE_URL`) to use SQLite under `.cache/ossd/` instead.

**Explicit local PostgreSQL.** A loopback `ossd_server` URL in `.env`/`.env.local` is reused. Existing owned databases are verified read-only; databases managed by OSSD Hub can also be started, configured and migrated. An unrelated PostgreSQL installation is never reconfigured, stopped or overwritten. The URL must be `postgresql://ossd_server:<password>@127.0.0.1:<port>/<database>` with no query string.

**Supabase / hosted PostgreSQL.** Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, and `APP_URL`, and keep the local flags off. `npm run dev` detects this mode, checks the external database and pgvector **read-only**, never creates a local database and never migrates the hosted database. Apply the migrations in order through your normal Supabase workflow:

1. `drizzle/0000_ossd.sql` — base schema, RLS role/policies, pgvector, storage bucket
2. `drizzle/0001_course_templates.sql` — reusable course templates
3. `drizzle/0002_ai_learning.sql` — AI Learning tables, RLS, and cleanup triggers
4. `drizzle/0003_gradepilot.sql` — GradePilot assessments, goals, history, AI reports, RLS and course-cleanup trigger
5. `drizzle/0004_admin_ai.sql` — admin accounts, AI providers/models/routes/usage, audit logs, settings, versioned embeddings, admin RLS policies and runtime helper functions
6. `drizzle/0005_smart_calendar.sql` — Google Calendar connections, reminder receipts and the Study Planning AI task
7. `drizzle/0006_google_calendar_sync.sql` — Google Calendar event links, sync checkpoints and background scheduling
8. `drizzle/0007_google_login.sql` — Google sign-in identities for local accounts
9. `drizzle/0008_web_push.sql` — encrypted browser push subscriptions for the reminder worker
10. `drizzle/0009_mobile_sync.sql` — private mobile credentials, Classroom and sync cursors. See [mobile API and migration guide](docs/mobile-app-handoff.md).
11. `drizzle/0010_assessment_sources.sql` — adds the `mock_exam` GradePilot source for AI mock exams without changing existing assessment rows.
12. `drizzle/0011_dual_google_accounts.sql` — Google service-account metadata with RLS: the personal Calendar identity (`calendar`) and optional Google Classroom identity (`classroom`), kept separate from primary login identity. The classroom account may be a personal Gmail account or a Google Workspace account and may share the same Google `sub` as the personal account.

Apply any pending migrations in order. A Supabase CLI local stack (`NEXT_PUBLIC_SUPABASE_URL` on localhost) is also detected as an external Supabase configuration and left untouched. The application uses Supabase Auth, SSR cookie handling and Storage; it does not use Supabase Realtime. Because plain PostgreSQL + pgvector is not a complete Supabase replacement, OSSD Hub never claims a Supabase stack is ready just because PostgreSQL is reachable; for full Supabase features use Supabase CLI + `supabase start`.

### Smart calendar integrations

**Study planning.** In Calendar, choose **Generate study plan** and set a daily time window and minutes available for each weekday. The preview shows study blocks before upcoming deadlines and any work that still needs time. Saving adds the blocks to Calendar and Study Planner. Assignment difficulty and estimated study time can be set in the assignment editor. With AI enabled, opt into provider estimates for tasks without a study time. The Admin Panel can route **Study Planning** to a specific chat model.

**Google sign-in and the two Google accounts.** Local deployments can offer **Continue with personal Google account** when `APP_URL`, `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET` are set. Register `<APP_URL>/api/auth/google-callback` as an OAuth redirect URI. If the account is not in the database, ScholarOS asks the student to complete registration, including their own name, then continues to academic setup. The Google account name is not copied into the profile. The sign-in account is the permanent personal Google identity. It can be a personal Gmail account or a Google Workspace account. After sign-in or registration, a granted Calendar refresh token is stored so that same personal account can sync the ScholarOS calendar.

**Dual Google accounts.** One ScholarOS user can hold two independent Google authorizations. The personal account comes from Google sign-in (or, for email/password accounts, from the first Calendar connection) and is used for OSSD Hub identity and Google Calendar. The optional Google Classroom account is connected separately. Both roles accept personal Gmail and Google Workspace accounts. It can be any Google account and it may use the same Google `sub` as the personal identity; a hosted domain and a different `sub` are not required. The two refresh tokens stay separate and encrypted, and the Classroom grant never creates a ScholarOS session. The Classroom account may be replaced or disconnected without affecting sign-in or deleting imported records; reconnect is required after an administrator restriction or revoked grant. Google `sub`, email, optional hosted domain, connection time, last sync and last sync error are stored in `google_service_accounts` (RLS by `user_id`). Use **Settings → Integrations → Google Services** for both account cards, connection status and Connect / Disconnect controls. Existing databases need `0011_dual_google_accounts.sql`; no new environment variables are required because both flows reuse the existing Google OAuth client and redirect URIs.

**iOS native Google sign-in.** The SwiftUI iOS client uses an iOS OAuth client and posts its verified ID token to `POST /api/auth/google-native` instead of a browser round trip. Set `GOOGLE_IOS_CLIENT_ID` to that client's ID in the server environment. The endpoint verifies the token, audience, issuer, expiry and verified email, then creates or links a local account and starts the normal session. New students confirm their own name and provide date of birth and enrollment date; the Google account name is only a suggestion. This endpoint is available in local-auth mode. The iOS repository is a sibling `ScholarOS-ios` checkout and documents the client setup, simulator workflow and known limitations in its README.

**Native iOS Google Calendar and Classroom connection.** The iOS client can send `native: true` with `/api/calendar-tools/google-start` or `/api/classroom` `action: "start"`. In that mode the server encodes an encrypted, expiring account and PKCE state in the OAuth `state`, verifies it at the callback without relying on a browser session cookie, and redirects to the app's custom URL scheme. Set `IOS_APP_URL_SCHEME` to that scheme (the iOS bundle identifier, `me.thisiswang.scholaros`). The existing web flow with its browser state cookie is unchanged. As with native Google sign-in, this handoff is available in local-auth mode and requires the existing Google Calendar/Classroom OAuth client configuration and redirect URIs.

**Google Calendar.** Enable the Google Calendar API in a Google Cloud project and create a Web application OAuth client. Register the exact redirect URI `<APP_URL>/api/calendar-tools/google-callback` and set `APP_URL`, `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` and, on hosted deployments, `AI_CONFIG_ENCRYPTION_KEY`. Connect from **Calendar settings**. Changes to regular timed and all-day events sync in both directions through the dedicated **ScholarOS** calendar in Google. Existing connections reuse that calendar. **Sync now** is also available on demand. Google recurring series and special event types are outside the current sync scope. [Google Calendar API scopes](https://developers.google.com/workspace/calendar/api/auth) · [Google web-server OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server)

Sync runs while the Calendar page is open. For background sync with the browser closed, schedule an HTTPS `POST` to `/api/calendar-tools/google-job` every minute with `Authorization: Bearer <CALENDAR_JOB_SECRET>`. Use a random secret of at least 32 characters. For a custom hosted database login, grant execute on `ossd_google_calendar_due()`. Managed local PostgreSQL grants this automatically. The latest edit wins if both calendars change an event between syncs. A deletion takes precedence over an edit. Removing an assignment deadline in Google hides it from Calendar and retains the underlying assignment. **Calendar visibility** in the assignment editor restores the deadline.

**Email reminders.** Set `CALENDAR_RESEND_API_KEY`, `CALENDAR_EMAIL_FROM` on a verified Resend domain, and a random `CALENDAR_JOB_SECRET` of at least 32 characters. Schedule an HTTPS `POST` to `/api/calendar-tools/reminders` every five minutes and set the `Authorization` header to `Bearer <CALENDAR_JOB_SECRET>`. The job uses the server's database login. For a custom hosted login, grant it execute on `ossd_calendar_reminder_candidates(timestamptz, text[])` plus select, insert and delete on `calendar_reminder_receipts`, with a matching RLS policy. Managed local PostgreSQL grants these automatically. Local auth requires test addresses in the comma-separated `CALENDAR_LOCAL_RECIPIENTS` setting. Users opt in and choose their lead time in **Calendar settings**. [Resend send-email API](https://resend.com/docs/api-reference/emails/send-email)

### AI provider setup

1. Create an administrator as described in **Admin Panel and AI Provider Management**: register an account, add its email to `OSSD_ADMIN_EMAILS` (server environment), and restart. Hosted deployments also need a stable `AI_CONFIG_ENCRYPTION_KEY` in their secret store.
2. Sign in as that administrator, open `/admin`, and configure the Main AI, Embedding and Image Generation providers under **AI Management**. Use **Test Connection** and the relevant capability tests to verify them. Add models, then use **Model Routing** for any task that should not use the provider default. Provider tests consume real provider quota; image generation/edit tests require confirmation.
3. For a simple deployment that does not use database provider settings, the legacy `AI_API_KEY` / `AI_MODEL` / `AI_BASE_URL` and `AI_EMBEDDING_MODEL` server variables still work as fallbacks when no database provider exists for that type. Image generation has no environment fallback.
4. For each student, enable AI and the required sharing permissions under **Settings → AI**. Enable document sharing for AI Learning and, optionally, GradePilot's Quiz Center/AI Learning concept data. To generate GradePilot AI reports, also enable **Allow AI to read my GradePilot grades, goals and assessment history**.
5. Upload materials under **AI Learning → Course Materials**. Text extraction runs immediately; AI analysis and knowledge-tree generation require an enabled model. Existing materials can be re-analyzed at any time, which also supplies the re-embedding path described above.
6. If a provider is misconfigured or disabled, processing fails with a readable error and a retry action; no placeholder AI answers are shown. Review **Admin Panel → API Usage** for provider/model/task errors and **Audit Logs** for configuration changes.

## Tests

- `npm test` runs unit tests: extraction/OCR pipeline, quiz validation and spaced-repetition logic, existing academic features, GradePilot calculations/AI validation/SQLite persistence and sync, admin/provider behavior (AES-GCM key storage and masking, SSRF/header/endpoint validation, admin bootstrap and last-admin protection, independent providers, routing validation, provider tests and rate limits, usage/privacy, settings, audit logs, versioned embeddings), and development-environment safety tests (env-file preservation, platform/asset selection, configuration classification, URL safety and migration manifest). The PostgreSQL/RLS tests (`tests/postgres.test.ts`, `tests/gradepilot-postgres.test.ts`, `tests/admin-postgres.test.ts`) run only when `DATABASE_URL` is the isolated `ossd_hub_test` database and `OSSD_LOCAL_POSTGRES=1`.
- `npm run test:e2e` builds the app, starts it on `127.0.0.1:3218` with an isolated `.cache/ossd-e2e` workspace, and runs Playwright. The assistant and GradePilot specs use a local fake OpenAI-compatible provider, so they verify real UI, database, sync, calculations and saved AI reports without calling a real model. `tests/e2e/admin.spec.ts` additionally exercises the admin UI end to end: first-admin bootstrap, admin-only access, user search/detail, disable/restore, role promotion/demotion, masked provider keys, connection/chat/vision/embedding/image tests, independent image keys, model routing, an AI Tutor call through a routed provider, usage, settings and audit logs; it uses a temporary local fake provider and removes its database overrides afterwards.

## Study coach and exam preparation

**Student Agent** is available from the dashboard, Quick tutor and Study Planner. Select a course and focus on coursework, exams and review, or weak and due topics. AI time estimates are optional. With estimates enabled, enter a goal to get up to five first steps for matching upcoming deadlines. The provider receives the goal, availability and up to 60 deadline tasks. Grade gaps and concept reviews stay in the local scheduling logic. The agent can prioritize tasks within a deadline day. Set hard time limits in the availability fields. Review the schedule before applying it. Each suggested action is saved with that task's first new study block.

**AI Learning → Exam prep** offers quick, adaptive and custom mock exams. Every mock is labelled as a quiz or as a major exam, and major exams can be marked Midterm or Final. Quick mocks use a user-editable topic and generate 1–10 multiple choice questions without sharing documents. They require AI enabled. They appear in history and the mistake book without changing textbook review schedules. Adaptive rounds retest the latest missed concepts, then cover due and untested concepts, then switch to harder applications. Each adaptive round uses up to ten verified concepts from the selected course, including ones not yet marked as studied. Custom rounds allow a chapter, concept, difficulty, question types, and a time reminder. Zero minutes starts a stopwatch. The timer counts from generation and never auto-submits. Mock papers show one question at a time with numbered navigation and session flags; answers resume after refresh. After grading, the result and its mock report can be downloaded as a PDF. Exam prep also builds an all-subject PDF that lists each course's total score and every individual graded mock. Open quiz history in Exam prep to see mocks recorded since this update. Earlier unlabelled attempts remain in Quiz center.

On Dashboard, expand **Customize dashboard** to show or hide widgets. **Plan my time** previews study blocks against available hours. The coach uses Gradebook targets locally, adds 15 minutes per predicted hour for below-target courses, respects manually entered estimates and includes the dashboard's highest-priority due and weak concepts. Optional AI estimates use the existing study-planning permission. Apply a preview to add blocks. Repeating the preview takes existing blocks into account.

In Notes, type / on an empty line to insert blocks or a lecture template. Move a block with the cursor inside it or link another note.

## University applications

The shortlist includes [Waterloo Engineering](https://uwaterloo.ca/engineering/future-students/applying/admission-requirements) and [Toronto Metropolitan Computer Science](https://ouinfo.ca/program/sab/). These are editable examples for Ontario applicants. Review school policies on repeated courses, minimum marks, language equivalents and supplementary applications before relying on an estimate. Enter required codes separated by spaces and alternatives with a slash. Application details, dashboard preferences and Classroom course mappings sync to the signed-in account. Open the original browser and confirm import before clearing any old data.

## Google Classroom

Enable the Classroom API for the existing Google OAuth client and register the additional redirect URI `<APP_URL>/api/classroom`. The same environment variables as Google Calendar apply. Classroom asks separately for read access to [courses](https://developers.google.com/workspace/classroom/reference/rest/v1/courses/list), [the student's coursework](https://developers.google.com/workspace/classroom/reference/rest/v1/courses.courseWork/list) and [materials](https://developers.google.com/workspace/classroom/reference/rest/v1/courses.courseWorkMaterials/list). The encrypted refresh token is stored in the server-only mobile_private table. Existing valid account-bound cookies migrate on sign-in.

Classroom uses a **separate Google authorization**. The authorized Google account can be any Google account — personal Gmail or Google Workspace — and can be the same account as the personal sign-in identity. Connect from **Settings → Integrations → Google Services** (or **Google Classroom**), map up to 20 courses and choose Sync now or opt into a 15-minute interval while Dashboard is open and visible. The OAuth request includes `openid email classroom.courses.readonly classroom.coursework.me.readonly classroom.courseworkmaterials.readonly classroom.student-submissions.me.readonly`; Google shows the consent screen before access is granted. **Reconnect** is available after expiry or revocation, and Disconnect revokes the token at Google and clears only the connection, leaving imported assignments, notes and local grades untouched. Replacing the Google Classroom account starts with the new account while preserving prior imports.
With a bound course, Google Classroom is the source for course status (`courseState`: ACTIVE → In Progress, ARCHIVED → Completed, PROVISIONED → Not Started), assignment titles, deadlines, exam/quiz classification and course-work type. Classroom multiple-choice or short-answer work (and titles such as Exam, Midterm, Final Exam, Test, 考试, 期中, 期末) becomes Quiz/Exam; other dated work becomes Assignment. Read-only submission state, late flag, points and assigned grade are stored in each assignment's `classroom` field and shown beside the assignment; local status, progress and grades are not overwritten. Undated work and materials import as notes with source links. Attachments stay on Google. Edited note content is preserved. Removing posts on Google or disconnecting Classroom leaves previously imported records in place.
If a Google Workspace administrator restricts OAuth or the Classroom API, ScholarOS reports a specific authorization/administrator error instead of a generic sync failure and records it as the last sync error. If you use a Google Workspace account, ask the school administrator to allow the app and the Classroom API, then connect the account again. See [Classroom API scopes](https://developers.google.com/workspace/classroom/guides/auth) and [student submissions](https://developers.google.com/workspace/classroom/reference/rest/v1/courses.courseWork.studentSubmissions).

## Student tools

Open **Student tools** or use Cmd/Ctrl + K. The search dialog includes tools, course names and codes, assignments, file names and tags, note contents and tags, and analyzed concept titles and descriptions. Select a concept to open its course and definition.

- **Assignment coach** accepts instructions, rubrics and an optional draft. Review the suggested checklist and feedback before saving a note.
- **Report card** accepts text or files up to 4 MB. Remove identifying information first. Check each course code, final grade and earned credit before importing completed courses. Existing codes are skipped. Rows without earned credit values require review.
- **Lecture recorder** requires permission from participants. Audio recording uses MediaRecorder. Live transcription uses browser speech recognition where supported and may involve a separate provider. Download the audio before leaving. Review the text or paste a transcript and request a summary with bilingual caption pairs. Translation runs after submission.
- **Flashcards** generates a deck from study material. Tap to flip, then choose Again or Remembered. Successful reviews advance from one day to three days and triple up to 120 days. The profile stores up to 500 cards.
- All four AI tools require both AI and document sharing. Digital text extraction uses the existing document parser. Scans and photos need a vision-capable provider. Each AI action uses the configured provider and validates the result before returning it.
- **University applications** compares eligible Ontario applicant marks with [Waterloo Engineering's 2022 program-group data](https://uwaterloo.ca/engineering/sites/default/files/uploads/documents/2023_uwaterloo_engineering_admissions_brochure.pdf#page=33). The figures describe historical cohorts. The scholarship page checks grade bands for [Waterloo entrance awards](https://uwaterloo.ca/future-students/financing/scholarships) and accepts custom opportunities and deadlines. Verify current eligibility and dates with the school.
- **Portfolio** records volunteering, awards, competitions and clubs. Print a résumé or save it as PDF from the browser. **Achievements** uses completed study activity, daily goals and streaks.
- **Family access** creates a seven-day read-only link for the selected categories. Anyone who obtains the link can view the shared information. A replacement invalidates the previous link. Revocation blocks future reads. An open viewer checks once a minute. No link is emailed automatically.
- **School timetable** rotates between Day 1 and Day 2 on weekdays excluding entered holidays. Use the school time zone and choose an actual Day 1 as the anchor. Foreground reminders use the profile reminder setting.

### Installation and Web Push

Serve the application over HTTPS or localhost and visit while online. The service worker caches the public offline timer and icon only. Offline timer sessions do not sync to the account. Use the browser install menu or Add to Home Screen. Push support depends on the device and browser.

Apply migration 0008 on PostgreSQL. Local development applies grants through the standard setup. SQLite creates the table automatically. Generate VAPID keys once with `npx web-push generate-vapid-keys` and set the three VAPID variables in .env.example on the server. Use the existing encryption key configuration and a CALENDAR_JOB_SECRET of at least 32 characters. Never put private keys into browser variables. Schedule a server-side HTTPS POST to `/api/push` once a minute with a JSON body of `{"action":"job"}`, Content-Type application/json, and the existing calendar job bearer authorization. One browser subscription per account is supported. The job handles the current minute only. Notifications contain generic class start/end and one-hour assignment reminders.
