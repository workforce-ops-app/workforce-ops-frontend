# Final audit: the screens (OWASP ASVS 5.0, Level 2)

**In short:** the connected screens checked against the ASVS Level 1 and 2 requirements that concern the browser side, with both teammates attacking the whole application together ([0030](https://github.com/workforce-ops-app/.github/blob/main/docs/decisions/0030-security-study-method.md)). It finishes what the backend's [midterm audit](https://github.com/workforce-ops-app/workforce-ops-backend/blob/main/docs/security/audit-midterm.md) left to the frontend, rechecks the browser-facing rows it passed, and types attack inputs into every text field. Its findings feed the findings log and research question RQ3 (which part of the system is the most vulnerable).

- **Status:** run on 2026-12-03 and 2026-12-04 by both teammates on the commits below; the fields and screens first marked not tried were run on 2026-12-05 on frontend `6021e17` (see "Untried cases" below); the results are agreed in review. 22 of 26 requirements pass (the rest N/A or deployment), every field of the XSS pass held, and there are two low findings, both nginx headers
- **Related:** #62 (this audit), the tools in workforce-ops-app/workforce-ops-research `audit/` (the XSS inputs, ZAP), the backend's [outside-attacker audit](https://github.com/workforce-ops-app/workforce-ops-backend/blob/main/docs/security/audit-external.md) (workforce-ops-app/workforce-ops-backend#119), [architecture](../architecture/README.md)

## Scope

- **What:** every screen on `review/integration` of the frontend, against the backend's `review/integration`, as the research repository's audit README starts them. Record the two commits when the audit starts: frontend `36e90f1`, backend `d22e23f`.
- **Who attacks:** both teammates together, every screen, signed in as each kind of person in the demo data (owner, administrator, manager, employee) and signed out.
- **Where:** a local copy only, in Chrome, Firefox, and WebKit or Safari (the browsers the Playwright tests run).
- **Not covered:** hosting (HTTPS, HSTS), deferred as in the midterm audit; the API's own rules, which the backend audits cover.

## Method

1. Start the local copy and note both commits above.
2. Run `audit/run_zap.sh baseline` from the research repository (headers, cookies, and what the pages expose).
3. Work through the requirements below with the browser's developer tools and Burp Suite Community, writing each result and its evidence.
4. The XSS pass: type each line of `audit/xss-inputs.txt` into every field in the table below, save, then open every screen that shows that value again (the "Shown on" column). Watch the console for CSP violations: a violation means something tried to run, even though the policy stopped it, and is a finding.
5. Each finding gets an issue from the security-finding template, a row in the Findings table, and, once fixed, a row in the backend's [findings log](https://github.com/workforce-ops-app/workforce-ops-backend/blob/main/docs/security/findings-log.md) with its tool, fix, regression test, threat ID, and attacker profile.

**Results:** **Pass** (holds, and the evidence shows it); **Finding** (does not: file it); **N/A** (nothing in the screens it applies to; say why); **Deployment** (depends on hosting). Where part of a row was not tried, its evidence says "Not tried" and what.

**Evidence:** every test is written up in the research repository's `results/audit/final-audit-results.md` (workforce-ops-app/workforce-ops-research#26). A row's evidence below names its line there (for example "P2: T5" is the T5 line of the P2 table) and any run folder in `results/audit/`. Burp's history (redacted) and the database exports of the audit log and security events are in `results/audit/20261203-burp-internal/`. "Untried cases" points to the section of that name: the cases these checklists marked as not tried, run on 2026-12-05 (backend code of `d22e23f`, frontend `6021e17`), with evidence in `results/audit/20261205T022729Z-untried-cases/`.

## Requirements

The ID, level, and summary are as in the midterm audit; the full wording is in ASVS 5.0.0 under the same ID.

| ID | L | Requirement (summary) | Where to look | Result | Evidence |
|---|---|---|---|---|---|
| V3.2.1 | 1 | API answers cannot be rendered as pages | API answers served through nginx: JSON content type, `nosniff`, the CSP (`nginx/nginx.conf`); open an API address directly in the browser | Pass | Screens: V3.2.1. An API address opened in the browser shows raw JSON text, not a page (JSON content type with `nosniff`) |
| V3.2.2 | 1 | Text is shown with safe functions | every place data reaches a page: `el()` and `setText` in `js/core/dom.js`; lint refuses `innerHTML` (`eslint-plugin-no-unsanitized`); the XSS pass below | Pass | Screens: V3.2.2. Code search: no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, or `new Function`; no field failed the XSS pass below |
| V3.3.1 | 1 | Cookies are Secure with a __Host- or __Secure- prefix | the cookie after sign-in and after sign-up (browser storage panel) | Pass | P1: S2. `__Host-session` with `Secure` after sign-in. Sign-up sets the cookie with the same function (backend `_set_cookie`, `app/modules/sessions/router.py`) |
| V3.3.2 | 2 | SameSite fits each cookie's purpose | the same cookie: `SameSite=Strict` | Pass | P1: S2. `SameSite=Strict` |
| V3.3.3 | 2 | Cookies use the __Host- prefix | the same cookie: `__Host-` prefix, `Path=/`, no `Domain` | Pass | P1: S2. `__Host-` prefix, `Path=/`, no `Domain` |
| V3.3.4 | 2 | Session cookies are HttpOnly | the same cookie: `HttpOnly`; `document.cookie` in the console does not show it | Pass | P1: S2. `HttpOnly`; `document.cookie` in the console does not show it |
| V3.4.1 | 1 | HSTS for at least a year | deferred to hosting, as in the midterm audit (no HTTPS copy) | Deployment | No HTTPS copy, as in the midterm audit |
| V3.4.2 | 1 | CORS origin is fixed or allowlisted | no CORS headers on any answer (ZAP baseline, Burp) | Pass | No CORS headers on any answer: ZAP baseline `20261203T173055Z-zap-baseline` and API scans `20261203T173250Z-zap-api`, `20261203T173440Z-zap-api` |
| V3.4.3 | 2 | Content-Security-Policy | the CSP on every page (`nginx/nginx.conf`); the console shows no CSP violation on any screen; no inline script or style | Pass | Screens: V3.4.3. Every screen opened with the console open: no CSP violation, no inline script or style |
| V3.4.4 | 2 | X-Content-Type-Options: nosniff | `X-Content-Type-Options: nosniff` on pages, scripts, styles, and images | Pass | Screens: V3.4.4. `nosniff` on every answer |
| V3.4.5 | 2 | Referrer-Policy | `Referrer-Policy` on every answer; no token in any `Referer` (the set-password page) | Pass | Screens: V3.4.5; P1: S5. `Referrer-Policy` on every answer; the reset token never appeared in a URL or `Referer` |
| V3.4.6 | 2 | frame-ancestors in the CSP | `frame-ancestors 'none'`: try framing a page from a local HTML file | Pass | Screens: V3.4.6. Three pages framed from a local file (research `audit/frame-test.html`): all refused |
| V3.5.1 | 1 | Cross-origin requests to sensitive functions are refused | forged requests from another origin are refused (outside-attacker audit, S4); the pages send `X-CSRF-Token` (`js/api/client.js`) | Pass | P1: S4. No Origin, a foreign Origin, no `X-CSRF-Token`, another session's token: 403 each; a form on another origin 403, a `fetch` from it stopped by the browser; the correct request 204 |
| V3.5.2 | 1 | If relying on CORS preflight, it cannot be skipped | not relied on | N/A | Preflight is not relied on: the Origin check and the CSRF token apply to every change |
| V3.5.3 | 1 | Changes use POST, PUT, PATCH, or DELETE | no screen changes anything with GET (Burp history while using every screen) | Pass | Screens: V3.5.3. Burp history while using every screen: nothing changes with GET |
| V3.5.4 | 2 | Separate applications on separate hostnames | one application | N/A | One application |
| V3.5.5 | 2 | postMessage origins are checked | search the code for `postMessage` and `message` listeners | N/A | Code search: no `postMessage` and no `message` listeners |
| V3.7.1 | 2 | Only supported client technologies | only plain JavaScript modules, CSS, and images; no plugins or outdated browser features | Pass | Screens: V3.7.1. Plain JavaScript modules, CSS, and images only |
| V3.7.2 | 2 | Redirects to other hosts only from an allowlist | no page sends the browser to another host (search for `location`, `assign`, and links built from data) | Pass | Screens: V3.7.2. Code search: every redirect goes to a fixed page of the app; none is built from data |
| V6.2.6 | 1 | Password fields are masked | every password field is `type="password"`: sign-in, sign-up, set-password, My account, the re-entry pop-up | Pass | Screens: V6.2.6. Every password field is `type="password"` |
| V6.2.7 | 1 | Paste and password managers work | paste works and password managers fill and save (`autocomplete` values) on the same fields | Pass | Screens: V6.2.7. `autocomplete` values set; paste works |
| V8.3.1 | 1 | Authorization is enforced on the server | hidden buttons and tabs are only convenience: send the hidden actions with Burp as an Employee and see the API refuse (with the internal audit, P2) | Pass | P2: E8 and the P3 table. Hidden actions sent directly with Burp: refused by the API |
| V14.3.1 | 1 | Authenticated data is cleared from the client at the end | after Sign out, Back shows nothing personal; nothing stays in memory or storage | Pass | P2: I6. Back after signing out goes to sign-in with nothing personal; storage empty. Observation: the back/forward cache flashed the previous page's frame for an instant, with no readable text |
| V14.3.2 | 2 | Anti-caching headers | `Cache-Control` on API answers (`no-store`) and pages (`no-cache`) | Pass | Screens: V14.3.2. `no-store` on API answers, `no-cache` on pages |
| V14.3.3 | 2 | No sensitive data in browser storage | `localStorage`, `sessionStorage`, IndexedDB, and cookies hold nothing about the person (browser storage panel on every screen) | Pass | P1: I6; Screens: V14.3.3. Storage empty; only the `HttpOnly` cookie |
| V15.3.6 | 2 | No prototype pollution in JavaScript | no object merging of data from answers or the address bar; `__proto__` and `constructor` in fields (XSS inputs) change nothing | Pass | Screens: V15.3.6. Code: no merging of objects from answers or the address bar; `__proto__` as a role name and as `?week=__proto__` changed nothing |

## The XSS pass

Every field where a person types text that someone (they or others) later sees. Inputs: research `audit/xss-inputs.txt`. A field passes when every input comes back exactly as typed on every screen in "Shown on", nothing runs, and the console shows no CSP violation.

| Screen | Field | Shown on | Result | Evidence |
|---|---|---|---|---|
| Sign up your company (`pages/sign-up.html`) | Company name, Your name, Email | the header after sign-up; Departments and teams; People | Pass | XSS pass: Sign up. `<img src=x onerror=alert(1)>` and `"><svg onload=alert(1)>` as company name and your name: shown as typed in the header, menu, and Departments and teams. Untried cases: attack text as the email is refused (422), so it is never stored or shown |
| Sign in (`pages/sign-in.html`) | Email | the error message (it must not repeat the input as HTML) | Pass | XSS pass: Sign in. `"><img src=x onerror=alert(1)>@example.com`: the error message shows no HTML |
| Set your password, My account | password fields | nowhere (never echoed back) | Pass | XSS pass: password fields. Masked, `type="password"`; never shown back on any screen |
| People: add or change a person (`pages/admin-people.html`) | Name, Email | People list and details; Reports to; shift cards and the department calendar; approvals and time-off reviews (requester and employee names) | Pass | XSS pass: People name. `<img src=x onerror=alert(1)>` ("Test Person"): shown as typed in the People list, details, and the manager's reports. Untried cases: the same name as typed on the week's card and pop-up, Review time off, and Approvals; attack text as the email refused (422) |
| People: search | the search box | the filtered list | Pass | XSS pass: People search. `"><svg onload=alert(1)>`: the filtered list shows it as text |
| Departments and teams (`pages/admin-structure.html`) | department name, team name | the department picker on the calendar; People (home department); the "Which one" choices when giving a role | Pass | XSS pass: team name. `"><svg onload=alert(1)>`: shown as typed on Departments and teams. Untried cases: `"><svg onload=alert(1)>` as a department name, as typed on Departments and teams, the department picker, a person's home department, and Give a role |
| Roles and owners (`pages/admin-roles.html`) | role name | People (roles held), approvals (the role a request is about), the role names shown with shifts | Pass | XSS pass: role name. `<img src=x onerror=alert(1)>` and `__proto__`: shown as typed on Roles |
| Department week, edit mode (shift form) | Role, Event, Notes | shift cards and bars, the shift details pop-up, My week | Pass | XSS pass: Event, Notes. `<img src=x onerror=alert(1)>` and `"><img src=x onerror=alert(1)>`: shown as typed on the card, the details pop-up, and My week; P3: T5 (Felix's shift note, viewed as Ben). Untried cases: `"><img src=x onerror=alert(2)>` as the Role, as typed in the shift pop-up and an opened shift on My week (the week's bar shows only the name and time) |
| Time off (`pages/time-off.html`) | Reason | My requests; Review time off (the reviewer's view) | Pass | XSS pass: reason; P2: T5. `<img src=x onerror=alert(document.cookie)>`, SQL, and format-string text: shown as typed on My requests and in the reviewer's view (Ana) |
| Review time off (`pages/time-off-review.html`) | Comment on approve or deny | the employee's My requests (reviewers' comments) | Pass | XSS pass: comments; P3: T5. `<svg onload=alert(1)>` and `"><img src=x onerror=alert(1)>` in two denial comments: shown as typed in the employee's reviewers' comments |
| Announcements (`pages/announcements.html`) | (posting comes with frontend #79; until then, post through the API with Burp) title and body | Announcements; My week (newest three) | Pass | XSS pass: Announcements; P3: T5. `**bold** <script>alert(1)</script> "><svg onload=alert(1)> [x](javascript:alert(1))`: only the bold is rendered, the rest shown as text |
| The address bar | `?week=`, `?department=`, `#token=` and any other parameter a page reads | the page that reads it | Pass | XSS pass: address bar. `?week=<script>alert(1)</script>`, `?department="><svg onload=alert(1)>`, `?week=__proto__`, `#token=<img src=x onerror=alert(1)>`: ignored or a plain error |

## Findings

One row per finding (numbered as in the research results, F1 to F4).

| Finding | Requirement or field | Tool | Severity | Issue | Fixed by |
|---|---|---|---|---|---|
| F3: nginx shows its version in every `Server` header and on its own error pages (`nginx/1.31.10`), telling an attacker which known bugs to look up. Fix: `server_tokens off;` in `nginx/nginx.conf` | the headers (V3.4); backend outside audit, I5 | ZAP baseline and API scans | low | [#142](https://github.com/workforce-ops-app/workforce-ops-frontend/issues/142) | |
| F4: no `Cross-Origin-Opener-Policy` or `Cross-Origin-Resource-Policy` header. COOP stops a page in another tab reaching into ours; CORP stops other sites embedding our files (COEP is not needed: the app uses none of the features it protects) | the headers (V3.4) | ZAP baseline | low | [#143](https://github.com/workforce-ops-app/workforce-ops-frontend/issues/143) | |

Both are hardening of the nginx settings in this repository; neither is in the screens' code. The medium finding of the backend audits (F1, a forged `X-Forwarded-For` believed) is also fixed partly here (`proxy_set_header X-Forwarded-For` in `nginx/nginx.conf`) and is recorded in the backend's [inside](https://github.com/workforce-ops-app/workforce-ops-backend/blob/main/docs/security/audit-internal.md) and [outside](https://github.com/workforce-ops-app/workforce-ops-backend/blob/main/docs/security/audit-external.md) audits.

## Summary for the report

- **By requirement chapter:** 26 rows. V3 Web frontend security, 19 rows: 15 Pass, 3 N/A (V3.5.2 and V3.5.4 do not apply to one application relying on no preflight; V3.5.5, no `postMessage`), 1 Deployment (V3.4.1 HSTS). V6 Authentication, 2 Pass. V8 Authorization, 1 Pass. V14 Data protection, 3 Pass. V15 Secure coding, 1 Pass. In all: 22 Pass, 3 N/A, 1 Deployment, no Finding.
- **By screen (the XSS pass):** 12 rows, all Pass: every input came back exactly as typed, nothing ran, and no screen showed a CSP violation. Every field and screen in the table was tried, the last ones on 2026-12-05 on frontend `6021e17` ("Untried cases").
- **Findings by severity:** none high or medium; 2 low (F3, F4), both nginx headers (deployment), none in the screens' code.
- **For RQ3:** no finding is in the screens' code. Their defenses (text-only rendering, a strict CSP with no inline code, the `__Host-` cookie) held against every input, and their only findings are server settings.
