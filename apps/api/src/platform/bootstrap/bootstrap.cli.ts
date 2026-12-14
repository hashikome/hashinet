import { parseArgs } from "node:util";
import { HttpSignInService } from "../../core/auth/sign-in-service.js";
import { loadConfig } from "../../core/config/config.js";
import { createPrismaClient } from "../../core/database/client.js";
import { bootstrapPlatform } from "./bootstrap.js";

// bun run platform:bootstrap --email admin@example.com
// Run once on a fresh database, in the API image in production: it invites the admin through auth's
// sign-in service. Running it again sends the invitation again until the admin has accepted it.
const { values } = parseArgs({ options: { email: { type: "string" } } });
if (!values.email) {
  process.stderr.write("Usage: bun run platform:bootstrap --email <email>\n");
  process.exit(2);
}
const config = loadConfig();
if (config.signIn === null) {
  process.stderr.write("Sign-in isn't configured: set SIGNIN_URL and the OIDC settings.\n");
  process.exit(2);
}
const db = createPrismaClient(config.databaseUrl);
try {
  const result = await bootstrapPlatform(db, new HttpSignInService(config.signIn), {
    email: values.email,
  });
  process.stdout.write(
    `Platform admin: ${result.admin}; default packages: ${result.defaultPackages}.\n`,
  );
} finally {
  await db.$disconnect();
}
