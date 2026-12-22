# Execution plans

Substantial work is recorded in versioned ExecPlans (format: [PLANS.md](../../PLANS.md)). A
plan is a temporary implementation document, not an archive.

- `active/`: work planned for implementation with its details, or in progress, updated at
  every meaningful stopping point.
- [TEMPLATE.md](TEMPLATE.md): the starting point for a new plan.
- Work not yet shaped enough to implement lives in [../backlog/](../backlog/README.md); a
  plan starts here once its item is ready.

## When a plan completes

1. Fold what lasts into the documents it changes: the design document it extends
   ([../design-docs/](../design-docs/README.md)), an ADR for a decision that shapes a large
   part of the product ([../engineering-decisions/](../engineering-decisions/README.md),
   replacing the record it supersedes), ARCHITECTURE.md, PRODUCT.md, DESIGN.md, tests or
   tooling.
2. Summarise the outcome in [CHANGELOG.md](../../CHANGELOG.md).
3. Remove the plan and its backlog item, and anything of it in `ref/`. Git keeps the
   history.

A plan must make sense with `ref/` empty while it runs.

| Plan | Status |
| --- | --- |
| [active/build-in-slices.md](active/build-in-slices.md) | The build order: seven slices from the approved prototype; slices 1 to 5 and 7 released, 6 held for its providers; live acceptance open |
| [active/business-books.md](active/business-books.md) | The business's books from the approved prototype: five slices (B1 to B5), waiting for Paul's four decisions |
| [active/business-scopes.md](active/business-scopes.md) | Schema, access, sign-in and invitations: M1 to M5 built within slices 1 to 3 and 5; M6, live acceptance, open |
| [active/redesign-admin.md](active/redesign-admin.md) | Prototype approved; H1 to H3, H5 and H6 built within the slices; H4 (phones) and H7 (design audit) open |
