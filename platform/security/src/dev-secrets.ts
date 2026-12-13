// .env.example ships dev-only defaults (every one starts with "dev-only-") so the doc's
// `cp .env.example .env` works. This guard stops them from reaching production.

const DEV_ONLY_PREFIX = "dev-only-";

/** Throws in production (APP_ENV=production) if any listed variable still holds a dev-only value. */
export function assertNoDevSecrets(env: Record<string, string | undefined>, keys: readonly string[]): void {
  if (env.APP_ENV !== "production") return;
  const offending = keys.filter((key) => env[key]?.startsWith(DEV_ONLY_PREFIX));
  if (offending.length > 0) {
    throw new Error(
      `Refusing to start with APP_ENV=production: ${offending.join(", ")} still use dev-only values from .env.example.`,
    );
  }
}
