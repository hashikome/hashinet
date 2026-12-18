# Mobile-money payments

Status: `blocked`: built on test doubles, and waiting on provider accounts. Slice 6 of
[build-in-slices](../exec-plans/active/build-in-slices.md), which orders the work; this item is removed
when slice 6 is accepted live.

## Problem

Guests can only get online with a voucher someone sold them in person. Selling packages
directly on the captive portal, paid by mobile money, removes the need for a seller at the
venue.

## What exists

Self-service purchase is built in `apps/api/src/sales/payments`, with SMS in `apps/api/src/sales/sms`:
a payment request from the portal, signed webhooks, reconciliation of pending payments, the voucher
made once paid, and the code texted. Each provider is one file under the area's `providers/`
(Snippe and BRIQ, and the development stand-ins), behind `MobileMoneyGateway` and `SmsSender`
([ADR-0010](../engineering-decisions/0010-payments-and-sms.md)). It is held until the providers'
credentials exist.

## Not built yet

Held whole until the providers' requirements are known (build-in-slices, slice 6): the owner's
request for online payments and the platform's review, payouts and SMS credits. Payouts are decided
(ADR-0013, 8): a weekly job checks the Snippe balance and the payout fee (`/v1/payouts/fee`), sends
each business with TSh 20,000 or more waiting a payout (`POST /v1/payouts/send`) to its checked bank
account or mobile money number, marks it on its way, and its signed, idempotent webhooks
(`payout.completed`, `payout.failed`, `payout.reversed`) mark it paid, failed or reversed; a failed or
reversed payout raises a platform issue whose Retry sends it again, and a daily job fetches any payout
still on its way (`GET /v1/payouts/{ref}`). To confirm with Snippe before building: that HashiNet may
pay out from its account to its businesses' accounts, and what Snippe checks about who receives;
whether the payout fee is the flat TSh 1,500 or what the fee lookup returns; the minimum (TSh 5,000 in
its client libraries); whether payouts go to mobile money or only to bank accounts. The endpoint names
come from Snippe's client libraries; check them against its API reference.

## Gate

A Snippe merchant account (key and webhook secret), a BRIQ developer app (key and webhook secret) and
a TCRA-approved sender ID exist. Each webhook is verified against the published contract (ADR-0010's
open questions), and the portal flow reviewed under ADR-0003 (the API decides payment state; the web
presents it).

## Acceptance

On the router sim with Snippe's test environment: a payment logs the paying device in and sends the
code; a replayed or unsigned webhook changes nothing; a paid but unprovisioned payment is retried and
recovers; with SMS failing, the paying device still gets online, its screen still shows the code, and
another session cannot see it; a payout goes out weekly and is marked paid by its webhook, and a failed
one raises an issue that Retry recovers. Then live, on a physical router with a real phone: a real
mobile-money purchase gets the guest online with nobody acting for them, and a real text arrives.
