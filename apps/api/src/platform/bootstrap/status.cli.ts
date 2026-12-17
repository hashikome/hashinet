import { loadConfig } from "../../core/config/config.js";
import { createPrismaClient } from "../../core/database/client.js";
import { adminStatus, describeAdmin } from "./admin-status.js";

// bun run platform:status: who HashiNet's admin is, or that it has none and how to make one.
const db = createPrismaClient(loadConfig().databaseUrl);
try {
  process.stdout.write(`${describeAdmin(await adminStatus(db))}\n`);
} finally {
  await db.$disconnect();
}
