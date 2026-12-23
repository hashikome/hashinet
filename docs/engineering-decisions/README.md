# Engineering decisions

Settled decisions and their rationale (architecture decision records). They are binding:
do not reverse one without a new record that states the new evidence, the trade-off and
the reason.

A record holds the decision, why it was made and what must hold. How a feature works
belongs in a [design document](../design-docs/README.md); the work belongs in an
[ExecPlan](../exec-plans/README.md).

Statuses: `accepted` or `rejected`. Only the current decision is kept: when a decision
changes, the latest record states what holds now and lists the replaced choice under its
options considered, and the old record is removed (git keeps its history). A record may be
widened in place when the decision grows without changing direction; its status line says
when. Number records sequentially as `NNNN-short-slug.md`; numbers are never reused, so
links stay valid.

| Record | Decision | Status |
| --- | --- | --- |
| [0001](0001-start-from-a-working-system.md) | Start from a working hotspot system | accepted |
| [0002](0002-toolchain.md) | Bun workspaces, NestJS, Prisma and PostgreSQL | accepted |
| [0003](0003-api-owns-logic-web-presents.md) | The API owns business logic and workflows; the web presents | accepted |
| [0004](0004-types-without-any-or-undefined.md) | Types without `any` or `undefined` | accepted |
| [0006](0006-router-management-tunnel.md) | Routers are managed through a tunnel they open to the platform | accepted |
| [0010](0010-payments-and-sms.md) | Payments, vouchers and SMS | accepted |
| [0009](0009-venue-branding.md) | A business's profile and each venue's brand, with images in R2 | accepted |
| [0008](0008-captive-portal.md) | How a guest reaches the portal, signs in and comes back |
| [0011](0011-platform-and-business-scopes.md) | Platform and business scopes, with owners, managers and operators | accepted |
| [0012](0012-audit-log.md) | The audit log, scoped like everything else | accepted |
| [0013](0013-onboarding-packages-and-pricing.md) | Onboarding packages and pricing | accepted |
| [0014](0014-service-access-and-venue-lifecycle.md) | Service access, archiving, and the venue lifecycle | accepted |
| [0015](0015-voucher-online-limit-through-radius.md) | A voucher is limited by the devices online at once, through RADIUS | accepted |
| [0016](0016-the-product-is-hashinet.md) | The product is HashiNet | accepted |
| [0017](0017-a-voucher-exists-only-by-its-sale.md) | A voucher exists only by its sale | accepted |
| [0019](0019-sign-in-through-auths-sign-in-service.md) | Sign-in through auth's sign-in service, at hashinet.app, starting fresh (replaces 0018) | accepted |
| [0020](0020-hashinet-runs-its-peoples-lifecycle.md) | HashiNet runs its own people's lifecycle: Leave and Deactivate, deleted after 30 days; records keep names | accepted |
| [0021](0021-the-books-are-records.md) | A business's books are records; every figure is worked out from them | accepted |
