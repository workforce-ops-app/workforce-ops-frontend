// Review of #95: affected shifts in the reviewer's card must show the workplace's dates and
// times whatever time zone the reviewer's browser is in. A Chicago reviewer's manager in
// Denver saw December 11, 10 PM - December 12, 6 AM as December 12, 5 AM - 1 PM, because
// the time-off answer sent its moments without a zone and the browser read them as its own
// local time. The backend now sends every moment as UTC with its Z, like the schedule API
// (workforce-ops-backend #219); this checks the page with the browser in another zone.
//
// The browser's zone is set before anything reads the clock: Node reads TZ when it is set.
process.env.TZ = "America/Denver";

import { describe, expect, it, vi } from "vitest";

vi.mock("../../js/core/session.js", () => ({
  can: () => true,
  currentSession: () => null,
  loadSession: vi.fn(),
  signOut: vi.fn(),
  SIGN_IN_PAGE: "/pages/sign-in.html",
}));
const { shiftLine } = await import("../../js/pages/time-off-review.js");

const departments = new Map([["d1", { name: "Kitchen", zone: "America/Chicago" }]]);

describe("affected shifts from a browser in another time zone", () => {
  it("really runs in Denver", () => {
    // Denver is UTC-7 in December: a time without a zone would be read 7 hours later.
    expect(new Date("2026-12-12T04:00:00").getTimezoneOffset()).toBe(420);
  });

  it("shows Chicago's dates and times, as the backend sends them (UTC with Z)", () => {
    // Corbin's two shifts: December 11, 10 PM - 6 AM and December 12, 10 AM - 2 PM, Chicago.
    const overnight = {
      id: "s1",
      department_id: "d1",
      starts_at: "2026-12-12T04:00:00Z",
      ends_at: "2026-12-12T12:00:00Z",
      timezone: "America/Chicago",
    };
    const daytime = {
      id: "s2",
      department_id: "d1",
      starts_at: "2026-12-12T16:00:00Z",
      ends_at: "2026-12-12T20:00:00Z",
      timezone: "America/Chicago",
    };
    expect(shiftLine(overnight, departments, "UTC")).toBe(
      "Friday, December 11, 10:00 PM - 6:00 AM, Kitchen",
    );
    expect(shiftLine(daytime, departments, "UTC")).toBe(
      "Saturday, December 12, 10:00 AM - 2:00 PM, Kitchen",
    );
  });
});
