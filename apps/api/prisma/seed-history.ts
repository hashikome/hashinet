import { Prisma, type PrismaClient } from "../src/generated/prisma/client.js";

/**
 * Invented history for a business, so Analytics and the venue pages are seen at full density:
 * about 90 days of sales at the counter and online, and the sessions that followed, busiest in the
 * evenings and at weekends. A fixed seed makes every run the same; it is written once.
 */
export async function seedHistory(
  db: PrismaClient,
  businessId: string,
  venueIds: string[],
  now = new Date(),
): Promise<void> {
  if ((await db.payment.count({ where: { providerReference: { startsWith: "SEED-" } } })) > 0) {
    await voucherEachSale(db, now);
    await endPastSessions(db, now);
    return;
  }
  const packages = await db.package.findMany({
    where: { businessId, isActive: true, venueId: null },
    orderBy: { priceTsh: "asc" },
  });
  if (packages.length === 0) return;
  let state = 20261128;
  // mulberry32: small, and the same numbers every run.
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)] as T;
  // Guests come back: each venue has its regulars' phones and a stream of new ones.
  const macOf = (venue: number, n: number) =>
    `02:5E:${String(venue).padStart(2, "0")}:${(n >> 8).toString(16).padStart(2, "0")}:${(n & 255).toString(16).padStart(2, "0")}:00`.toUpperCase();
  const payments: Prisma.PaymentCreateManyInput[] = [];
  const sessions: Prisma.WifiSessionCreateManyInput[] = [];
  const DAY = 86_400_000;
  // Evening-heavy hours, in Dar es Salaam (UTC+3).
  const hours = [
    7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 18, 19, 19, 19, 20, 20, 20, 21, 21, 22,
  ];
  let ref = 0;
  for (let back = 90; back >= 0; back -= 1) {
    const day = new Date(now.getTime() - back * DAY);
    const weekday = day.getUTCDay();
    const weekend = weekday === 0 || weekday === 6 ? 1.5 : weekday === 5 ? 1.25 : 1;
    // Growing over the quarter, as a new venue's would.
    const growth = 0.6 + 0.4 * ((90 - back) / 90);
    venueIds.forEach((venueId, v) => {
      const size = [14, 9, 6][v] ?? 5;
      const sales = Math.round(size * weekend * growth * (0.7 + random() * 0.6));
      for (let i = 0; i < sales; i += 1) {
        const hour = pick(hours);
        const at = new Date(
          Date.UTC(
            day.getUTCFullYear(),
            day.getUTCMonth(),
            day.getUTCDate(),
            hour - 3,
            Math.floor(random() * 60),
          ),
        );
        if (at > now) continue;
        const r = random();
        const pkg =
          r < 0.55
            ? packages[0]
            : r < 0.9
              ? (packages[1] ?? packages[0])
              : packages[packages.length - 1];
        if (!pkg) continue;
        ref += 1;
        payments.push({
          provider: random() < 0.7 ? "cash" : "mobile_money",
          status: "paid",
          paidAt: at,
          createdAt: at,
          amountTsh: pkg.priceTsh,
          packageId: pkg.id,
          venueId,
          providerReference: `SEED-${ref}`,
        });
        // Each sale's sessions: one or two, a regular's phone half the time.
        const device = random() < 0.5 ? Math.floor(random() * 40) : 100 + ref;
        const count = random() < 0.6 ? 1 : 2;
        let start = at.getTime() + 2 * 60_000;
        for (let s = 0; s < count; s += 1) {
          const minutes = Math.round(20 + random() * (pkg.durationMinutes >= 1440 ? 300 : 55));
          const end = start + minutes * 60_000;
          const live = end > now.getTime();
          sessions.push({
            venueId,
            packageId: pkg.id,
            macAddress: macOf(v, device),
            startedAt: new Date(start),
            endedAt: live ? null : new Date(end),
            status: live ? "connected" : "disconnected",
            downloadBytes: BigInt(Math.round(minutes * (2 + random() * 8) * 1_000_000)),
            uploadBytes: BigInt(Math.round(minutes * (0.3 + random()) * 1_000_000)),
          });
          start = end + Math.round(30 + random() * 240) * 60_000;
          if (start > now.getTime()) break;
        }
      }
    });
  }
  await db.payment.createMany({ data: payments });
  await db.wifiSession.createMany({ data: sessions });
  await voucherEachSale(db, now);
}

/**
 * Invented sessions still on when the history was written end with their package's time, once it has
 * passed, as a router reporting them would end them. Safe to run again.
 */
async function endPastSessions(db: PrismaClient, now: Date): Promise<void> {
  await db.$executeRaw`
    UPDATE wifi_sessions s
    SET status = 'disconnected', ended_at = s.started_at + make_interval(mins => k.duration_minutes)
    FROM packages k
    WHERE k.id = s.package_id AND s.status = 'connected' AND s.voucher_id IS NULL
      AND s.mac_address LIKE '02:5E:%'
      AND s.started_at + make_interval(mins => k.duration_minutes) < ${now}`;
}

/**
 * A voucher for each invented sale, as a real sale has one: its code from the sale's number (`9` and
 * eleven digits, never a code the app makes), used once its time ran out. Safe to run again.
 */
async function voucherEachSale(db: PrismaClient, now: Date): Promise<void> {
  const code = Prisma.sql`'9' || lpad(substring(p.provider_reference from 6), 11, '0')`;
  await db.$executeRaw`
    INSERT INTO vouchers (package_id, venue_id, code, status, duration_minutes, price_tsh,
                          activated_at, expires_at, created_at, updated_at)
    SELECT p.package_id, p.venue_id, ${code},
           (CASE WHEN p.paid_at + make_interval(mins => k.duration_minutes) < ${now}
                 THEN 'used' ELSE 'active' END)::voucher_status,
           k.duration_minutes, p.amount_tsh, p.paid_at,
           p.paid_at + make_interval(mins => k.duration_minutes), p.paid_at, p.paid_at
    FROM payments p JOIN packages k ON k.id = p.package_id
    WHERE p.provider_reference LIKE 'SEED-%' AND p.voucher_id IS NULL
    ON CONFLICT (code) DO NOTHING`;
  await db.$executeRaw`
    UPDATE payments p SET voucher_id = v.id FROM vouchers v
    WHERE p.provider_reference LIKE 'SEED-%' AND p.voucher_id IS NULL AND v.code = ${code}`;
}

/**
 * The history in the books, as a business's would be: each mobile money sale landed in the account its
 * venue's way to be paid lands in, each cash sale was taken by the venue's seller (`sellers`, by venue),
 * and each day's cash was banked into the bank account that evening, counted in full. So only today's
 * cash is still in people's hands. Safe to run again.
 */
export async function bookEachSale(
  db: PrismaClient,
  businessId: string,
  sellers: Record<string, string>,
  now = new Date(),
): Promise<void> {
  await db.$executeRaw`
    UPDATE payments p SET account_id = w.account_id
    FROM venues v
    JOIN businesses b ON b.id = v.business_id
    JOIN payment_ways w ON w.id = COALESCE(v.payment_way_id, b.default_payment_way_id)
    WHERE p.venue_id = v.id AND v.business_id = ${businessId}::uuid
      AND p.provider_reference LIKE 'SEED-%' AND p.provider = 'mobile_money' AND p.account_id IS NULL`;
  for (const [venueId, sellerId] of Object.entries(sellers)) {
    await db.$executeRaw`
      UPDATE payments SET recorded_by_id = ${sellerId}::uuid
      WHERE venue_id = ${venueId}::uuid AND provider_reference LIKE 'SEED-%'
        AND provider = 'cash' AND recorded_by_id IS NULL`;
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(now);
  const banked = await db.cashHandover.count({
    where: { businessId, on: { lt: new Date(`${today}T00:00:00Z`) } },
  });
  if (banked > 0) return;
  const bank = await db.moneyAccount.findFirst({ where: { businessId, kind: "bank_account" } });
  if (!bank) throw new Error("The seed's business has no bank account to bank its cash in.");
  // One handover a seller a day, at 20:30 in Dar es Salaam (17:30 UTC), for the day's cash.
  await db.$executeRaw`
    INSERT INTO cash_handovers (business_id, from_id, account_id, amount_tsh, got_tsh, counted_at, "on", created_at)
    SELECT ${businessId}::uuid, p.recorded_by_id, ${bank.id}::uuid, SUM(p.amount_tsh)::int, SUM(p.amount_tsh)::int,
           d + interval '17 hours 30 minutes', d, d + interval '17 hours 30 minutes'
    FROM payments p
    JOIN venues v ON v.id = p.venue_id
    CROSS JOIN LATERAL (SELECT (p.paid_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date AS d) day
    WHERE v.business_id = ${businessId}::uuid AND p.provider_reference LIKE 'SEED-%'
      AND p.provider = 'cash' AND p.status = 'paid' AND p.recorded_by_id IS NOT NULL
      AND day.d < ${today}::date
    GROUP BY p.recorded_by_id, d`;
}

/**
 * Invented reliability for a business's routers, for Reports › Reliability: each router's setup (the
 * hostel's failed once first), a few outages over the history, the hostel's the worst, and a sign-in
 * for every session the history holds (at its venue's one router), with about one in twenty-five codes refused first. Written once.
 */
export async function seedReliability(
  db: PrismaClient,
  routers: { id: string; name: string; since: Date }[],
  now = new Date(),
): Promise<void> {
  const ids = routers.map((r) => r.id);
  if ((await db.routerSetupRun.count({ where: { routerId: { in: ids } } })) > 0) return;
  const hours = (n: number) => n * 3_600_000;
  const ago = (days: number, hour: number) =>
    new Date(now.getTime() - days * 86_400_000 + hours(hour - now.getUTCHours()));
  // Days ago, the hour (UTC) it began, and how many minutes it lasted, for each router by its order.
  const outages: [number, number, number][][] = [
    [[61, 14, 12]],
    [
      [80, 9, 9],
      [44, 17, 24],
      [12, 19, 14],
    ],
    [
      [70, 15, 100],
      [52, 8, 31],
      [33, 18, 45],
      [20, 7, 18],
      [9, 16, 26],
      [3, 12, 40],
    ],
  ];
  for (const [i, r] of routers.entries()) {
    const failedFirst = i === routers.length - 1;
    await db.routerSetupRun.createMany({
      data: [
        ...(failedFirst ? [{ routerId: r.id, ok: false, finishedAt: r.since }] : []),
        {
          routerId: r.id,
          ok: true,
          finishedAt: new Date(r.since.getTime() + hours(failedFirst ? 2 : 0)),
        },
      ],
    });
    await db.routerOutage.createMany({
      data: (outages[i] ?? []).map(([days, hour, minutes], n) => {
        const startedAt = ago(days, hour);
        return {
          routerId: r.id,
          kind: n % 3 === 2 ? ("no_internet" as const) : ("offline" as const),
          startedAt,
          endedAt: new Date(startedAt.getTime() + minutes * 60_000),
        };
      }),
    });
  }
  // Counted per hour, as the portal counts them.
  await db.$executeRaw`
    WITH typed AS (
      SELECT r.id AS router_id, w.started_at AS at, 'worked'::sign_in_outcome AS outcome
      FROM wifi_sessions w JOIN routers r ON r.venue_id = w.venue_id
      WHERE r.id IN (${Prisma.join(ids)})
      UNION ALL
      SELECT router_id, started_at - interval '1 minute',
             (CASE WHEN n % 14 < 8 THEN 'wrong_code' WHEN n % 14 < 11 THEN 'wrong_pin'
                   WHEN n % 14 < 13 THEN 'expired' ELSE 'router_no_answer' END)::sign_in_outcome
      FROM (SELECT r.id AS router_id, w.started_at, row_number() OVER (ORDER BY w.started_at) AS n
            FROM wifi_sessions w JOIN routers r ON r.venue_id = w.venue_id
            WHERE r.id IN (${Prisma.join(ids)})) s
      WHERE n % 25 = 0)
    INSERT INTO portal_sign_ins (router_id, hour, outcome, count)
    SELECT router_id, date_trunc('hour', at), outcome, count(*)::int FROM typed GROUP BY 1, 2, 3`;
}
