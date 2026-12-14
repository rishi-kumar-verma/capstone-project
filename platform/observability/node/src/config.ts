export function envString(key: string, fallback: string): string {
  const value = process.env[key];
  return value ? value : fallback;
}

export function envInt(key: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[key] ?? "", 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable ${key}`);
  }
  return value;
}
