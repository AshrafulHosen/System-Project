# Marketplace workflow

## Repository audit

- Next.js App Router renders the public marketplace and the role dashboards. Shared data modules map Supabase records to UI models. Sensitive files, payments, verification, and moderation use route handlers and server-side database functions.
- Auth users link to `users` and one authoritative role profile. Clients own projects. Projects receive freelancer proposals, which may include proposal milestones. A contract points to its accepted proposal and records the parties and project.
- Contract milestones own submissions, revisions, events, and disputes. Payments and the escrow ledger track settlement at the contract or milestone level. Completed contracts can receive a review in each direction. The fraud analysis and moderation records belong to a review.
- The project already has database-backed saved talent, private project files, a project posting wizard, freelancer profile details, milestone planning and execution, escrow settlement, two-sided reviews, notification reading, and dispute and refund administration.
- Discovery originally retrieved broad lists and filtered locally. The job feed used browser-local bookmarks. The posting wizard collected fields it did not save, and offered an hourly option even though contracts use fixed settlement amounts.
- Proposal submission originally wrote headline and milestone rows separately. Client acceptance changed the proposal before attempting contract creation. Workspace reads could materialize missing contracts or display local fallbacks.
- Existing TalkJS account signing identifies the user. Contract membership and production provider configuration need separate verification. Legacy demo interfaces and incomplete profile, email, and administration actions need their own review.

## Implementation order

1. Persist project details and saved jobs. Move discovery selection, ordering, and pagination to PostgreSQL.
2. Connect proposal submission and hiring to transactional database operations and route existing UI controls through those operations.
3. Extend existing contract, milestone, workspace, notification, and admin paths from authenticated database records. Preserve financial functions and review eligibility.
4. Exercise the connected path and record exactly which checks and provider flows were run.

## Delivered workflows

| Area | Status | Behavior |
| --- | --- | --- |
| Project posting and discovery | Implemented | The wizard saves budget range, pricing type, scope, deadlines, requirements, screening questions, visibility, and existing attachments. Owners can edit drafts, publish, pause, resume, close, or cancel eligible listings. Supabase handles query, status, category, skill, budget, experience, type, ordering, and pagination. Freelancers can save listings to their account and see where they have applied. Unlisted projects remain shareable by link. |
| Talent discovery and profiles | Implemented for core discovery | Server-side search matches skills, name, title, and location, with filters for hourly rate, experience, rating, availability, and saved talent. Profile controls persist experience and availability. Freelancers opt in to showing their existing portfolio links publicly. Identity badges reflect each profile's NID verification status. |
| Proposals and hiring | Implemented | Workers can submit, edit pending proposals, and withdraw pending or shortlisted proposals. Clients can read the full proposal and screening answers, shortlist, remove a shortlist entry, decline, or hire. The award transaction locks the project, creates one pending contract, marks the project in progress, and updates competing proposals and alerts. |
| Contract workspace | Implemented for acceptance and non-financial changes | The hiring transaction freezes the scope, proposed work, price, and milestones. Freelancer acceptance records the agreement version and time. Funding requires an active contract. Either party can request a scope or deadline change, and another party must accept it before the version changes. The history retains earlier terms. Workspace activity uses agreement and milestone events alongside single-payment records. |
| Milestones, escrow, reviews, and disputes | Existing workflows retained | Existing milestone planning, funding, work submissions, revisions, approval, release, disputes, refunds, and two-sided review actions remain backed by the existing database functions. Completion also advances the project when its contract completes. |
| In-app notifications | Implemented for new workflow events | New and withdrawn proposals, shortlisting, award, invitation, acceptance, agreement changes, completion, and listing moderation use existing notification storage with deduplication. The notification inbox supports unread counts and marking entries as read. |
| Administration | Implemented for listing moderation | Administrators can archive and restore eligible listings with a recorded reason. Archived listings are hidden from public discovery and public detail reads. The owner is notified. Existing review, fraud, and dispute moderation stays in use. |
| TalkJS | Requires provider configuration | The server checks contract membership and provisions the two participants. Browser code opens the server-provisioned conversation. Both parties retain access after completion. Existing provider conversations keep their previous identifiers and need review before any history migration. |

## Migrations

| Migration | Purpose |
| --- | --- |
| `20261204000000_marketplace_discovery.sql` | Project fields and lifecycle validation, persistent bookmarks, and project search |
| `20261204010000_marketplace_hiring.sql` | Transactional proposal and hiring actions, versioned acceptance, and completion events |
| `20261204020000_marketplace_profiles.sql` | Public portfolio links, profile experience, talent search, and screening validation |
| `20261204030000_marketplace_agreement_changes.sql` | Bilateral contract changes and agreement history |
| `20261204040000_marketplace_moderation.sql` | Admin-only listing moderation, audit history, and archive visibility |

## Configuration

Set `TALKJS_BROWSER_SYNC_DISABLED=true` after disabling browser synchronization for users and conversations in the TalkJS dashboard. Chat also requires the existing TalkJS app ID and server secret. [TalkJS browser synchronization settings](https://talkjs.com/docs/Features/Security/Browser_Synchronization/)

The five migrations were applied to the disposable local Supabase project. The production application needs the same migrations.

During a staged rollout, project discovery, talent discovery, saved talent, and existing profile fields can still read the earlier schema. Find Work uses the paged project search. The new proposal and contract actions and saved-project storage require the marketplace migrations.

## File inventory

- Marketplace pages changed in `src/app` include the landing page, job details, new project, contract list and workspace, messages, escrow, workspace listing, and the client, freelancer, and admin dashboards.
- Existing component changes are in `BidModal.tsx`, `JobBidsModal.tsx`, `JobFeed.tsx`, `FreelancerDirectory.tsx`, `jobpost/JobPostWizard.tsx`, `onboarding/FreelancerProfileEditor.tsx`, `chat/TalkJSChat.tsx`, and the dashboard workspace, proposal, listing, and message widgets under `src/components`.
- Existing data and server changes are in `src/lib/data/{jobs,freelancers,proposals,contracts,mappers}.ts`, `src/lib/payments/contracts-server.ts`, `src/lib/security/request.ts`, and `src/types/index.ts`. The existing payment-initiation, contract-file, and chat-token routes were also updated.
- New routes cover proposal submission and actions, contract acceptance, agreement changes, contract chat, project moderation, and project editing. Shared additions include `src/lib/marketplace/server.ts`, `src/lib/talkjs-server.ts`, `src/components/projects/ProjectListingActions.tsx`, and `src/components/projects/ContractAgreementChanges.tsx`.
- Verification additions are `supabase/tests/marketplace_workflow.test.sql`, `tests/integration/marketplace-api.mjs`, and this report. Configuration documentation is in `.env.example`.

## Verification

- All 45 existing unit tests passed.
- The local marketplace SQL suite passed for discovery, proposal transactions, listing moderation, award retries, participant authorization, agreement versions, and change history using the API's database role.
- The existing milestone escrow, two-sided review, and account access SQL suites passed. The milestone suite covers funding reconciliation, revisions, escrow release, duplicate prevention, dispute/refund, and final completion with local fixtures.
- A browser walkthrough using signed-in test accounts passed for project publishing, bookmark persistence after reload, a screening answer, proposal submission and editing, shortlisting, award, and contract acceptance.
- The marketplace HTTP suite passed against the local development server. It also checked that funding returns HTTP 409 while acceptance is pending, award retries return the same contract, competing applications close, and an accepted amendment creates a new agreement version.
- Targeted ESLint reported 0 errors and 27 warnings. The optimized Next.js production build passed, including TypeScript and static page generation. The environment blocked launching the production server, so the runtime walkthrough used the local development server.

## Remaining work

- General single-payment budget amendments need a separate financial workflow. Existing milestone plan amendments remain available where eligible.
- Rich public portfolio entries, private freelancer uploads organized by milestone, and a dedicated consolidated dispute-evidence workflow are partial. Existing support includes public portfolio links, private client project files, and milestone submission links.
- Automated deadline reminders, skill-match alerts, and transactional marketplace email delivery remain to be implemented.
- Live TalkJS provisioning and a real SSLCOMMERZ Sandbox checkout still need verification with configured provider environments. The completed browser walkthrough did not submit money or exercise a live provider.
