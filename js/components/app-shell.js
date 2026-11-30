// The frame of every signed-in page: the company's name, who is signed in, the sign-out
// button, and the main menu with only the entries the person may use
// (docs/architecture/components.md).
//
// Each page script starts with startSignedInPage(showPage): it loads the session first, so
// a signed-out visitor goes straight to the sign-in page, then fills in the frame, then
// shows the page itself. The page's <main> starts hidden in the HTML, so a signed-out
// visitor never sees it, not even for a moment.

import { ApiError, NetworkError } from "../api/client.js";
import { waitingForMe } from "../api/time-off.js";
import { companyLogoPath } from "../core/company-logos.js";
import { el, setText } from "../core/dom.js";
import { can, loadSession, signOut } from "../core/session.js";
import { useReauthDialog } from "./reauth-dialog.js";

/**
 * Show or hide every element marked data-permission="<code>" (menu entries, buttons).
 * They start hidden in the HTML, so nothing appears that the person cannot use, not even
 * for a moment while the session loads. Hiding is a convenience only: the API still checks
 * every request.
 * @param {ParentNode} [root]
 */
export function applyPermissions(root = document) {
  for (const element of root.querySelectorAll("[data-permission]")) {
    if (element instanceof HTMLElement) {
      element.hidden = !can(element.dataset.permission ?? "");
    }
  }
  // data-permission-any="a b c": shown with any one of them (the Administration entry,
  // docs/features/administration.md).
  for (const element of root.querySelectorAll("[data-permission-any]")) {
    if (element instanceof HTMLElement) {
      const codes = (element.dataset.permissionAny ?? "").split(/\s+/).filter(Boolean);
      element.hidden = !codes.some((code) => can(code));
    }
  }
}

/**
 * Show the company's logo in every logo spot, in place of the application's logo. A
 * company without a logo keeps the application's one from the HTML.
 * @param {import("../core/session.js").SessionInfo} session
 * @param {ParentNode} [root]
 */
export function showCompanyLogo(session, root = document) {
  const path = companyLogoPath(session.company.name);
  if (!path) return;
  for (const spot of root.querySelectorAll(".brand__logo")) {
    // Empty alt text: the company's name stands right next to the logo, so a screen
    // reader would only hear it twice. el() checks the address like any other src.
    spot.replaceChildren(el("img", { attrs: { src: path, alt: "", width: "40", height: "40" } }));
  }
}

/**
 * The person's name and the sign-out button, for the #account spot in the header.
 * @param {import("../core/session.js").SessionInfo} session
 * @param {(path: string) => void} [navigate] where sign-out goes (tests pass a fake)
 * @returns {HTMLElement[]}
 */
export function accountItems(session, navigate) {
  // The name comes from the server and is shown as text, never parsed as HTML (it is a
  // value people choose, so it could contain markup). It links to My account, where the
  // person changes their password or signs out everywhere.
  const name = el("a", {
    className: "account__name",
    text: session.user.display_name,
    attrs: { href: ACCOUNT_PAGE },
  });
  const button = el("button", {
    className: "account__sign-out",
    text: "Sign out",
    attrs: { type: "button" },
  });

  button.addEventListener("click", async () => {
    // One click at a time: a second click while the first is on its way does nothing.
    if (!(button instanceof HTMLButtonElement) || button.disabled) return;
    button.disabled = true;
    setText(button, "Signing out...");
    try {
      await signOut(navigate);
    } catch (error) {
      // The server could not be reached, or answered with an error: stay on the page, so
      // the person knows they are still signed in and can try again.
      button.disabled = false;
      setText(button, "Sign out");
      if (error instanceof ApiError || error instanceof NetworkError) {
        setText(name, `${session.user.display_name} (sign-out failed, try again)`);
        return;
      }
      // Anything else is a bug in our own code: throw it on to the console.
      throw error;
    }
  });

  return [name, button];
}

/** My account (pages/account.html): the person's own password and sessions. */
export const ACCOUNT_PAGE = "/pages/account.html";

/** The application's name, as the pages' HTML writes it in the brand and the tab title. */
const APP_NAME = "Workforce Operations";

/**
 * Put the company's name in the brand and the browser tab's title, in place of the
 * application's name. The HTML keeps "Workforce Operations" as the brand's text, so the
 * home link always has a name: before the session loads, and when it cannot be loaded at
 * all.
 * @param {import("../core/session.js").SessionInfo} session
 * @param {ParentNode} [root]
 * @param {Document} [doc] whose title to change (the page's own by default)
 */
export function showCompanyName(session, root = document, doc = document) {
  // The name comes from the server and is shown as text, never parsed as HTML (an
  // administrator chooses it, so it could contain markup).
  for (const name of root.querySelectorAll(".brand__name")) {
    setText(name, session.company.name);
  }
  // "My week · Workforce Operations" becomes "My week · Northwind Cafe". The title is
  // plain text too: the browser never reads markup in it.
  if (doc.title.endsWith(APP_NAME)) {
    doc.title = doc.title.slice(0, -APP_NAME.length) + session.company.name;
  }
}

/**
 * What to do when the browser shows this page again from its back/forward cache: the
 * page comes back exactly as it was, schedule included, without running any script. After
 * signing out on a shared computer, Back would show the last person's schedule. Reloading
 * asks the server again, so a signed-out visitor goes to the sign-in page instead.
 * Exported for the tests; startSignedInPage registers it.
 * @param {PageTransitionEvent} event
 * @param {() => void} [reload]
 */
export function reloadIfRestored(event, reload = () => window.location.reload()) {
  if (event.persisted) reload();
}

/** @type {Promise<import("../api/time-off.js").TimeOff[]> | null} */
let waiting = null;

/**
 * The time-off requests waiting for the person's review, asked for once per page load:
 * the menu's count and the home screen both need them, so they share one request. A
 * failed request is forgotten, so a later call can try again.
 * @returns {Promise<import("../api/time-off.js").TimeOff[]>}
 */
export function waitingRequests() {
  if (!waiting) {
    waiting = waitingForMe().catch((error) => {
      waiting = null;
      throw error;
    });
  }
  return waiting;
}

/**
 * Ask again on the next call: after a change to the waiting requests (a review decision),
 * and in the tests, where each test stands for a new page load.
 */
export function forgetWaitingRequests() {
  waiting = null;
}

/**
 * The number of time-off requests waiting for the person's review, on the "Review time
 * off" menu entry (docs/features/time-off.md). There are no notifications in the core
 * tier, so the count is how reviewers notice new requests; it is loaded again on every
 * page load. Only for people with time_off.review, and only where the page has the spot
 * (data-waiting-count). A failure just leaves the count out.
 *
 * On page load the count shares its request with the home screen (waitingRequests). After
 * a decision the shared list is out of date, so the review page passes fresh: true to ask
 * the server again (review of #98: the badge kept the count from page load).
 * @param {{ fresh?: boolean }} [options]
 */
export async function showWaitingCount({ fresh = false } = {}) {
  const spot = document.querySelector("[data-waiting-count]");
  if (!(spot instanceof HTMLElement) || !can("time_off.review")) return;
  if (fresh) forgetWaitingRequests();
  try {
    const count = (await waitingRequests()).length;
    spot.textContent = count >= 200 ? "200+" : String(count);
    spot.setAttribute("aria-label", `${spot.textContent} waiting`);
    spot.hidden = count === 0;
  } catch {
    spot.hidden = true;
  }
}

/**
 * Load the session, fill in the frame, then show the page.
 *
 * - Signed out (401): the visitor is on the way to the sign-in page; the page stays hidden
 *   and showPage never runs.
 * - The session could not be loaded for another reason (server down, 500): the page is
 *   shown and showPage runs anyway, so it shows its usual "Problem: ..." message from its
 *   own request.
 * - A bug in our own code is thrown on.
 *
 * @param {() => Promise<void>} showPage the page's own loading, e.g. showMyWeek
 * @param {(path: string) => void} [navigate]
 */
export async function startSignedInPage(showPage, navigate) {
  window.addEventListener("pageshow", (event) => reloadIfRestored(event));
  // A sensitive action answered "reauth-required": ask for the password, then repeat it.
  useReauthDialog();

  /** @type {import("../core/session.js").SessionInfo | null | undefined} */
  let session;
  try {
    session = await loadSession(navigate);
  } catch (error) {
    if (!(error instanceof ApiError || error instanceof NetworkError)) throw error;
    session = undefined;
  }
  if (session === null) return;

  if (session) {
    showCompanyLogo(session);
    const account = document.getElementById("account");
    if (account) {
      account.replaceChildren(...accountItems(session, navigate));
      account.hidden = false;
    }
    showCompanyName(session);
    applyPermissions();
    // Not awaited: the page never waits for the count.
    showWaitingCount();
  }

  // Only now show the page (its <main> starts hidden in the HTML), in place of the
  // "Loading..." line. A signed-out visitor returned above and never sees it.
  const main = document.querySelector("main");
  if (main) main.hidden = false;
  const loading = document.getElementById("page-loading");
  if (loading) loading.hidden = true;
  await showPage();
}
