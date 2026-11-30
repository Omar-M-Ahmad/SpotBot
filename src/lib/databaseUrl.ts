import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Resolve SQLite paths relative to prisma/schema.prisma, matching the
 * repository's previous datasource.url behavior. This prevents Prisma CLI
 * and the runtime adapter from accidentally opening two different databases.
 */
export function resolveDatabaseUrl(
  configuredUrl = process.env.DATABASE_URL || "file:../db/custom.db",
): string {
  if (!configuredUrl.startsWith("file:")) return configuredUrl;

  const raw = configuredUrl.slice("file:".length);
  const queryIndex = raw.indexOf("?");
  const rawPath = queryIndex >= 0 ? raw.slice(0, queryIndex) : raw;
  const query = queryIndex >= 0 ? raw.slice(queryIndex) : "";

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    throw new Error("DATABASE_URL contains an invalid encoded SQLite path.");
  }

  const absolutePath = path.resolve(process.cwd(), "prisma", decodedPath);
  return `${pathToFileURL(absolutePath).href}${query}`;
}
