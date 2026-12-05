# Time-off requests

- **Status:** built. My time off (UI5, #17) and Review time off (UI6, #18).
- **Related:** workforce-ops-app/workforce-ops-frontend#3; backend: [time-off requests](https://github.com/workforce-ops-app/workforce-ops-backend/blob/main/docs/features/time-off.md)

## In short
Employees ask for days off and follow their requests; managers see the requests waiting for them, with the shifts each one affects, and approve or deny. Kept short on purpose; details are added when the screens are built.

## Screens

| Screen | Page | Who sees it | Phone / desktop |
|---|---|---|---|
| **My time off**: my requests and their status; "Request time off" form (first and last day, optional reason; the first day is tomorrow or later) | `pages/time-off.html` | `time_off.request_self` (the Time off menu entry) | phone first |
| **Waiting for my review**: requests I can decide, each with the affected shifts and other reviewers' decisions; approve, or deny with a comment | `pages/time-off-review.html` | people with `time_off.review` (the **Review** tab of the Time off page; the waiting count is on the Time off menu entry) | both |
| **Team requests**: requests of people in my scope, by status and date | tab on the review page, with `time_off.view` | managers, administrators, owners | desktop first |

**Statuses shown to the employee:** Collecting coworkers' offers (asked with Offer Shift Swap / Coverage), Waiting for review, Moved up (managers disagreed), Approved, Declined, Declined: not reviewed in time. A cancelled request leaves the list (#137): it needs nothing more from anyone. Managers still see it on the Review tab.

**Who decided, and who is left** (#104, backend #184): while a request is open, the API's `progress` lists the decisions so far and the reviewers still to decide, and every screen that shows the status uses it (`statusText()` in `js/core/time-off-words.js`): "Waiting for review by Ana Diaz and Felix Grant" before anyone decides, then "Ana Diaz declined. Waiting for Felix Grant." The signed-in person's own decision reads "You" ("You declined. Waiting for Felix Grant."), so a reviewer sees in the team list that they already acted. A request needing several reviewers waits for all of them, so one denial alone does not settle it (agreed in review, 2026-11-20). Moved up names who it waits for now. Names go into the page as text only.

## Server requests used

Through `js/api/time-off.js`:

| Action | Endpoint |
|---|---|
| My requests | `GET /api/time-off-requests?mine=true` |
| Send my collecting request up now | `POST /api/time-off-requests/{id}/send-up` |
| Coworkers' requests I could answer (home screen) | `GET /api/time-off-requests/offerable` |
| Answer for one shift: cover, swap, or decline; Change sends a new answer the same way, which replaces the earlier one | `PUT /api/time-off-requests/{id}/offers/{shift_id}` |
| Take back my answer (in the API client, `withdrawOffer`; the card has no button for it since #135, where Change replaced Take back) | `DELETE /api/time-off-requests/{id}/offers/{shift_id}` |
| Ask for time off | `POST /api/time-off-requests` |
| Cancel my request | `POST /api/time-off-requests/{id}/cancel` |
| Waiting for my review | `GET /api/time-off-requests/waiting` |
| Requests in my scope | `GET /api/time-off-requests?status=&from=&to=` |
| One request, with affected shifts and decisions | `GET /api/time-off-requests/{id}` |
| Approve / deny | `POST /api/time-off-requests/{id}/approve` (`{comment, choices?}`), `POST /api/time-off-requests/{id}/deny` |

## My time off (built)

`pages/time-off.html`, `js/pages/time-off.js`, `js/api/time-off.js`, `css/pages/time-off.css`. A **Time off** menu entry after My week, shown with `time_off.request_self`.

- **Days** are whole days in the workplace time zone: the home department's own zone when it has one (from the departments list, backend #170), otherwise the company's. The API uses the same rule.
- **The form** offers tomorrow as the earliest first day; the last day cannot be before the first and follows it. Before sending it checks the days in words (first day tomorrow or later, last day not before it, at most 30 days); the API checks again. The reason is optional, at most 500 characters.
- **Before sending**, the person's shifts on those days are listed ("2 of your shifts fall on these days. If approved, they become open shifts for someone else to take:"), from `GET /api/shifts?mine=true`. They are the shifts approval would open, by the API's own rule: scheduled shifts that overlap the days, from the first day's midnight to the midnight after the last day, in the workplace zone. So an overnight shift from the evening before that runs into the first day is listed (review of #94). The list API gives shifts by the day they start, so the page asks from two days before to one day after and keeps the overlapping ones (`affectedShifts()`). That window can pass the list API's 31-day limit (33 days for a 30-day request), so it is asked for in pieces of at most 31 days and the answers are put together (`dayPieces()`). The preview is a help: if it fails, the request can still be sent. A late answer never replaces a newer one.
- **Your requests**, newest first, without cancelled ones (#137; with none left it says "You have no time-off requests."): the days, the status in plain words, the reason (as text), and a coloured edge (the words say it too). **Cancel request** while it waits, or once approved until its first day, and only with `time_off.cancel_self` (without it the API refuses, so the button is not shown); cancelling an approved request does not give the shifts back (backend rule), and the question says so. Once cancelled, the request leaves the list. **Reviewers' comments** on decided requests, loaded when asked (not on one nobody reviewed in time).

## Review time off (built)

`pages/time-off-review.html`, `js/pages/time-off-review.js`.

**Tabs, not menu entries** (#127, suggested by Corbin in the review of #98): My time off and Review time off are two tabs of one **Time off** page, **My requests** (`time_off.request_self`) and **Review** (`time_off.review`), shown under the main menu (`.sub-nav`, `css/components/sub-nav.css`) like the Administration sub-menu. Each tab is still its own page with its own address, so links to either keep working. The main menu has a single **Time off** entry for anyone with either permission. Someone who may review but not ask for time off (only possible with a custom role) is sent from My requests straight to Review (`showTimeOff()`, with `location.replace`, so Back does not return to the empty tab). The words shared with My time off (status, days) are in `js/core/time-off-words.js`.

- **Waiting for you:** each request the API says this person may decide now, loaded with its details: who asked and the days, the state ("Moved up to you: the managers who reviewed it disagreed. Your decision settles it." after an escalation), the reason, the shifts it affects (in their department's time zone), and the decisions so far ("Chris Nguyen approved: Fine by me."). Names come from the API (`employee_name`, `approver_name`, backend #172).
- **Approve** and **Deny** open a small form with an optional comment the employee sees. Approving says first how many of the employee's shifts become open shifts if it settles the request. Afterwards the status line says what the request became (approved, declined, moved up, or still waiting for other reviewers), and the lists and the count load again.
- **Team requests** (`time_off.view`): every request of the people in scope, filtered by status.
- **Waiting count:** a red badge on the Time off menu entry with the number waiting (`aria-label` "3 waiting"), loaded on every signed-in page by `showWaitingCount()` in `js/components/app-shell.js`, without holding the page up. Hidden at zero, without `time_off.review`, or if the request fails. On page load the count shares one request with the home screen; after a decision on the review page it asks the server again, so the badge drops with the list. This is how reviewers notice new requests in the core tier (no notifications).

## Swaps and coverage

The rules are in the backend's [coverage](https://github.com/workforce-ops-app/workforce-ops-backend/blob/main/docs/features/coverage.md) page; these screens follow it. Slices CV5 (#110, the employee and the coworker), CV6 (#111, the reviewer), CV7 (#112, the department minimum).

- **The form** has an **Offer Shift Swap / Coverage** checkbox. Ticked, the request starts as "Collecting coworkers' offers" and the status line says so; the API answers 409 when it is too late to collect offers, and the form shows its words.
- **The employee's card** while collecting: **Send to my manager** (a question first, since coworkers cannot change their offers afterwards) and **Cancel request**. Any request asked with offers has **Coworkers' offers**: each affected shift with every answer by name ("Ben Okafor offers to cover", "Ana Diaz offers a swap: Monday, November 30, 8:00 AM - 4:00 PM", "Dee Park declined"), or "No offers yet."
- **The coworker's home screen** (`coverage.respond_self`): a **Coworkers asking for cover** section with one card per request the API lists (`/offerable`: same department, could work the shift, not on time off themselves). At first each shift shows only **Cover**, **Swap**, and **Decline** (#135). **Swap** opens a menu of the person's own scheduled shifts in the next four weeks, in that department, that do not overlap the requested days at all, as whole days in the employee's workplace zone, so a night shift running into the first day is not offered; the API sends that span as `days_start` / `days_end`, backend #232, and checks again that the employee could work it) with **Submit** next to it; with no such shift it says so instead. Once answered, the three buttons go away and the answer shows ("You offered to cover.", "You declined to cover.", or "You offered a swap: " and the shift given) with **Change**. **Change** shows the three choices again, with "Your answer now: ..." until a new answer replaces it; the card is listed only while the request is with coworkers, so answers can be changed until the employee sends it up or offers close. Every shift (and a swap's shift) is shown in its own time zone, the one the schedule uses, so the coworker and the employee see the same times even when the department's zone is not the company's (review of #113). A coworker only ever sees their own answers. A refusal (409, for example offers closed) shows under that shift, with room above it, and the cards load again after each answer.
- **The department minimum** (Administration, Departments and teams): each department the person may manage it for shows "Time off with coworkers' offers goes to the managers at least N days before it starts", and whether that is the company's value or the department's own. **Change minimum** offers only values from the company's up to the limit, so it is never below the company's. A 202 means the department's other managers must confirm; the card then says "A change to N days is waiting for Felix Grant and Ana Diaz to confirm", and they decide it on the Approvals screen ("Ana Diaz asks that time off with coworkers' offers in the Kitchen department go to the managers at least 3 days before it starts."). No Change button while a change waits (the API would answer 409). Departments the API refuses (403) show no minimum. For this, people with `time_off.review` now reach Administration (the Departments and teams and Approvals screens); without `org.manage` they see the departments and the minimum, with no department or team buttons, and teams or people the API refuses them are left out.
- **The reviewer** (Review time off): each affected shift on the card lists the coworkers' answers by name. **Approve** adds one select per shift with offers to choose: "Nobody: it becomes an open shift" first, then each open cover or swap (never the reviewer's own, E12; declines are only listed). The choices go with the approval as `choices: [{shift_id, offer_id}]` (`choicesFrom()`), and apply if this approval settles the request; the API checks each again and a refusal (403 or 409 naming the shift) shows in the form, which stays open. **Deny** sends no choices.

## Notes
- The date picker does not offer today or earlier days; the server checks again.
- Before sending, the form shows which of the person's shifts fall on those days.
- The reason and the reviewer's comment are shown with `textContent`.
- In the core tier there are no notifications: reviewers see a count of waiting requests in the menu, refreshed when a page loads.
