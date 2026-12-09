# Premium Collections — Database Repair Plan

**Status:** Planning only; no repairs have been performed.  
**Basis:** Scope-limited evidence in [the interim database audit](./PREMIUM_COLLECTIONS_COMPLETE_DATABASE_AUDIT.md).  
**Approval:** Each repair, migration, permission change, or deployment requires separate owner approval.

## Guardrails

- Do not use the unclassified live project for write-capable tests.
- Do not apply a migration based solely on a local SQL file or an earlier API error.
- Do not expose service credentials or retrieve customer records for diagnosis.
- Make changes only after the actual remote schema, migration history, and application expectations have been compared.
- Keep production changes, if later approved, separate from this investigation and validate first in an isolated staging environment.

## Dependency-ordered plan

| Order | Work item | Required evidence / dependency | Proposed action after approval | Validation |
|---|---|---|---|---|
| 1 | Classify the target and establish a safe inspection environment | Owner confirms environment and provides an isolated staging project or an approved metadata-only inspection path | Document project purpose, access method, and backup/rollback expectations; do not change production | Confirm target identity and that inspection access cannot write application data |
| 2 | Complete a schema-only inventory | Read-only inventory of relevant objects and policies; no application rows | Compare remote objects with tracked migrations and backend expectations | Independently reproduce inventory; verify no data rows were read |
| 3 | Resolve the shared live-state discrepancy | Verify the reported missing field, related reset behavior, pause function, signature, and migration history | Prepare a narrowly scoped migration or code adjustment only if the comparison proves one is needed | Apply first to staging; test shared state reads and pause/resume behavior across owner, developer, and customer paths |
| 4 | Diagnose individual API failures | Sanitized request method/path/status, backend handler trace, and verified database dependency for each issue | Fix each established cause at its source; avoid treating all HTTP 400s as one failure | Add focused regression tests and exercise the affected path in staging |
| 5 | Verify customer identity persistence | Confirmed product requirements plus inspected identity-related schema and code dependencies | Align server-side source of truth and browser convenience cache only if a gap is confirmed; preserve duplicate display-name support and non-verified TikTok names | Test new and returning identities, duplicate display names, and device/browser behavior without real customer data |
| 6 | Verify presence, comments, moderation, and reactions | Inventory plus backend write/read frequency and expiry behavior | Design changes for idempotent presence, bounded retention, and batched reaction persistence if evidence requires them | Use synthetic staging data; test expiry, duplicate prevention, moderation, batching, and recovery |
| 7 | Assess scalability and operations | Query plans/metrics and connection behavior from staging; no production stress tests | Address measured bottlenecks before any capacity claim | Run an approved staged load test with synthetic traffic and documented limits; do not extrapolate without results |
| 8 | Production release, if separately approved | Successful staging validation, reviewed migration, rollback plan, and owner sign-off | Schedule the minimum approved change and monitor it | Verify health and affected user flows; retain a rollback path and audit record |

## Risks and dependencies

- The reported live-state issue may explain a shared failure path, but it does not establish the root cause of every endpoint error.
- A missing API field can reflect an absent database object or an API-schema visibility/cache issue; distinguish these before changing schema.
- Function availability and execution safety depend on verified signatures and privileges; neither should be changed speculatively.
- Identity and viewer-presence changes can affect privacy, duplicate handling, and write volume. Confirm data-retention and identity requirements before implementation.
- A 20,000-concurrent-viewer target is not validated by schema inspection alone. Application fan-out, database connections, provider quotas, and measured workload all matter.
- Any production migration or permission change carries availability and security risk and needs a separately approved implementation and rollback plan.

## Current state

This plan is a proposed sequence, not authorization to execute it. No SQL, migrations, permission changes, code changes, or deployments were performed as part of preparing this document. Wait for separate owner approval before beginning repairs.

