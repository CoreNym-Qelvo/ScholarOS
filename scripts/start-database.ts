/**
 * Public start/readiness facade for the managed local database.
 *
 * Starting never installs a replacement for existing data and never stops a
 * service; stopping is an explicit user action handled by db:stop.
 */
export { ensureManagedEngineRunning, type ManagedPreparation } from "./lib/local-flow";
export {
  checkDatabaseConnection,
  databaseWaitSeconds,
  friendlyConnectionError,
  waitForDatabase,
  waitForDatabaseStop,
  type ConnectionResult,
} from "./wait-for-database";
