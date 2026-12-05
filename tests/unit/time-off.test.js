// My time off: statuses in plain words, which requests can be cancelled, the day checks
// before sending, the API calls, and the page itself (form limits, preview, the list).
import { readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPage } from "./page-html.js";

vi.mock("../../js/components/app-shell.js", () => ({ startSignedInPage: vi.fn() }));
// Every permission, except those a test puts in `denied` (vi.hoisted: the mock below is
// moved to the top of the file, so what it uses must be made there too).
const permissions = vi.hoisted(() => ({ denied: new Set() }));
vi.mock("../../js/core/session.js", () => ({
  can: (/** @type {string} */ permission) => !permissions.denied.has(permission),
  currentSession: () => ({
    user: { id: "ana", display_name: "Ana", email: "a@x", department_id: "d1" },
    company: { id: "c", name: "Northwind", timezone: "America/Chicago" },
    permissions: [],
  }),
}));
const {
  affectedShifts,
  canCancel,
  dayPieces,
  dayRange,
  daysIn,
  daysProblem,
  showTimeOff,
  statusText,
} = await import("../../js/pages/time-off.js");
const { askForTimeOff, cancelTimeOff, myRequests } = await import("../../js/api/time-off.js");

afterEach(() => {
  permissions.denied.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

/** @returns {import("../../js/api/time-off.js").TimeOff} */
function request(overrides = {}) {
  return {
    id: "t1",
    employee_id: "ana",
    employee_name: "Ana",
    first_day: "2026-11-23",
    last_day: "2026-11-27",
    reason: null,
    status: "pending",
    not_reviewed: false,
    created_at: "2026-11-19T16:00:00Z",
    decided_at: null,
    ...overrides,
  };
}

/**
 * Answer each request by its address.
 * @param {(url: string, init: RequestInit) => unknown} reply
 */
function serve(reply) {
  const fetchMock = vi.fn().mockImplementation((url, init) =>
    Promise.resolve(
      new Response(JSON.stringify(reply(String(url), init ?? {})), {
        status: init?.method === "POST" ? 201 : 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the rules", () => {
  it("says each status in plain words", () => {
    expect(statusText(request())).toBe("Waiting for review");
    expect(statusText(request({ status: "escalated" }))).toMatch(/^Moved up/);
    expect(statusText(request({ status: "denied", not_reviewed: true }))).toBe(
      "Declined: not reviewed in time",
    );
    expect(statusText(request({ status: "denied" }))).toBe("Declined");
    expect(statusText(request({ status: "cancelled" }))).toBe("Cancelled");
  });

  it("tells the employee which manager decided and who is still to decide", () => {
    const progress = {
      decided: [{ approver_id: "chef", approver_name: "Ana Diaz", decision: "deny" }],
      waiting_for: [{ id: "lead", display_name: "Felix Grant" }],
    };
    expect(statusText(request({ progress }))).toBe("Ana Diaz declined. Waiting for Felix Grant.");
    expect(statusText(request({ progress: null }))).toBe("Waiting for review");
  });

  it("offers cancelling while it waits, and once approved only before the first day", () => {
    expect(canCancel(request(), "2026-11-19")).toBe(true);
    expect(canCancel(request({ status: "approved" }), "2026-11-22")).toBe(true);
    expect(canCancel(request({ status: "approved" }), "2026-11-23")).toBe(false);
    expect(canCancel(request({ status: "denied" }), "2026-11-19")).toBe(false);
  });

  // Review of #94, point 1: the API's approval rule (scheduled shifts overlapping the days
  // in the workplace zone). December 12 off in Chicago (UTC-6 in December).
  it("finds the shifts approval would open, overnight ones from the evening before too", () => {
    /** @param {string} id @param {string} startsAt @param {string} endsAt */
    const shift = (id, startsAt, endsAt, status = "scheduled") => ({
      id,
      starts_at: startsAt,
      ends_at: endsAt,
      status,
    });
    const shifts = [
      shift("overnight-into", "2026-12-12T04:00:00Z", "2026-12-12T12:00:00Z"), // Dec 11 22:00-6:00
      shift("day", "2026-12-12T16:00:00Z", "2026-12-12T20:00:00Z"), // Dec 12 10:00-14:00
      shift("overnight-out", "2026-12-13T04:00:00Z", "2026-12-13T12:00:00Z"), // Dec 12 22:00-6:00
      shift("ends-at-midnight", "2026-12-11T22:00:00Z", "2026-12-12T06:00:00Z"), // Dec 11 16:00-24:00
      shift("next-day", "2026-12-13T06:00:00Z", "2026-12-13T14:00:00Z"), // Dec 13 0:00-8:00
      shift("cancelled", "2026-12-12T16:00:00Z", "2026-12-12T20:00:00Z", "cancelled"),
      shift("open", "2026-12-12T16:00:00Z", "2026-12-12T20:00:00Z", "open"),
    ];
    const ids = affectedShifts(shifts, "2026-12-12", "2026-12-12", "America/Chicago").map(
      (found) => found.id,
    );
    expect(ids).toEqual(["overnight-into", "day", "overnight-out"]);
  });

  it("splits a long window into pieces the shifts API accepts", () => {
    // 31 days or fewer: one piece. 33 (a 30-day request's window): 31, then 2.
    expect(dayPieces("2026-12-01", "2026-12-31")).toEqual([
      { from: "2026-12-01", to: "2026-12-31" },
    ]);
    expect(dayPieces("2026-12-10", "2027-01-11")).toEqual([
      { from: "2026-12-10", to: "2027-01-09" },
      { from: "2027-01-10", to: "2027-01-11" },
    ]);
    expect(dayPieces("2026-12-10", "2026-12-10")).toEqual([
      { from: "2026-12-10", to: "2026-12-10" },
    ]);
  });

  it("checks the days before sending", () => {
    const today = "2026-11-19";
    expect(daysProblem("", "", today)).toBe("Choose the first day.");
    expect(daysProblem("2026-11-19", "2026-11-19", today)).toMatch(/tomorrow or later/);
    expect(daysProblem("2026-11-25", "2026-11-24", today)).toMatch(/cannot be before/);
    expect(daysProblem("2026-11-20", "2026-12-20", today)).toMatch(/at most 30 days/);
    expect(daysProblem("2026-11-20", "2026-12-19", today)).toBeNull();
  });

  it("names the days", () => {
    expect(dayRange("2026-11-23", "2026-11-23")).toBe("Monday, November 23");
    expect(dayRange("2026-11-23", "2026-11-27")).toBe("Mon, Nov 23 to Fri, Nov 27 (5 days)");
    // Across the clock change (November 1 in the US), still whole days.
    expect(daysIn("2026-10-31", "2026-11-02")).toBe(3);
  });
});

describe("the API calls", () => {
  it("asks, lists, and cancels at the right addresses", async () => {
    const fetchMock = serve(() => ({ items: [] }));
    await myRequests();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/time-off-requests?mine=true&limit=200");
    await askForTimeOff({ first_day: "2026-11-23", last_day: "2026-11-23", reason: null });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      first_day: "2026-11-23",
      last_day: "2026-11-23",
      reason: null,
    });
    await cancelTimeOff("../x");
    expect(fetchMock.mock.calls[2][0]).toBe("/api/time-off-requests/..%2Fx/cancel");
  });
});

describe("the page", () => {
  /** Thursday 19 November 2026, 10:00 in Chicago. */
  const NOW = new Date("2026-11-19T16:00:00Z");

  it("does not offer today or earlier, and the last day follows the first", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    loadPage("time-off.html");
    serve((url) =>
      url.startsWith("/api/departments") ? { items: [], next_cursor: null } : { items: [] },
    );
    await showTimeOff();
    const first = /** @type {HTMLInputElement} */ (document.getElementById("first-day"));
    const last = /** @type {HTMLInputElement} */ (document.getElementById("last-day"));
    expect(first.min).toBe("2026-11-20");
    first.value = "2026-11-24";
    first.dispatchEvent(new Event("change"));
    expect(last.min).toBe("2026-11-24");
    expect(last.value).toBe("2026-11-24");
  });

  it("uses the home department's own time zone for today", async () => {
    // 01:00 on the 20th in Tokyo is still the 19th in Chicago.
    vi.useFakeTimers({ now: new Date("2026-11-19T16:30:00Z"), toFake: ["Date"] });
    loadPage("time-off.html");
    serve((url) =>
      url.startsWith("/api/departments")
        ? { items: [{ id: "d1", name: "Kitchen", timezone: "Asia/Tokyo" }], next_cursor: null }
        : { items: [] },
    );
    await showTimeOff();
    expect(/** @type {HTMLInputElement} */ (document.getElementById("first-day")).min).toBe(
      "2026-11-21",
    );
  });

  it("shows the shifts on the chosen days before sending", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    loadPage("time-off.html");
    serve((url) => {
      if (url.startsWith("/api/departments")) return { items: [], next_cursor: null };
      if (url.startsWith("/api/shifts")) {
        return {
          items: [
            {
              id: "s1",
              department: { id: "d1", name: "Kitchen" },
              employee: { id: "ana", display_name: "Ana" },
              starts_at: "2026-11-24T14:00:00Z",
              ends_at: "2026-11-24T22:00:00Z",
              timezone: "America/Chicago",
              status: "scheduled",
            },
          ],
          next_cursor: null,
        };
      }
      return { items: [] };
    });
    await showTimeOff();
    const first = /** @type {HTMLInputElement} */ (document.getElementById("first-day"));
    first.value = "2026-11-24";
    first.dispatchEvent(new Event("change"));
    await settle();
    await settle();
    const affected = document.getElementById("affected")?.textContent ?? "";
    expect(affected).toContain(
      "1 of your shifts falls on these days. If approved, it becomes an open shift",
    );
    expect(affected).toContain("Tuesday, November 24, 8:00 AM - 4:00 PM, Kitchen");
  });

  it("asks for the nearby days and shows the overnight shift from the evening before", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    loadPage("time-off.html");
    /** @param {string} id @param {string} startsAt @param {string} endsAt */
    const shift = (id, startsAt, endsAt) => ({
      id,
      department: { id: "d1", name: "Kitchen" },
      employee: { id: "ana", display_name: "Ana" },
      starts_at: startsAt,
      ends_at: endsAt,
      timezone: "America/Chicago",
      status: "scheduled",
    });
    const fetchMock = serve((url) => {
      if (url.startsWith("/api/departments")) return { items: [], next_cursor: null };
      if (url.startsWith("/api/shifts")) {
        return {
          items: [
            shift("s0", "2026-12-11T16:00:00Z", "2026-12-11T20:00:00Z"), // Dec 11 day: not affected
            shift("s1", "2026-12-12T04:00:00Z", "2026-12-12T12:00:00Z"), // Dec 11 22:00-6:00
            shift("s2", "2026-12-12T16:00:00Z", "2026-12-12T20:00:00Z"), // Dec 12 10:00-14:00
          ],
          next_cursor: null,
        };
      }
      return { items: [] };
    });
    await showTimeOff();
    const first = /** @type {HTMLInputElement} */ (document.getElementById("first-day"));
    first.value = "2026-12-12";
    first.dispatchEvent(new Event("change"));
    await settle();
    await settle();
    const asked = fetchMock.mock.calls
      .map(([url]) => String(url))
      .find((url) => url.startsWith("/api/shifts"));
    expect(asked).toContain("from=2026-12-10&to=2026-12-13");
    const affected = document.getElementById("affected")?.textContent ?? "";
    expect(affected).toContain("2 of your shifts fall on these days");
    expect(affected).toContain("Friday, December 11, 10:00 PM - 6:00 AM, Kitchen");
    expect(affected).toContain("Saturday, December 12, 10:00 AM - 2:00 PM, Kitchen");
    expect(affected).not.toContain("Friday, December 11, 10:00 AM"); // s0 ends before the day
  });

  // Review of #94: the longest request (30 days) needs a 33-day window, and the shifts API
  // refuses more than 31 days with 422, which made the preview disappear.
  it("previews the longest request, asking at most 31 days at a time", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    loadPage("time-off.html");
    /** @type {string[][]} */
    const asked = [];
    serve((url) => {
      if (url.startsWith("/api/departments")) return { items: [], next_cursor: null };
      if (url.startsWith("/api/shifts")) {
        const query = new URL(url, "http://x").searchParams;
        const from = query.get("from") ?? "";
        const to = query.get("to") ?? "";
        asked.push([from, to]);
        // As the API: more than 31 days is refused (the stand-in answers nothing).
        if (daysIn(from, to) > 31) return { items: [], next_cursor: null };
        // One shift on the first day and one on the last, each in the piece it starts in.
        const items = [
          ["s-first", "2026-12-12T16:00:00Z", "2026-12-12T20:00:00Z"],
          ["s-last", "2027-01-10T16:00:00Z", "2027-01-10T20:00:00Z"],
        ]
          .filter(([, startsAt]) => {
            const day = startsAt.slice(0, 10);
            return day >= from && day <= to;
          })
          .map(([id, startsAt, endsAt]) => ({
            id,
            department: { id: "d1", name: "Kitchen" },
            employee: { id: "ana", display_name: "Ana" },
            starts_at: startsAt,
            ends_at: endsAt,
            timezone: "America/Chicago",
            status: "scheduled",
          }));
        return { items, next_cursor: null };
      }
      return { items: [] };
    });
    await showTimeOff();
    const first = /** @type {HTMLInputElement} */ (document.getElementById("first-day"));
    const last = /** @type {HTMLInputElement} */ (document.getElementById("last-day"));
    first.value = "2026-12-12";
    first.dispatchEvent(new Event("change"));
    last.value = "2027-01-10"; // 30 days, the most one request may cover
    last.dispatchEvent(new Event("change"));
    await settle();
    await settle();
    const longest = asked.slice(-2);
    expect(longest).toEqual([
      ["2026-12-10", "2027-01-09"],
      ["2027-01-10", "2027-01-11"],
    ]);
    expect(asked.every(([from, to]) => daysIn(from, to) <= 31)).toBe(true);
    const affected = document.getElementById("affected")?.textContent ?? "";
    expect(affected).toContain("2 of your shifts fall on these days");
    expect(affected).toContain("December 12");
    expect(affected).toContain("January 10");
  });

  it("offers no cancel button without the right to cancel", async () => {
    // Review of #94, point 2: the API refuses with 403 without time_off.cancel_self.
    permissions.denied.add("time_off.cancel_self");
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    loadPage("time-off.html");
    serve((url) =>
      url.startsWith("/api/departments")
        ? { items: [], next_cursor: null }
        : { items: [request()] },
    );
    await showTimeOff();
    const list = /** @type {HTMLElement} */ (document.getElementById("request-list"));
    expect(list.textContent).toContain("Waiting for review");
    expect([...list.querySelectorAll("button")].map((b) => b.textContent)).toEqual([]);
  });

  it("lists requests with the reason as text, never as HTML", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    loadPage("time-off.html");
    serve((url) =>
      url.startsWith("/api/departments")
        ? { items: [], next_cursor: null }
        : { items: [request({ reason: "<img src=x onerror=alert(1)>" })] },
    );
    await showTimeOff();
    const list = /** @type {HTMLElement} */ (document.getElementById("request-list"));
    expect(list.textContent).toContain("Reason: <img src=x onerror=alert(1)>");
    expect(list.querySelector("img")).toBeNull();
    expect(list.textContent).toContain("Waiting for review");
    expect([...list.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Cancel request",
    ]);
  });

  it("leaves cancelled requests off the list (#137)", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    loadPage("time-off.html");
    serve((url) =>
      url.startsWith("/api/departments")
        ? { items: [], next_cursor: null }
        : {
            items: [
              request({ id: "gone", status: "cancelled", offers_close_at: "2026-12-20T06:00:00Z" }),
              request({ id: "kept", status: "denied" }),
            ],
          },
    );
    await showTimeOff();
    const list = /** @type {HTMLElement} */ (document.getElementById("request-list"));
    // Only the denied one is drawn: no "Cancelled" card, and no Coworkers' offers button.
    expect(list.querySelectorAll("li")).toHaveLength(1);
    expect(list.textContent).not.toContain("Cancelled");
    expect(list.textContent).not.toContain("Coworkers' offers");
    expect(list.textContent).toContain("Declined");
  });

  it("says there are no requests when every one was cancelled (#137)", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    loadPage("time-off.html");
    serve((url) =>
      url.startsWith("/api/departments")
        ? { items: [], next_cursor: null }
        : { items: [request({ status: "cancelled" })] },
    );
    await showTimeOff();
    const list = /** @type {HTMLElement} */ (document.getElementById("request-list"));
    expect(list.textContent).toBe("You have no time-off requests.");
  });

  it("refuses to send days that cannot work, and says why", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    loadPage("time-off.html");
    const fetchMock = serve((url) =>
      url.startsWith("/api/departments") ? { items: [], next_cursor: null } : { items: [] },
    );
    await showTimeOff();
    const calls = fetchMock.mock.calls.length;
    /** @type {HTMLFormElement} */ (document.getElementById("time-off-form")).requestSubmit();
    expect(document.getElementById("form-problem")?.textContent).toBe("Choose the first day.");
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});

describe("the Time off tabs (#127)", () => {
  it("sends someone who may review but not ask straight to the Review tab", async () => {
    permissions.denied.add("time_off.request_self");
    loadPage("time-off.html");
    const fetchMock = serve(() => ({ items: [] }));
    const navigate = vi.fn();
    await showTimeOff(navigate);
    expect(navigate).toHaveBeenCalledWith("/pages/time-off-review.html");
    expect(fetchMock).not.toHaveBeenCalled(); // nothing loaded for a page they leave
  });

  it("keeps someone who may ask for time off on My requests", async () => {
    loadPage("time-off.html");
    serve((url) =>
      url.startsWith("/api/departments") ? { items: [], next_cursor: null } : { items: [] },
    );
    const navigate = vi.fn();
    await showTimeOff(navigate);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows both pages as tabs, each by its permission, the current one marked", () => {
    for (const [page, current] of [
      ["time-off.html", "My requests"],
      ["time-off-review.html", "Review"],
    ]) {
      loadPage(page);
      const tabs = [...document.querySelectorAll('nav[aria-label="Time off"] a')].map(
        (a) => /** @type {HTMLElement} */ (a),
      );
      expect(tabs.map((a) => [a.textContent?.trim(), a.dataset.permission])).toEqual([
        ["My requests", "time_off.request_self"],
        ["Review", "time_off.review"],
      ]);
      const marked = tabs.filter((a) => a.getAttribute("aria-current") === "page");
      expect(marked.map((a) => a.textContent?.trim())).toEqual([current]);
      // Time off is the current main menu entry on both.
      const main = document.querySelector('nav[aria-label="Main"] [aria-current="page"]');
      expect(main?.getAttribute("href")).toBe("/pages/time-off.html");
    }
  });

  it("has one Time off entry in every page's main menu, with the waiting count", () => {
    const pages = readdirSync("pages").filter((name) => name.endsWith(".html"));
    let withMenu = 0;
    for (const page of pages) {
      loadPage(page);
      const menu = document.querySelector('nav[aria-label="Main"]');
      if (!menu) continue; // the signed-out pages have no menu
      withMenu += 1;
      expect(menu.querySelector('a[href="/pages/time-off-review.html"]'), page).toBeNull();
      const entry = /** @type {HTMLElement} */ (
        menu.querySelector('a[href="/pages/time-off.html"]')
      );
      expect(entry.dataset.permissionAny, page).toBe("time_off.request_self time_off.review");
      expect(entry.querySelector("[data-waiting-count]"), page).not.toBeNull();
    }
    expect(withMenu).toBeGreaterThan(10);
  });
});
