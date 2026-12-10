/**
 * Prisma 7 reads the datasource URL from prisma7.config.ts; the PostgreSQL
 * driver adapter also receives the same URL at runtime.
 */
export function resolveDatabaseUrl(configuredUrl = process.env.DATABASE_URL): string {
  if (!configuredUrl) {
    throw new Error("DATABASE_URL is required. Configure the Supabase PostgreSQL connection string.");
  }
  let parsed: URL;
  try {
    parsed = new URL(configuredUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid PostgreSQL connection URL.");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use the postgres:// or postgresql:// protocol.");
  }
  return configuredUrl;
}
