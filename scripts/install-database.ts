/**
 * Public installation facade for the local database engines.
 *
 * The low-level adapters (Docker Compose, installed PostgreSQL, pg0 and the
 * legacy managed Windows layout) live in ./lib/engines.ts. This module keeps
 * the suggested `install-database.ts` entry point stable for tooling and tests
 * that want to reason about candidate selection/installation without starting
 * Next.js.
 */
export {
  freshEngineCandidates,
  installFreshEngine,
  type FreshEngineBuilder,
  type FreshCandidates,
  type InstallAttemptFailure,
  type InstallResult,
} from "./lib/engines";
export { installFirstFreshEngine, type FreshInstallOutcome } from "./lib/local-flow";
