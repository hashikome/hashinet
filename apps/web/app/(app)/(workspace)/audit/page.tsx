import { AuditLog } from "./audit-log";

/** The Audit log, nothing open; `?about=` narrows it to one person's account, from Accounts. */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ about?: string | string[] }>;
}) {
  const { about } = await searchParams;
  return <AuditLog opened={null} account={typeof about === "string" ? about : null} />;
}
