import { db } from "../src/lib/db";
import { createAdminSessionToken, guardMutation, guardRead, verifyAdminSessionToken } from "../src/lib/security/guard";

const TEST_ADMIN_TOKEN = "spotbot-security-test-secret-0123456789";
Object.defineProperty(db.auditLog, "create", {
  configurable: true,
  value: async () => ({}),
});

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail: string): void {
  if (ok) {
    passed++;
    console.log(`  PASS — ${name} (${detail})`);
  } else {
    failed++;
    console.error(`  FAIL — ${name} (${detail})`);
  }
}

function request(headers: Record<string, string> = {}): Request {
  return new Request("https://spotbot.test/api/bot/start", {
    method: "POST",
    headers,
  });
}

const previousNodeEnv = process.env.NODE_ENV;
const previousAdminToken = process.env.ADMIN_TOKEN;

try {
  Reflect.set(process.env, "NODE_ENV", "production");
  delete process.env.ADMIN_TOKEN;

  console.log("\n=== Security baseline: mutation authentication ===");

  const missingConfiguration = await guardMutation(
    request({ origin: "https://spotbot.test" }),
    "security:missing-admin-config",
  );
  check(
    "Production fails closed when ADMIN_TOKEN is not configured",
    missingConfiguration?.status === 503,
    `status=${missingConfiguration?.status ?? "allowed"}`,
  );

  process.env.ADMIN_TOKEN = "too-short";
  const weakConfiguration = await guardMutation(
    request({ origin: "https://spotbot.test" }),
    "security:weak-admin-config",
  );
  check(
    "Production rejects weak admin secrets shorter than 32 bytes",
    weakConfiguration?.status === 503,
    `status=${weakConfiguration?.status ?? "allowed"}`,
  );

  process.env.ADMIN_TOKEN = TEST_ADMIN_TOKEN;
  const sessionToken = createAdminSessionToken();
  check(
    "Signed admin session is valid",
    verifyAdminSessionToken(sessionToken),
    "valid HMAC and unexpired timestamp",
  );
  check(
    "Expired admin session is rejected",
    !verifyAdminSessionToken(sessionToken, Date.now() + 13 * 60 * 60 * 1000),
    "expiry is enforced",
  );
  check(
    "Tampered admin session is rejected",
    !verifyAdminSessionToken(sessionToken.slice(0, -1) + (sessionToken.endsWith("a") ? "b" : "a")),
    "signature mismatch",
  );

  const noToken = await guardMutation(
    request({ origin: "https://spotbot.test" }),
    "security:missing-token",
  );
  check(
    "Mutation without an admin credential is rejected",
    noToken?.status === 401,
    `status=${noToken?.status ?? "allowed"}`,
  );

  const wrongToken = await guardMutation(
    request({ origin: "https://spotbot.test", "x-admin-token": "wrong-secret" }),
    "security:wrong-token",
  );
  check(
    "Mutation with an incorrect admin credential is rejected",
    wrongToken?.status === 401,
    `status=${wrongToken?.status ?? "allowed"}`,
  );

  const validToken = await guardMutation(
    request({ origin: "https://spotbot.test", "x-admin-token": TEST_ADMIN_TOKEN }),
    "security:valid-token",
  );
  check(
    "Mutation with a valid admin credential is accepted",
    validToken === null,
    `status=${validToken?.status ?? "allowed"}`,
  );

  const cookieToken = await guardMutation(
    request({ origin: "https://spotbot.test", cookie: `spotbot_admin=${sessionToken}` }),
    "security:cookie-token",
  );
  check(
    "HttpOnly admin session cookie authenticates browser mutations",
    cookieToken === null,
    `status=${cookieToken?.status ?? "allowed"}`,
  );

  const crossSite = await guardMutation(
    request({
      origin: "https://attacker.invalid",
      "sec-fetch-site": "cross-site",
      "x-admin-token": TEST_ADMIN_TOKEN,
    }),
    "security:cross-site",
  );
  check(
    "Cross-site mutation is rejected even with a valid credential",
    crossSite?.status === 403,
    `status=${crossSite?.status ?? "allowed"}`,
  );

  const rateLimitKey = `security:rate-limit:${Date.now()}`;
  const first = await guardMutation(
    request({ origin: "https://spotbot.test", "x-admin-token": TEST_ADMIN_TOKEN }),
    rateLimitKey,
    { maxRequests: 1, windowMs: 60_000 },
  );
  const second = await guardMutation(
    request({ origin: "https://spotbot.test", "x-admin-token": TEST_ADMIN_TOKEN }),
    rateLimitKey,
    { maxRequests: 1, windowMs: 60_000 },
  );
  check(
    "Mutation rate limit rejects requests beyond the configured threshold",
    first === null && second?.status === 429,
    `first=${first?.status ?? "allowed"}, second=${second?.status ?? "allowed"}`,
  );

  const readDenied = await guardRead(request(), "security:private-read");
  check(
    "Private read endpoint rejects unauthenticated requests",
    readDenied?.status === 401,
    `status=${readDenied?.status ?? "allowed"}`,
  );

  const readAllowed = await guardRead(
    request({ cookie: `spotbot_admin=${sessionToken}` }),
    "security:private-read-cookie",
  );
  check(
    "Private read endpoint accepts a valid admin session",
    readAllowed === null,
    `status=${readAllowed?.status ?? "allowed"}`,
  );
} finally {
  if (previousNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
  else Reflect.set(process.env, "NODE_ENV", previousNodeEnv);

  if (previousAdminToken === undefined) delete process.env.ADMIN_TOKEN;
  else process.env.ADMIN_TOKEN = previousAdminToken;
}

console.log(`\n===== Security checks: ${passed} passed / ${failed} failed =====`);
process.exitCode = failed > 0 ? 1 : 0;
