"use client";

import { MoneyAccounts } from "@/components/books/money-accounts";
import { Head } from "@/components/ui/ui";
import { PaymentWays } from "@/components/venues/payment-ways";
import { useCan } from "@/lib/session";

/**
 * Finance › Accounts (prototype `paydetails`): where the business's money sits, and the ways guests pay
 * into it. Accounts and ways to be paid are kept apart (workspace business-money.md, 3); the owner adds
 * both.
 */
export default function AccountsPage() {
  const can = useCan();
  return (
    <>
      <Head
        title="Accounts"
        sub="Where the business's money sits, and the ways guests pay into it."
      />
      <MoneyAccounts edit={can("money_account.manage")} />
      <PaymentWays edit={can("payment_way.manage")} />
    </>
  );
}
