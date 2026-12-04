# Product decisions

## Purpose and audience

Kneeboard has one narrow MVP purpose: help a home flight-simulation pilot enter
SimBrief route waypoints into an inertial navigation system and track progress
through the INS memory slots.

The initial aircraft context is the iniBuilds Lockheed L-1011 TriStar with its
three modeled Litton LTN-72 units. The workflow must also be compatible with the
CIVA/Delco Carousel IV-A coordinate-entry model. The MVP intentionally does not
model differences between individual INS units.

This is a simulation aid only. No feature or copy should imply approval for
real-world navigation.

## Core user journey

### Sign in and setup

- Users authenticate with an email magic link.
- A SimBrief Pilot ID is configured in the application and stored privately for
  that account.
- Pilot ID is the only supported SimBrief identity. Username support is excluded
  to reduce ambiguity.
- A Pilot ID is a variable-length, digits-only identifier and is stored as a
  string. SimBrief does not document a fixed length or maximum.
- Saving the Pilot ID performs local syntactic validation only. It does not fetch
  an OFP or verify the ID with SimBrief.

### Home

The authenticated home screen:

- prominently requests Pilot ID setup when it is missing;
- provides an explicit **Load latest OFP** action once a Pilot ID is configured;
- never fetches an OFP automatically; and
- lists the account's 10 most recent successful OFP load instances.

Each recent item shows:

- tracker load date and time;
- flight number;
- origin and destination; and
- OFP generation time.

The displayed flight number is SimBrief's normalized `general.flight_number`
value as supplied. When SimBrief substitutes the simulator aircraft registration
because the user entered no airline or flight number, Kneeboard displays that
substituted value unchanged. The MVP does not normalize `aircraft.reg` solely to
detect or relabel this case.

Selecting a recent item opens that tracker. Older trackers remain stored but are
not listed or searchable in the MVP.

The list contains up to 10 successful load instances for the signed-in account,
ordered by load time descending and then load ID descending when times tie.
Separate successful loads remain separate entries even when their flight details
match. Each entry links to its existing tracker; reopening reads its persisted
state through the usual account authorization and never creates a tracker or
fetches an OFP. Navigation to home and reload refresh the list from the server;
there is no automatic polling.

When the account has no successful loads, home says **No OFPs loaded yet** beside
the existing Pilot ID setup or Load action. A failed list read shows a generic
error and a retry action that refreshes home, never the empty-history message.

### Loading an OFP

- A load always fetches the latest OFP for the configured Pilot ID.
- Only SimBrief OFPs generated with the LIDO layout and a detailed navlog are
  accepted.
- A non-LIDO OFP is rejected with an explanation.
- An OFP generated without a detailed navlog is rejected with instructions to
  regenerate it with the navlog enabled.
- Every successful explicit load creates a new tracker instance, even if the same
  SimBrief OFP was loaded previously.
- A successful load opens its new tracker immediately.
- A failed fetch or validation creates no tracker, changes no existing tracker,
  and offers a retry.
- One user action is idempotent: transport retries or duplicate submissions for
  that action return the same tracker. A later deliberate click creates a new
  action and therefore a new tracker.

## Tracker screen

The tracker header shows:

- flight number;
- origin and destination;
- OFP generation time; and
- tracker load time.

All timestamps are stored and displayed only in UTC using an aviation-style
format such as `24 JUL 2026 1842Z`. Browser-local time is not shown.

The body presents the complete navlog in route order, grouped into the waypoint
pages described in [Tracker behavior](tracker-behavior.md). Every navlog row is
always shown. Row appearance varies by waypoint state and by slot assignment.

The sliding window is drawn inline as a bracket around the consecutive rows
currently written into the INS unit. It appears only after the first Save.

### Row display

- Waypoint state is encoded by a glyph, a written label, and type weight
  together. Color never carries state on its own, so every state remains
  distinguishable in grayscale and under color-vision deficiency.
- The six distinguished row states are queued, pending, saved, passed, skipped,
  and not slot-eligible.
- Slot numbers appear on every eligible fix except an evicted one. A queued fix
  shows an outline badge, and a fix holding or having held an active assignment
  shows a filled badge. The number tells the user which slot a fix will occupy
  well before it can be entered.
- A fix that has been evicted from the unit by a later Save drops its slot badge
  entirely. Its former slot is no longer meaningful.
- Skipped and slot-ineligible rows show LIDO reference coordinates but never
  keypad-ready coordinates. Omitting the keypad values is what prevents the
  interface from implying that such a row can be entered.
- The sliding window is drawn as one continuous left rail with end caps rather
  than as per-row markers, because it represents a single range. The rail spans
  every row between its first and last member, including excluded and skipped
  rows that are not themselves members, and it crosses page divisions freely.
- Page divisions are thin labelled rules inside one continuous list. They are
  deliberately quieter than the rail, because pages are display grouping while
  the rail is unit state.
- Repeated waypoint identifiers are distinguished by route position alone and
  receive no additional visual treatment.

Every tracker has a stable opaque URL. Direct access requires authentication and
server-side account ownership; knowing an ID never grants access.

### Next fix

At most one row is marked as the next fix: the eligible fix that the next Save applies to.
None is marked when no fix can be saved. The mark combines a written label
("Next") with a visual treatment, never colour alone. It changes no tracker
state or rule and uses the same eligibility fact as Save.

A control in the tracker header scrolls that fix into view and moves focus to
the row. It is hidden when no fix is next and issues no tracker command. A
sticky current-fix bar was considered and is outside this change.

## Interaction behavior

- Keypad-ready coordinates are read-only.
- LIDO coordinates, `DIS`, and `RDIS` are reference data and are read-only.
- Save, Pass, and Skip are server-confirmed actions. The relevant control is
  disabled while the request is in progress, and the display changes only after
  persistence succeeds.
- A failed action leaves the displayed state unchanged and offers a retry.
- Skipping is immediate, terminal, and has no confirmation dialog.
- Passing a single waypoint is immediate.
- When passing a waypoint will also pass earlier waypoints, a confirmation lists
  every affected waypoint before the cascade is committed.
- The MVP has no undo or visible activity history.

## Responsive design and accessibility

- The initial use case is desktop.
- Layout and component design are mobile-first to support tablet and phone use.
- The MVP is a responsive website, not an installable Progressive Web App.
- Target browsers are current Chrome, Edge, Firefox, and Safari. The responsive
  layout is checked locally in Chromium at 390×844 (phone), 768×1024 (tablet),
  and 1440×900 (desktop). This evidence covers those viewports in Chromium only.
  Cross-browser compatibility checks and real-device testing are deferred until
  after the MVP production release.
- The initial visual design is a single dark, high-contrast,
  cockpit-oriented theme.
- The [Kneeboard design baseline](https://www.figma.com/design/wGF3LRnLjjLBzv6iKBmDXe/Kneeboard-%E2%80%94-As-built-baseline)
  in Figma renders the home and tracker screens as built at commit `46ae047`,
  at 390, 768, and 1440 pixels wide. Its Read me page lists where the renders
  approximate the browser and which states are not drawn yet.
- Core flows target WCAG 2.2 AA without making a formal conformance claim.
- Controls must be keyboard operable, have visible focus, use adequate touch
  targets, and never communicate status through color alone.

## Data ownership and retention

- Each authenticated account has private settings, raw OFPs, normalized
  navlogs, and tracker state.
- Account data synchronizes through the hosted database and survives refresh,
  browser restart, and switching devices.
- Reopened trackers remain editable.
- All successful tracker instances are retained indefinitely for MVP.
- Only the latest 10 appear on the home screen.
- Archive, delete, and account-data export workflows are deferred.

## Explicit MVP non-goals

- Real-world aviation use
- General preflight briefing, fuel, weather, or NOTAM presentation
- Free-form notes or annotations beyond tracker workflow state
- Printable output
- Per-INS-unit state for multi-unit aircraft
- Alternate or ETOPS diversion route tracking
- Realtime cross-device updates
- Offline use or offline mutations
- PWA installation
- Tracker reset
- Undo or skipped-waypoint restoration
- Visible event history
- Archive and delete controls
- Light theme

## References

- [Fetching a user's latest SimBrief OFP](https://developers.navigraph.com/docs/simbrief/fetching-ofp-data)
- [SimBrief API options, including LIDO and detailed navlog](https://developers.navigraph.com/docs/simbrief/using-the-api)
- [Navigraph restrictions](https://developers.navigraph.com/docs/general/restrictions)
- [WCAG 2.2](https://www.w3.org/TR/wcag/)
