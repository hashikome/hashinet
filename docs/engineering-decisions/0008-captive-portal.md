# ADR-0008: How a guest reaches the portal, signs in and comes back

Status: accepted, 30 October 2026, as proved in the router sim. Amends ADR-0006 (decision 3).
Decision 3 narrowed 25 November 2026: a voucher's QR code joins the WiFi and carries no code.
Decisions 4, 6, 8, 9 and 10 changed 28 November 2026 by ADR-0015: routers ask HashiNet through RADIUS,
and no voucher sits on a router.

## Context

The earlier portal rendered HTML from the API on a shared LAN. It found the venue from the
host in `link-login`, returned a voucher code to anyone naming an active device's MAC address so
a device could reconnect, and took everything in the query string. In the cloud design none of
that holds: routers on the default network share one gateway address, the portal is HTTPS while
the router is HTTP, and query strings reach proxy logs.

## Decision

1. **One origin before login.** The walled garden admits one host, the portal origin. A guest's
   browser reaches the API on it, at `/api/guest/*`: the web proxies those paths (`rewrites` in
   `next.config.mjs`). The proxy must be in `TRUSTED_PROXIES`, or every guest shares one address
   in the attempt limits. A guest's page loads no third-party asset.
2. **The router names itself.** `login.html` is rendered per router and carries its id, served
   at `/portal/hotspot-files/:routerId/:name`. A gateway address cannot identify a router.
3. **Fragments, not query strings.** The router sends a guest to `/join#router=…`; a fragment
   reaches no server or log. **A voucher's QR code joins the WiFi** (`WIFI:T:nopass;S:<name>;;`, as
   phone cameras read one): finding the right network is what it saves, and the phone then opens the
   portal by itself. It carries no code, so it gives nothing away and opens no page outside the
   WiFi. The guest types the code printed beside it: 12 digits with no prefix, in three groups of
   four, about as hard to guess as the letters it replaces; the portal opens the number keypad and
   groups the digits. The portal has no scanner. Opened anywhere but through the router, it says to
   join the WiFi.
4. **Only the API signs a device in.** The hotspot has `login-by=mac,mac-cookie` through RADIUS and
   no http method, so the router accepts no code over the network: a direct POST is refused even with
   the right one. The portal sends the code to the API over its own origin, and the API runs
   `/ip hotspot active login` on the management link; the router asks HashiNet, which accepts the
   code only with the admission that sign-in just left (ADR-0015). The code never crosses the WiFi to the
   router, nothing can guess at the router, and the portal posts nothing from https to http. The
   router's login page does nothing but redirect, and `alogin.html` is gone because no browser
   logs in. Provisioning probes the command and refuses a board without it; verification fails if
   any http method is enabled.
5. **The router confirms the device, before and after.** The browser names its MAC and IP, so the
   API checks them against the router's host table once the code is known to be good, and before
   the voucher's clock starts: a cookie is never planted for a device that is not there. After
   the login it reads the active session back, and only then does the voucher go `active`.
6. **A device comes back by its MAC address,** which the router sends to HashiNet through RADIUS,
   so nothing returns a code for a MAC: HashiNet lets it back to a free place or its own, and
   otherwise it lands on the portal (ADR-0015, 5). Where a device must take new terms (a new speed),
   the live monitor ends its session and it comes back on them.
7. **The router's pages hold no code.** They are served in clear over the WiFi, so `status.html`
   does not use `$(username)`, and asks the API for time and data by router and device. A forged
   MAC reads a remaining time and never a code.
8. **Sessions open from what the router reports,** its RADIUS accounting, not at redemption: a
   returning device never passes the portal. A voucher's limit is its devices online at once
   (ADR-0015, 2), counted under a lock on the voucher.
9. **A block is at the router** (`ip-binding type=blocked`), on every router, re-applied by
   `syncBlocks`, and on the vouchers the device used (ADR-0015, 9). After a
   device that sent traffic while blocked is unblocked, the router takes about 50 seconds to
   accept it again.

10. **A voucher works on every router at its venue** (how it is limited: ADR-0015). Vouchers belong
    to the venue and only the API signs a device in, so HashiNet holds a voucher's time left and its
    devices wherever the guest is, and answers every router's request from that. Each router is its
    own hotspot, so a device signs in again when it moves.

## Why not CHAP

Protecting the router's login with CHAP was the planned fix for the code crossing the WiFi in
clear. It would leave the router taking guesses, and anyone who captures one exchange could brute
force a roughly 40-bit code offline against MD5. Removing the router's web login closes both.

## Evidence

Router sim (RouterOS 7.25 CHR, a guest VM, the real API on the sim database), on a router set up
by the normal path: `guest-test` passes all 17 steps, including a direct POST with the right code
refused, a device the router cannot see refused with the voucher's clock unstarted, redemption
through the walled garden, a session opened by the monitor, a device kept on after a kick, a
device back by its cookie after 135 seconds away, a cookie lasting as long as its package, a block, and sign-in within 90 seconds of
unblocking. The page was walked on a production build in headless Chrome with the router's redirect
simulated: a wrong code; a proxy answering with a page; online; and on to the destination. A
phone's camera offered to join the WiFi from a voucher's QR code (iPhone, 25 November 2026).

## What remains open

- A voucher across a venue's routers (decision 10) is decided, not built or tested on real routers:
  whether a moving device can sign in without its code, and how a session's end is counted when it
  moves.

- **A MAC address is only a claim.** Anyone on the network can copy one, and with it a device's
  cookie: inherent to hotspot networks. Nothing here treats a MAC as proof of anything else.
- **RouterOS 6 is unproven.** The probe decides per board; only 7.25 has been run.
- **A real phone and an https portal are unproved:** the sim serves http and its guest has no
  browser. Check on the first physical router, with the captive sheets of iOS and Android, joining from a voucher's QR code.
