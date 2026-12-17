import { parseArgs } from "node:util";
import { loadConfig } from "../../core/config/config.js";
import { createPrismaClient } from "../../core/database/client.js";
import { transferAdmin } from "./transfer-admin.js";

// bun run platform:transfer-admin someone@example.com
// Moves the admin role to someone already on HashiNet's team. It asks for the address again at the
// terminal, so it can't run unattended. A first admin is platform:bootstrap-admin's.
const { positionals } = parseArgs({ allowPositionals: true });
const email = positionals[0]?.trim().toLowerCase() ?? "";
if (email === "" || positionals.length > 1) {
  process.stderr.write("Usage: bun run platform:transfer-admin <email>\n");
  process.exit(2);
}
if (!process.stdin.isTTY) {
  process.stderr.write(
    "transfer-admin asks at a terminal before changing anything; it can't run unattended.\n",
  );
  process.exit(2);
}
const again = (prompt("Type the new admin's address again:") ?? "").trim().toLowerCase();
if (again !== email) {
  process.stderr.write("The addresses differ: nothing changed.\n");
  process.exit(1);
}
const db = createPrismaClient(loadConfig().databaseUrl);
try {
  const result = await transferAdmin(db, { email });
  if (result.moved) {
    process.stdout.write(
      `${result.to} is HashiNet's admin. ${result.from} is a manager now, and their sessions have ended.\n`,
    );
  } else {
    const why = {
      no_admin: "HashiNet has no admin: invite one with platform:bootstrap-admin.",
      not_on_team: `${email} isn't on HashiNet's team: invite them from Team first.`,
      not_active: `${email} is leaving or deactivated: they can't take the role until they're active again.`,
      already: `${email} is HashiNet's admin already.`,
    }[result.why];
    process.stderr.write(`${why} Nothing changed.\n`);
    process.exit(result.why === "already" ? 0 : 1);
  }
} finally {
  await db.$disconnect();
}
