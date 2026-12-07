import { AuditLog } from "../audit-log";

/** The Audit log with one event open: its address, as the log keeps it while it is open. */
export default async function AuditEventPage({ params }: { params: Promise<{ event: string }> }) {
  const { event } = await params;
  return <AuditLog opened={event} />;
}
