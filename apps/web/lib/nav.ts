import type { Me, MembershipRole, VenueRecord } from "@hashinet/types";
import type { IconName } from "@/components/ui/icons";

interface NavLink {
  href: string;
  label: string;
  /** A space's own menu (Help, Account and security) is words alone. */
  icon?: IconName;
}
interface NavGroup {
  label: string;
  icon: IconName;
  links: { href: string; label: string }[];
}
/** A plain heading over the links that follow (Help's areas). */
interface NavHeading {
  heading: string;
}
export type NavEntry = NavLink | NavGroup | NavHeading;

/** The prototype's names for each role (app.js `roleName`). */
export const ROLE_NAME: Record<MembershipRole, string> = {
  admin: "Admin",
  manager: "Manager",
  operator: "Operator",
  owner: "Owner",
  business_manager: "Business manager",
  accountant: "Accountant",
  venue_manager: "Venue manager",
  venue_operator: "Venue operator",
};

/** What each role does, said once for Invite someone, Change role and an invitation opened. */
export const ROLE_DOES: Record<MembershipRole, string> = {
  admin: "Runs HashiNet",
  manager: "Runs businesses' onboarding and routers",
  operator: "Installs routers at the setups handed to them",
  owner: "Owns the business",
  business_manager: "Runs every venue: its team, packages and payments",
  accountant:
    "Keeps the books: sales, expenses, cash and reports, every venue; changes nothing else",
  venue_manager: "Runs the venues you choose: their team and their day",
  venue_operator: "Sells at the counter of the venues you choose",
};

/** What the way back to `homeOf` is called. */
export const homeLabelOf = (me: Me) => (homeOf(me) === "/issues" ? "Issues" : "Overview");

/** Where a workspace opens: the Overview, or for the platform's operators their worklist. */
export const homeOf = (me: Me) =>
  me.active.scope === "platform" && !me.active.capabilities.includes("platform.overview")
    ? "/issues"
    : "/overview";

/**
 * The menu, from what the workspace may do (`capabilities`) and only the screens that exist; the
 * prototype's other entries arrive with their slices.
 */
export function navOf(me: Me, venues: VenueRecord[]): NavEntry[] {
  const can = (action: string) => me.active.capabilities.includes(action);
  // Reports read what the records say (prototype `analytics`, workspace business-money.md, 7). A
  // business's sales report is Takings, so it doesn't share a name with Finance › Sales; on the
  // platform, Sales is sales across businesses with HashiNet's fees, for its admins and managers only.
  const platform = me.active.scope === "platform";
  const sales = can(platform ? "analytics.platform.read" : "analytics.read");
  const reports = can("analytics.read")
    ? [
        // Financial is the books' report, for whoever keeps them (prototype `analytics`); on the
        // platform, HashiNet's own books (prototype `pfinancial`).
        ...(can(platform ? "books.platform.read" : "books.read")
          ? [{ href: "/reports/financial", label: "Financial" }]
          : []),
        ...(sales ? [{ href: "/reports/sales", label: platform ? "Sales" : "Takings" }] : []),
        { href: "/reports/usage", label: "Usage" },
        // Whether HashiNet works: HashiNet's whole team (prototype `reliability`).
        ...(can("analytics.reliability.read")
          ? [{ href: "/reports/reliability", label: "Reliability" }]
          : []),
      ]
    : [];
  // The Audit log stands alone at the end of every menu that has it, never inside a section.
  const audit: NavLink[] = can("audit.read")
    ? [{ href: "/audit", label: "Audit log", icon: "audit" }]
    : [];
  const issues: NavLink[] = can("issue.read")
    ? [{ href: "/issues", label: "Issues", icon: "issues" }]
    : [];
  if (me.active.scope === "platform") {
    const finance = [
      ...(can("billing.overview") ? [{ href: "/billing", label: "Billing" }] : []),
      ...(can("cost.read") ? [{ href: "/costs", label: "Costs" }] : []),
    ];
    const manage = can("business.read")
      ? [
          { href: "/businesses", label: "Businesses" },
          { href: "/venues", label: "Venues" },
          { href: "/routers", label: "Routers" },
        ]
      : [];
    // Operators have a short list with no groups: sections would only add clicks.
    if (!can("team.read")) {
      const icons: Record<string, IconName> = {
        "/businesses": "businesses",
        "/venues": "venues",
        "/routers": "routers",
      };
      return [
        ...issues,
        ...reports.map((l) => ({ ...l, icon: "analytics" as const })),
        ...manage.map((l) => ({ ...l, icon: icons[l.href] })),
      ];
    }
    return [
      ...(can("platform.overview")
        ? [{ href: "/overview", label: "Overview", icon: "overview" as const }]
        : []),
      ...issues,
      // Finance: what businesses owe HashiNet, and what running HashiNet costs.
      ...(finance.length ? [{ label: "Finance", icon: "payments" as const, links: finance }] : []),
      ...(reports.length ? [{ label: "Reports", icon: "analytics" as const, links: reports }] : []),
      ...(manage.length ? [{ label: "Manage", icon: "manage" as const, links: manage }] : []),
      {
        label: "Platform",
        icon: "platform",
        links: [
          { href: "/team", label: "Team" },
          ...(can("account.read") ? [{ href: "/accounts", label: "Accounts" }] : []),
        ],
      },
      ...(can("fees.read")
        ? [
            {
              label: "Settings",
              icon: "settings" as const,
              links: [
                { href: "/fees", label: "Fees" },
                ...(can("portal.defaults.read")
                  ? [{ href: "/settings/portal", label: "Captive portal" }]
                  : []),
              ],
            },
          ]
        : []),
      ...audit,
    ];
  }
  // Issues sit right after the Overview, above Live sessions.
  const top: NavLink[] = [{ href: "/overview", label: "Overview", icon: "overview" }, ...issues];
  if (can("session.read"))
    top.push({ href: "/sessions", label: "Live sessions", icon: "sessions" });
  if (can("voucher.read")) top.push({ href: "/vouchers", label: "Vouchers", icon: "vouchers" });
  const entries: NavEntry[] = [...top];
  // Finance holds the money's records, for whoever keeps the books: the whole business's, or a venue
  // manager's venues'. Whoever only sells has their day on Today.
  if (can("books.read")) {
    const finance = [
      ...(can("payment.read") ? [{ href: "/sales", label: "Sales" }] : []),
      ...(can("expense.read") ? [{ href: "/finance/expenses", label: "Expenses" }] : []),
      // A venue manager's Bills to pay is their venues' bills; HashiNet's invoices are the owner's.
      ...(can("billing.read") || can("expense.read")
        ? [{ href: "/bills", label: "Bills to pay" }]
        : []),
      // The whole business's keepers see its cash and loans; a venue manager the cash at their venues.
      ...(can("cash.read")
        ? [
            {
              href: "/finance/cash",
              label: can("money_account.read") ? "Cash and loans" : "Cash",
            },
          ]
        : []),
      ...(can("money_account.read") ? [{ href: "/finance/accounts", label: "Accounts" }] : []),
    ];
    entries.push({ label: "Finance", icon: "payments", links: finance });
  }
  if (reports.length) entries.push({ label: "Reports", icon: "analytics", links: reports });
  // One Routers list (the business's, following the menu's venue), then the devices seen.
  const manage = [
    ...(can("router.read") && can("venue.list") && venues.length
      ? [{ href: "/routers", label: "Routers" }]
      : []),
    ...(can("device.read") ? [{ href: "/devices", label: "Devices" }] : []),
  ];
  if (manage.length) entries.push({ label: "Manage", icon: "manage", links: manage });
  // Venues have a bigger scope than routers and devices: they belong with the business. A
  // business's members are its People; Team is HashiNet's own staff.
  const business = [
    ...(can("venue.list") ? [{ href: "/venues", label: "Venues" }] : []),
    ...(can("team.read") ? [{ href: "/team", label: "People" }] : []),
  ];
  if (business.length) entries.push({ label: "Business", icon: "team", links: business });
  const settings = [
    ...(can("business.profile.read") ? [{ href: "/settings/general", label: "General" }] : []),
    ...(can("package.read") && can("venue.list") ? [{ href: "/packages", label: "Packages" }] : []),
    ...(can("brand.update") ? [{ href: "/settings/portal", label: "Captive portal" }] : []),
  ];
  if (settings.length) entries.push({ label: "Settings", icon: "settings", links: settings });
  return [...entries, ...audit];
}
