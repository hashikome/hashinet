import { Accounts } from "../accounts";

/** Accounts with one account open: its address, as the list keeps it while it is open. */
export default async function AccountPage({ params }: { params: Promise<{ account: string }> }) {
  const { account } = await params;
  return <Accounts opened={account} />;
}
