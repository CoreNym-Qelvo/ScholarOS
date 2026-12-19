export type EngineKind = "legacy" | "native" | "pg0" | "docker";

export const ENGINE_KINDS: EngineKind[] = ["legacy", "native", "pg0", "docker"];

export const ENGINE_LABELS: Record<EngineKind, string> = {
  legacy: "existing PostgreSQL",
  native: "native PostgreSQL",
  pg0: "pg0 embedded PostgreSQL",
  docker: "Docker Compose PostgreSQL + pgvector",
};

export function isEngineKind(value: string | undefined): value is EngineKind {
  return value === "legacy" || value === "native" || value === "pg0" || value === "docker";
}

export function normalizeEngineHint(value: string | undefined): EngineKind | undefined | "invalid" {
  if (!value || value.trim().toLowerCase() === "auto") return undefined;
  const normalized = value.trim().toLowerCase();
  return isEngineKind(normalized) ? normalized : "invalid";
}
