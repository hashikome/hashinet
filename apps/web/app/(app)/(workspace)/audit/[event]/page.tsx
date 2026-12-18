import { AuditLog } from "../audit-log";

/** The Audit log with one event open: its address, as the log keeps it while it is open. */
export default async function AuditEventPage({
  params,
  searchParams,
}: {
  params: Promise<{ event: string }>;
  searchParams: Promise<{ about?: string | string[] }>;
}) {
  const { event } = await params;
  const { about } = await searchParams;
  return <AuditLog opened={event} account={typeof about === "string" ? about : null} />;
}
