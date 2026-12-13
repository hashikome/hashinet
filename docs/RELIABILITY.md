# Reliability

## Data integrity

PostgreSQL is authoritative. Schema changes are reviewed migrations applied by
`bun run db:migrate`; an applied migration is never edited.

## Jobs and retries

Background work is idempotent and safe to retry; a retry never repeats an effect that
already happened.

HashiNet's own email stays within its daily share (`ProductMail`, 10 a Dar es Salaam day, counted in
`email_days`), so it can never use up the sign-in codes that share the email account. A notice past the
share is kept in `held_emails` and an hourly job sends it, oldest first, once a new day has room; what
someone is waiting on (an invitation) takes its email before anything is written, or is refused. A held
notice is removed before it is sent, so a send that fails is reported, never sent twice.

## Releases and recovery

> How a release is verified, rolled back and recovered, and where backups live.
