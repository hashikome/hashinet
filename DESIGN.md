---
name: HashiNet
description: Hearth, a quiet, flat working tool on a mist ground with midnight ink and ember in the mark, the charts and the main button; the guest portal is one small page in the venue's own colours.
# The colour roles every Hashikome DESIGN.md defines (the Material roles Google's DESIGN.md spec uses),
# mapped from hearth.css; the app's own role names follow, as hearth.css reads them.
colors:
  primary: "#f59e2a"
  on-primary: "#0d1b2a"
  secondary: "#e3e8ee"
  on-secondary: "#0d1b2a"
  error: "#c4242a"
  on-error: "#ffffff"
  light:
    surface: "#e8ecf0"
    on-surface: "#0d1b2a"
    on-surface-variant: "#4a5868"
    surface-container: "#ffffff"
    outline: "#bac3ce"
    outline-variant: "#e3e8ee"
  dark:
    surface: "#0a1521"
    on-surface: "#eef1f4"
    on-surface-variant: "#a3b3c4"
    surface-container: "#162a3f"
    outline: "#33506e"
    outline-variant: "#1f3650"
  background: "#e8ecf0"
  card: "#ffffff"
  popover: "#ffffff"
  foreground: "#0d1b2a"
  muted-foreground: "#4a5868"
  muted: "#e3e8ee"
  primary-foreground: "#0d1b2a"
  ember: "#a9530a"
  accent: "#d0d8e2"
  destructive: "#c4242a"
  border: "#bac3ce"
  input: "#7b8696"
  ring: "#a9530a"
  status-done: "#1d7a45"
  status-waiting: "#8a6a00"
typography:
  title:
    fontFamily: "Figtree, sans-serif"
    fontSize: 24px
  section:
    fontFamily: "Figtree, sans-serif"
    fontSize: 15px
  figure:
    fontFamily: "Figtree, sans-serif"
    fontSize: 25px
  body:
    fontFamily: "Figtree, sans-serif"
    fontSize: 13.5px
  label:
    fontFamily: "Figtree, sans-serif"
    fontSize: 12px
  portal-body:
    fontFamily: "Figtree, sans-serif"
    fontSize: 16px
  code:
    fontFamily: "JetBrains Mono, monospace"
rounded:
  chip: 4px
  control: 6px
  panel: 8px
  pill: 9999px
spacing:
  base: 4px
  gap: 24px
  panel-padding: 24px
  control-height: 32px
  row-height: 45px
  touch: 44px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
    height: "{spacing.control-height}"
  panel:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.panel}"
    padding: "{spacing.panel-padding}"
---

# Design System: HashiNet

> The visual system in Google's DESIGN.md format: the tokens above are normative. The shared colour roles
> give both themes; the app's own roles beside them are the light theme's (the dark theme's are in
> Colors); the prose gives their context. Tokens live in
> `apps/web/app/hearth.css` (ported from the approved prototype); components use the roles, never raw
> colours.

## Overview

**Creative North Star: "Hearth"**

HashiNet has two surfaces. The **admin** is a working tool for owners and venue staff, used in short
checks and longer sessions on a laptop or a phone: quiet, flat and exact, with the product's own
data doing the talking. The **guest portal** is a single small page on a cheap phone on a slow link,
before the guest has internet: one job, one large field and one button.

The direction is **Hearth**, from Hashikome's bonfire. Hashikome is the Sukuma bonfire: presence,
gathering, conversation. HashiNet is the WiFi by that fire, and connecting is joining the circle. Mist
ground, white panels and midnight ink; ember in the mark, the charts and the main button.

**Key Characteristics:**

- Flat: a panel is a 1px edge on the ground, and only what floats casts a shadow.
- Ember in the mark, the charts and the main button; links, figures and counts are plain ink.
- Figtree everywhere, with tabular figures; never a system font by design.
- A midnight dark theme, the brand's night, not a neutral dark.
- Operators' and managers' screens designed at phone width first.

## Colors

Role names are the tokens `hearth.css` defines (`--muted-foreground` is `--muted-fg` there). Brand colours: midnight `#0D1B2A`, ember
`#F59E2A`, sand `#F2E7D7`, mist `#E9ECF0`.

| Role | Light | Dark | Use |
| --- | --- | --- | --- |
| `background`, `sidebar` | `#e8ecf0` | `#0a1521` | Page ground; the sidebar sits on it |
| `card` | `#ffffff` | `#162a3f` | Panels, a clear step off the ground (1.18:1 light, 1.26:1 dark) |
| `popover` | `#ffffff` | `#1d3349` | What floats |
| `foreground` | `#0d1b2a` | `#eef1f4` | Primary text |
| `muted-foreground` | `#4a5868` | `#a3b3c4` | Secondary text; reaches 4.5:1 on every surface |
| `muted`, `secondary` | `#e3e8ee` | `#1f3650` | Tone steps, neutral fills |
| `primary` | `#f59e2a` | `#f59e2a` | The main (filled) button everywhere, with `on-primary` midnight text (8.1:1) in both themes |
| `ember` | `#a9530a` | `#f6ae52` | Ember as a small mark in charts and the logo. Ember itself is 2.1:1 on white, so never text |
| `accent` | `#d0d8e2` | `#284565` | The selected fill and hover, visible against the ground (1.2:1 light, 1.86:1 dark) |
| `destructive` | `#c4242a` | `#f2707a` | Failed or destructive: problems are red, never ember |
| `border` | `#bac3ce` | `#33506e` | Panel edges, readable at a glance (1.4:1 light, 2.2:1 dark on the ground) |
| `input` | `#7b8696` | `#7f91a6` | Control edges, 3:1 on a panel |
| `ring` | `#a9530a` | `#f59e2a` | Focus |
| `chart-1` to `chart-5` | ember, slate, pale ember, midnight, pale slate | the same, lifted | One hue per chart; ember on the main series, deepened to `#c97412` in light for 3:1 |

Status has four meanings, defined once in `lib/status-pill.ts` (owner's decision, 4 November 2026):
green for done and working (online, serving, active, accepted, paid; `#1d7a45` light, `#5fd08f`
dark), amber-yellow for waiting on something (setting up, not connected yet, invited, waiting;
`#8a6a00` text on a `#f4c430` tint, `#f2cf5b` dark), red for what needs a human or has ended
(offline, failed, blocked, denied), and neutral for everything else. Ember is the brand and the
action colour, never a status, so a status never reads as a button or a live figure. Each status
text meets 4.5:1 on its panel in both themes.

The dark theme is midnight, not a neutral dark: a deliberate exception to the usual rule, because
midnight is the brand's night.

The theme setting is Light, Dark or System, and System is the default: it follows the device, and
changes with it. A signed-in person's choice wins from then on. The sign-in screens are always dark,
and everything they open (Contact support, Send feedback) is dark with them.

Each venue can set its own colours, logo and background (ADR-0009), with HashiNet's defaults of ember
on a midnight field. Text colours are computed from them, so any choice stays readable, and a
background photo sits under a 55% black scrim.

Themes are a page colour and a button colour. There are three: Midnight and ember (the default), White
(a white page with a midnight button), and Your colours, which starts at wine `#7A1F2B` and gold
`#F2C14E` for a business to change to its own. Everything else is worked out from the two: text is midnight or off-white, whichever reads
on the page (black or white on a mid-tone page where neither reaches 4.5:1), secondary text is the
softest grey that still reads at 4.5:1, field edges and the chosen package reach 3:1, and the button's
text is midnight or white. A button colour too close to the page colour is flagged. The portal's words
say what to do in plain terms; the bonfire stays in the welcome and the brand, not in instructions.

## Typography

- **Figtree everywhere:** the admin, the guest portal and the router's pages. A variable font
  (OFL-1.1) committed at `apps/web/public/fonts/` and loaded through `next/font/local`, about 20 KB,
  so every phone sees the same page and no request goes to a third party. Weights 400 to 700.
  Chosen by measurement: it has true tabular figures, which DM Sans does not.
- **Never a system font by design.** One exists only as the metric-adjusted fallback if the file
  fails to load.
- **Sizes:** page title 24px, section 15px, figure 25px, body 13.5px, secondary
  13px, small 12px, pills 11.5px; nothing under 11px.
  On a phone the portal's body is 16px, so browsers do not zoom on focus.
- Sentence case, no tracked capitals. Tabular figures on every number in a table or figure, right
  aligned. Monospace only for voucher codes, IDs and keys, in JetBrains Mono, self-hosted beside
  Figtree, so a code looks the same on every device and on paper.

## Layout

Spacing is a 4px base: one 24px gap between panels, 24px panel padding, 32px control height, 45px table rows, a
16rem menu. The menu and the page sit together in one centred frame, 104rem at most, which leaves up
to 1280px for the page. A page takes the width its content needs (`lib/page-width.ts`): one column of
things (a form, a short table, a list of rows, an issue's steps, Account and security) sits centred in
the page at 64rem; things side by side (a record's card beside its chart and tables) and many-column
tables take the page's full width. A table's columns share its width, and a row's actions stay on one
line at its right. The menu is never pinned to the window's edge, and the page is never centred apart
from it. Motion is feedback only (press, hover, focus, a menu opening), about 150ms, and
respects `prefers-reduced-motion`.

## Elevation & Depth

Flat. A panel is a 1px `border` on the ground, and nothing at rest has a shadow. Only what truly
floats (a menu, a popover, a dialog) casts one. In dark mode elevation is lightness.

## Shapes

Radius is one tight scale: chips 4px, controls 6px, panels and dialogs 8px, pills full.

## Components

- **Buttons:** one filled primary per screen, ember with midnight text (8.1:1) in both themes, on the
  sign-in screens as everywhere else; secondary is outlined; tertiary is text.
- **Signed-out pages** (sign-in, resets, invitations): the form sits on the midnight field with no card, 420px
  wide, its title at one height on every step; the ember's ring is cropped in the corner beside it, or under
  it on a narrow screen, never behind text. An invitation is one sentence.
- **Charts:** the house chart, as Soko's. The value axis is on the right, with
  horizontal gridlines only. A readout above names the series with its latest value at rest, and the
  value under the pointer (or a tap) as it moves, with a dashed crosshair and a dot on the line. Peak
  hours reads the same way: the hour pointed at and its devices, the busiest hour at rest
  (`components/ui/chart.tsx`, `Heatmap`).
- **Sidebar:** on the page ground, with the product's mark and name at the top. The active item is
  the pale tint with dark ink. Below 768px it folds into a 48px bar and a sheet.
- **Figures:** type, not tiles: a label over a value, with no tinted icon.
- **Tables:** rules and alignment; no zebra, no header band, no uppercase headers.
- **People lists are rows, never a table** (`components/people/person-row.tsx`, Team): an initial, the
  name, one quiet line under it (the role and its venues, then the email). The whole row opens, at every
  width, one at a time: the account on the left (Name, Email, Role "since {date}", Status, Audit log) and
  their place here on the right (Venues, "Invited by {name}, on {date}", Last active), each under a plain
  heading, then the actions flat under both, with no heading and no rule; buttons 44px tall on a phone.
  Change role is a dialog of role cards, each saying what the role does, the current one checked.
  Its state is marked once, on the row; open, a Status field says it in words, never a pill.
- **A list is filtered from one row above it, nothing between:** Search (its placeholder a hint, "Name
  or email"), then a select per filter, each with a visible label; on a phone the search takes its own
  row and the selects pair two to a row. The count is only under the page heading ("5 people · 1
  invitation", "1 of 5 people" while filtered); Clear filters shows once a filter is set, at the end of
  the row and only there, and an empty result says "Nothing matches these filters." The filters are in
  the page's address. Team's Status starts on Active (then Leaving, Deactivated, Invitations, Everyone);
  invitations sit below the list, under Invitations, as rows that open: "Expires {date}", or in red
  "Expired {date}" or "Revoked {date}".
- **Tabs too wide for the screen scroll sideways on one line** (`Tabs`, `LinkTabs`), with a fade on the
  edge where there is more and the current tab brought into view: never arrows, wrapping or a menu.
- **A picture beside a name and a second line** (avatar, business logo, workspace) is exactly as tall
  as the two lines: 32px, for 17px and 15px lines.
- **No example values inside fields.** A sample in a field (`Baraka Mollel`) reads as an answer
  already given, and people delete it or skip the field. An example or format is a hint under the
  field ("Like 0754 300 118", "The 12 digits on your voucher"), linked with `aria-describedby`.
  Only a search box carries a placeholder, as an instruction ("Search a code"), in the muted colour.
- **Empty states:** keep the frame and say one sentence. A real zero prints as a zero, and a missing
  value as a grey dash.

- **Mark:** the open ring with the ember in its gap, with no wordmark (owner's decision, 4 November
  2026). In the platform workspace a solid `PLATFORM` tag sits beside it, the text colour as its
  ground so it inverts in dark mode, telling the platform apart from a business that uses the ring. `HashiNetMark` draws it in the admin, the ring in
  the text colour, with `aria-label="hashinet"`; `public/logo.svg` and the icons are the same mark on a
  midnight tile, for print and for any surface. A business workspace shows the business's logo and
  name instead.
- **Name:** HashiNet, capitalised, in sentences and labels. Lower case only where it is the mark or a name in a system: the wordmark, "Runs on hashinet", the portal's signature, the automatic actor in logs, domains, addresses and file names. Never "Hashinet" or "HashiFi".

### Actions and issues

- A short form opens a dialog over the page it started from: recording a payment, selling a voucher, adding a
  site, buying credits, adding a package, adding or editing a venue, the team recording a router. Every dialog has one layout: title, a line of
  context, stacked fields, then Cancel and the action at the bottom right, the action rightmost. No form sits on a page waiting.
- A page is for what has steps to follow, a preview or a result to check: getting a venue online, setting up
  a router, printing vouchers. Settings pages are forms by nature. So a long flow starts
  with a short popup that collects the basics, and its steps then have a page.
- A page for one thing has its name as the page heading, with its place under it and its actions at the
  right; its details sit in a card on the right, so its panels start beside the menu and the space under a
  short card is the page's edge. A side card goes only where the first panel starts at its top: a page
  whose list has a filter row above it (a business's bill) says its money in figures under the heading
  instead, the same figures as the list it is opened from (Billing's Billed, Paid, Due now, Overdue now).
- A heading's actions act on its subject. An action that adds to a list sits at the head of that
  list's own page, as Invite a business does, and never inside a detail page's panel. Add a venue and Add a
  router are the same words in the same place for an owner and for the platform; on the platform each
  starts a request taken down from an owner's call.
- A page for one thing keeps to it: its heading and card, then its own panels, in every scope. There is one venue
  page, not one per role: each role sees the same page with what it has. What belongs
  elsewhere is a link. A venue links to its routers and its captive portal. A card names its nearest parent and
  no further: a router shows its venue, and the venue shows its business.
- Anything that calls for someone's action is an issue: it is in Issues, and its notice sits at the top of the
  page, under the title. Daily operations are not issues; confirming a payment or recording a sale stay as
  actions on their own page.
- A row that opens a page is its one way there and holds no buttons or links: no "Open" that repeats it,
  and no other action either (Record payment, Remind), which lives on the page the row opens. A screen
  reader hears one link, the keyboard stops once, and a tap never lands on the wrong target. Only a
  row with no page of its own keeps its actions (an invitation's Resend and Revoke).
- What a step needs is on its page, decided by the API: a person sees a step's form only when the API
  says they may take it (`may`, `canNote`, `canRelease`), and otherwise who is responsible and what to
  ask them. A step's rail and its current step sit side by side (`components/platform/onboarding.tsx`).

### Lists and forms

- **Filters** run Search, then business, venue and region, then kind or role, then status, then dates.
- **Columns** read as a sentence about the row: its subject, then the subject's own details, numbers
  included, then what it belongs to, business, venue, then router, and any action last. "Router x running
  RouterOS 7.25 is online with 6 devices, at business y's venue." The word is always Status.
- Live sessions lists who is online now. Devices lists every device a venue has seen, online first, with
  its MAC address, last seen, and Block; an offline device can also be removed.
- A parent or a place is a column, never a line under the row's name; a model, an owner or an email can
  stay there. Region and Area, in that order, are both columns wherever businesses or venues are listed. Cards, lines and subtitles follow the same order, with the business and venue last.
- Operators and managers work on a phone, often one-handed at a counter, so their screens are designed
  at phone width first; owners and platform staff get a phone that works and a laptop that shines. Anything
  tapped is at least 44px tall, with 16px text in fields and 15px on buttons, and a form asks only what this sale needs. On a phone a detail page shows its heading, then its issues, then its card. On a phone Search takes a row of its own and the selects pair two to a row, labels kept; each filter keeps its own width on a computer, the search the widest, none stretched to fill the row. Related filters share a row: From and To always sit together, and a filter left alone takes the full row. On a phone, anyone in a
  business working at one serving venue has bottom tabs: Overview (Today for an operator), Sessions,
  Sell, Vouchers, Devices. An operator always has them; an owner or manager once their view is one
  venue, picked in the scope filter or because it is their only one. With all venues in view, or a
  venue still setting up, there are none. The top menu stays for the rest, and the page's own Sell
  button hides while the tabs show.
- A form's own button never greys to block it (Paul, 17 December 2026; workspace design-taste.md). It
  stays live, and pressing it puts a message under every field that's missing or wrong at once, in red,
  with the field's border red and the first such field focused (`useSubmit`'s `check`, through `Field`).
  Typing in a field clears only its message; the API's own field message shows the same way. A button
  greys only while its request is in flight (`busy`). A feature that's off because of a state, such as
  Sell with no router serving guests or mobile money with no way to pay, looks muted (`paused`,
  `aria-disabled`), and pressing it says why. A required field carries no mark. An optional field says so in its label, as "Guest's mobile
  number (optional)"; its hint, if any, says only what goes there.
- Buttons that finish a form on a page sit on its left edge, main action first. In a dialog they sit at the
  bottom right, Cancel then the action, the action rightmost. Buttons that start something, like Invite or Add a router, stay at the right. Voucher issued is
  the one exception: it is shown to a guest across a counter, so all of it is centred, with Sell another first.
- Save closes the form it saves: at the end of the form, on its left edge, inside its panel, never in the
  page head. What adds to a list stays at the head of the list. Buttons at the right on a laptop stay at the
  right on a phone.
- Steps stay short: one line of what to do, and a link to its how-to on the Help page, where the
  downloads, commands and fixes live. Help is in the platform team's menu.
- An overview shows three rows of each list, what needs a look first, and links to the full page; the
  list's own page shows the rest.
- Load more appears only when a page of 25 is full. A list that fits, or a search with a few results,
  shows none.
- Emails, phone numbers, account numbers, references and voucher codes copy when clicked, with a dotted
  underline and a copy cursor. Emailing or calling someone is an explicit button (Email Neema, Call Baraka),
  only where that is the step; every email goes out through the one shared email form.
- An action that can't be taken back (end, block, revoke, remove, turn off, archive) asks first, in one
  shared dialog: a question naming the thing ("Revoke the invitation to halima@…?"), one sentence on
  what happens and what stays, then a red button that names the action ("Revoke invitation", never
  "Yes" or "OK") beside Cancel, which has the focus. Actions that are easily undone don't ask.
- A row with one or two actions shows them as text links at its right edge, not buttons, so a long list
  doesn't repeat a call to action on every row: underlined in the text colour like every other link
  (Download PDF, Release), red when it ends or removes something (End session, Remove), with a 40px
  touch area on a phone. Red is the only colour that warns; a text link is never ember. Ghost
  buttons (Clear filters) keep a soft `secondary` fill. Three or more actions fold into one Actions
  button, with a danger action last and on its own.
- Where a list needs the same action on many rows (Devices: Block, Remove), the rows take checkboxes
  instead of per-row buttons, with a select-all on the list's title; ticking any turns the title into
  "3 selected" with the actions and Clear beside it, and each action confirms with the count
  ("Block 3 devices?"). An action shows only if it applies to every ticked row.
- A blocked device stays on Devices with a red Blocked status, which the Status filter offers, and a
  quiet Unblock on its row (11 November 2026). Blocking ends its session, so it leaves Live sessions at
  once. Unblocking takes nothing away, so it acts at once with a toast, no question; ticking only
  blocked devices offers Unblock in place of Block. Owners and managers block and unblock; operators
  ask their manager.
- A row's action sits at its right edge. With four columns or fewer the subject takes the spare width, so
  the row's details stay together at the right instead of drifting apart.
- Columns follow scope, never today's rows. A column goes only if this person can never see it, as money
  for a platform operator, or if the workspace already says it, as Business for an owner or Venue for
  a manager or operator of one venue. An owner keeps Venue, as they can add another. Otherwise it stays, even if every row reads the same today. Router stays:
  its name is its WiFi name, which has nothing to do with the venue's.
- Every list keeps Search, however short it is today: lists grow. A filter has a column to see it in, and
  a dropdown shows once it can narrow the list, so it appears when a second value does.

### Guest portal

The guest portal is two pages that link to each other: the voucher page (enter the code, then
Connect, since the phone has already joined the network; under "No voucher?", a link to the plans) and
the buy page, the plans every guest sees. Where the business takes payments online, the guest chooses a
package, enters the mobile number and taps Pay. Otherwise the plans are a plain list with no choosing,
then "Where to buy" in the venue's words and a Call button when it gives a number; never a number to pay
ahead, since a sale is recorded as it happens. Under "Have a voucher?", a link to the voucher page. A
venue chooses which opens first: the voucher page where it sells at the counter, the buy page where
guests buy on the portal. After paying, the guest lands on the voucher page with the paid code entered, signing in. The
venue's name and place sit at the top left and its logo, which is optional, at the top right, as on a
printed voucher. The whole page is one colour with the action button filled, and the HashiNet arc sits
faint in the bottom corner, as on sign-in. Every page fits one phone screen, the signature included;
fields and buttons are 44px.

The journey: on the voucher path, a wrong code keeps what was typed; a voucher at its device limit asks
for its switch PIN to move here; a voucher that has run out offers another voucher or the plans. The
portal has no scanner: the QR code joins the WiFi, and the code is typed. On the buy path, Pay waits on the phone's approval and moves on by itself; a failed
payment says nothing was taken. Connect, Move it here and Pay never grey to wait for their field:
pressed before it's complete, they say what's missing under it. When a venue asks guests to accept terms, it writes them in its portal settings,
and a line under Connect and Pay links to them: "By connecting, you accept the venue's terms." Signing in shows the code and nothing else; the code gets a Copy button only where the guest
needs it: when the sign-in fails, and on the online page, where one button copies the code and the
switch PIN together and asks the guest to keep both, since the PIN shows only once. The printed
voucher says what to do in order (scan to join our WiFi, then enter this code) and asks the guest
to keep nothing. Its QR code is the venue's WiFi, as any WiFi QR code: a phone's camera offers to
join it.

### Emails

Every email takes the workspace's email standard (`workspace/templates/email.md`) through one layout,
`apps/api/src/core/email/layout.ts`, approved by the owner on 7 December 2026; each email is a screen
of the product prototype (`#<person>-email-<id>`). The HTML and its plain-text twin go out together,
saying the same in the same order; the plain text writes each address after its words. No colours of
the email's own, so the mail app's light or dark theme shows through, and the mail app's default font:
only the logo (the ring on its midnight tile, a hosted PNG at
`/email/logo.png` with the name beside it) and the one action, in ember with midnight text, carry
colour. The order: the logo; the day the email is about, over its headline; a lead; items, each a
linked name (an invoice's number, to Billing) over one line of detail; at most one action, full width
on a phone; then, above a rule, who it was sent to and why, a note where needed, "Need help? Email
support" (a mail link to the support inbox, since HashiNet has no public support page), and the
sign-off: the logo, `https://hashinet.app` and the company's copyright line. One-time links
(invitations) sit behind the action; Billing is a link on its word. HashiNet's team's own message to an
owner is quoted, apart from HashiNet's words. Sent from a named sender, never `no-reply`, with replies
to the support inbox.

## Do's and Don'ts

- Do put ember in the mark, the charts and the main button, and nowhere else (owner's decisions,
  5 and 29 November 2026). Links, figures and counts are plain ink, so a link is always underlined
  (a row that opens on click and a button are not links and carry none).
- Do show selected one way everywhere, quietly: the `accent` fill with `foreground` text at 600 (a
  menu item, a range button on white), a 1px `foreground` edge with no fill (a card), or a
  `foreground` mark (a tab's underline, a tick). The current step of a checklist has no fill: its number
  is ringed in `foreground` and the steps still to come step back (outlined numbers, secondary ink). Selected is never louder than the page's action (owner's decision, 5 November 2026, after
  ember text, a warm tint and inverted midnight were tried). A card is its own control, with no
  radio dot.
- Do frame a needs-you banner with the same 1px `foreground` edge as a selected card; its words and
  pills carry how serious it is, never a red or ember frame.
- Do keep status pills quiet and smaller than the text beside them: 11.5px on a tint, no outline, no dot (the word
  and its colour say it), and text that reaches 4.5:1 against the tint itself, in both themes.
- Do keep counts neutral, the Issues count included: red is for a status pill, not a badge.
- Do give a figure one number and only the context that adds to it: "6" routers online, "1 offline"
  below; never "6/7" or "of 7".
- Do use a role, never a raw colour; a new need is a new role here first.
- Do keep what is the person's out of the business's navigation, never out of its look: Help has its
  own side list (Start here and the guides by area) on the dashboard's frame, title row and cards,
  under HashiNet's mark with a Help tag for every reader, since Help is the platform's, with a way back to the dashboard and one guide per shareable page; Account and security is a
  page on the same frame with an Account tag. Its page stays flat (a settings list), and every change opens a
  dialog over it: adding or removing a passkey, setting up or replacing the authenticator, new recovery
  codes.
- A dialog with steps is the shared `StepDialog` (`components/ui/dialog.tsx`; the prototype's
  `flowDialog`): one size through every step (480 by 600, the tallest step's) at one place on the screen,
  so moving on never resizes or moves it. That holds where the steps hand work to each other
  (confirm it's you, scan, then the codes it makes); a short flow whose steps stand alone (add a
  passkey, then try it) is `fit`: the same width and place, its height its content's, with a floor
  that keeps its steps one height. It has its name, one quiet line for where you are ("Scan and
  verify · 2 of 3"), the step below, and the × in its corner, as Sell's dialogs have. Every step closes
  from the ×, Escape or a click outside; where closing costs something (the new recovery codes, a
  replacement's scan once the old app has stopped) it asks first in the same dialog, with Keep going
  first, and Keep going returns to the step as it was. A step's button names what it does ("Confirm
  code").
- Do write Help for the reader's role only: a guide or question someone can't act on is left out,
  not greyed or labelled. Steps are numbered and short, name the button in bold, and end with what to
  do if it goes wrong.
- Do count a thing once: every screen that shows a stock, a total or a status count reads the same
  figure (Today's unused vouchers, the Vouchers subtitle and a low-stock issue agree), and lists only
  what the venue sells.
- Do keep a table of a name and one value on one line per row on a phone, the value at its right,
  with no repeated label; tables with more columns stack.
- Do state a choice of one instead of offering it: a form with one possible role or venue says it
  ("They see only Mama Neema Lodge"), with no lone radio button or checkbox (11 November 2026).
- Do name a router as a router when it isn't its venue's first: "The Mama Neema Garden router is
  offline", adding "at Mama Neema Lodge" for anyone who sees more than one venue; a venue's first
  router stays "Mama Neema Lodge's router".
- Don't use cream with terracotta, violet or indigo, a tinted sidebar, gradients, glows,
  glass, or a shadow on anything at rest.
- Don't add a typeface or a fifth status hue.
- Don't fetch anything from another host on the guest portal.
