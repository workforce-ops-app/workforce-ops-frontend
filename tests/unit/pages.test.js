// The two schedule pages: what they show, and how they handle failures.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError } from "../../js/api/client.js";

// Replace the data source, so each test decides what the "server" returns.
vi.mock("../../js/api/shifts.js", () => ({
  listShifts: vi.fn(),
  myDepartments: vi.fn(),
  listDepartmentPeople: vi.fn(),
}));
// The loaded session: the department week takes the person's own department and their
// permissions from it, so each test decides who is signed in.
vi.mock("../../js/core/session.js", () => ({ currentSession: vi.fn(), can: vi.fn() }));
// The pages start through the frame (session first); here each test calls the page's own
// loading directly, so the frame is replaced by a stub that does nothing.
vi.mock("../../js/components/app-shell.js", () => ({ startSignedInPage: vi.fn() }));
const { listShifts, myDepartments, listDepartmentPeople } = await import("../../js/api/shifts.js");
const { currentSession, can } = await import("../../js/core/session.js");
const { showMyWeek } = await import("../../js/pages/my-shifts.js");
const { showWeek, weekStats, UNAVAILABLE, filters, setEditor } =
  await import("../../js/pages/schedule.js");
const { mondayOf } = await import("../../js/core/time.js");
const { today } = await import("../../js/core/week.js");
/** @param {unknown} fn */
const asMock = (fn) => /** @type {import("vitest").Mock} */ (fn);
const mocked = asMock(listShifts);
const departmentsMock = asMock(myDepartments);
/** The permissions the signed-in person holds in each of their departments (signedIn). */
let held = /** @type {string[]} */ ([]);
const sessionMock = asMock(currentSession);
const canMock = asMock(can);
const peopleMock = asMock(listDepartmentPeople);

/**
 * Who is signed in: their own department, and their permissions.
 * @param {string | null} departmentId null: no session loaded
 * @param {string[]} permissions
 */
function signedIn(departmentId, permissions) {
  sessionMock.mockReturnValue(
    departmentId === null ? null : { user: { department_id: departmentId }, permissions },
  );
  canMock.mockImplementation((/** @type {string} */ code) => permissions.includes(code));
  // Their departments carry the same permissions (GET /api/departments/mine).
  held = permissions;
}

/**
 * The person's departments, as GET /api/departments/mine answers: each with the
 * permissions they hold there (those given to signedIn, read when the page asks).
 * @param {{ id: string, name: string }[]} list
 */
function theirDepartments(list) {
  departmentsMock.mockImplementation(async () =>
    list.map((department) => ({ ...department, timezone: null, permissions: held })),
  );
}

/**
 * A shift in Chicago on the given day, 9:00 to 17:00 local time.
 * @param {string} day "YYYY-MM-DD"
 * @param {Partial<import("../../js/api/shifts.js").Shift>} [overrides]
 * @returns {import("../../js/api/shifts.js").Shift}
 */
function shiftOn(day, overrides = {}) {
  return {
    id: `s-${day}`,
    department: { id: "d1", name: "Kitchen" },
    employee: { id: "u1", display_name: "Ana Diaz" },
    starts_at: `${day}T14:00:00Z`,
    ends_at: `${day}T22:00:00Z`,
    timezone: "America/Chicago",
    status: "scheduled",
    details: "Prep line",
    notes: null,
    event_name: null,
    event_description: null,
    ...overrides,
  };
}

/**
 * Build the elements a page needs (with DOM calls, not HTML).
 * @param {string[]} ids
 */
function page(ids) {
  document.body.replaceChildren(
    ...ids.map((id) => {
      const element = document.createElement(id.endsWith("-week") ? "a" : "div");
      element.id = id;
      return element;
    }),
  );
}

const text = (/** @type {string} */ id) => document.getElementById(id)?.textContent;

// Braces matter: a function returned from beforeEach runs as a cleanup step afterwards,
// and mockReset() returns the mock itself, which would then be called once more.
beforeEach(() => {
  mocked.mockReset();
  // The company's departments, and a manager of Kitchen who may list its people.
  departmentsMock.mockReset();
  theirDepartments([
    { id: "d1", name: "Kitchen" },
    { id: "d2", name: "Front of House" },
  ]);
  sessionMock.mockReset();
  canMock.mockReset();
  signedIn("d1", ["schedule.view", "user.view"]);
  // The department's people: Ana (who has the test shifts) and Ben (who has none).
  peopleMock.mockReset().mockResolvedValue([
    { id: "u1", display_name: "Ana Diaz" },
    { id: "u2", display_name: "Ben Okafor" },
  ]);
});
afterEach(() => document.body.replaceChildren());

describe("My week", () => {
  beforeEach(() =>
    page(["week-range", "previous-week", "current-week", "next-week", "status", "days", "summary"]),
  );

  it("asks for my shifts of the week and shows a card for every day", async () => {
    mocked.mockResolvedValue([shiftOn("2026-10-05"), shiftOn("2026-10-07")]);

    await showMyWeek("?week=2026-10-06");

    expect(mocked.mock.calls[0][0]).toEqual({ from: "2026-10-05", to: "2026-10-11", mine: true });
    expect(document.querySelectorAll("#days .day-card")).toHaveLength(7);
    expect(document.querySelectorAll("#days .shift--none")).toHaveLength(5);
    expect(text("week-range")).toBe("Oct 5 to Oct 11");
  });

  it("adds up the hours scheduled", async () => {
    mocked.mockResolvedValue([shiftOn("2026-10-05"), shiftOn("2026-10-07")]);

    await showMyWeek("?week=2026-10-05");

    expect(text("summary")).toBe("Time scheduled: 16 hours");
    expect(document.getElementById("summary")?.hidden).toBe(false);
  });

  it("links to the weeks before and after", async () => {
    mocked.mockResolvedValue([]);

    await showMyWeek("?week=2026-10-05");

    expect(document.getElementById("previous-week")?.getAttribute("href")).toBe("?week=2026-09-28");
    expect(document.getElementById("next-week")?.getAttribute("href")).toBe("?week=2026-10-12");
  });

  it("links back to the current week and disables that link while showing it", async () => {
    mocked.mockResolvedValue([]);
    const currentMonday = mondayOf(today());

    await showMyWeek("?week=2026-10-05");

    expect(document.getElementById("current-week")?.getAttribute("href")).toBe(
      `?week=${currentMonday}`,
    );
    expect(document.getElementById("current-week")?.getAttribute("aria-disabled")).toBe(
      currentMonday === "2026-10-05" ? "true" : null,
    );

    await showMyWeek(`?week=${currentMonday}`);
    expect(document.getElementById("current-week")?.hasAttribute("href")).toBe(false);
    expect(document.getElementById("current-week")?.getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps a malicious note as text, shown only when the shift is opened", async () => {
    mocked.mockResolvedValue([shiftOn("2026-10-05", { notes: "<script>alert(1)</script>" })]);

    await showMyWeek("?week=2026-10-05");

    // The week shows the time only; the note waits for the popup.
    expect(text("days")).not.toContain("<script>");
    /** @type {HTMLButtonElement | null} */ (document.querySelector("#days button.shift"))?.click();
    const popup = document.querySelector("dialog.shift-dialog");
    expect(document.querySelector("script")).toBeNull();
    expect(popup?.textContent).toContain("<script>alert(1)</script>");
  });

  it("hides the total and explains a network failure", async () => {
    mocked.mockRejectedValue(new NetworkError(new TypeError("Failed to fetch")));

    await showMyWeek("");

    expect(text("status")).toBe("Problem: the server could not be reached");
    expect(document.getElementById("summary")?.hidden).toBe(true);
  });

  it("removes the week before when the next one cannot load", async () => {
    // Moving between weeks keeps the page; a failed week must not leave the last one on
    // screen under the new week's dates.
    mocked.mockResolvedValueOnce([shiftOn("2026-10-05")]);
    await showMyWeek("?week=2026-10-05");
    mocked.mockRejectedValueOnce(new NetworkError(new TypeError("Failed to fetch")));

    await showMyWeek("?week=2026-10-12");

    expect(text("week-range")).toBe("Oct 12 to Oct 18");
    expect(document.querySelectorAll("#days .day-card")).toHaveLength(0);
    expect(text("status")).toBe("Problem: the server could not be reached");
  });

  it("does not disguise a bug as a network problem", async () => {
    mocked.mockRejectedValue(new TypeError("a bug"));

    await expect(showMyWeek("")).rejects.toThrow("a bug");
    expect(text("status")).toBe("Problem: this page could not load");
  });
});

describe("Department week", () => {
  beforeEach(() =>
    page(["title", "week-range", "previous-week", "current-week", "next-week", "status", "days"]),
  );

  it("shows all seven days with who works each shift, open shifts marked", async () => {
    mocked.mockResolvedValue([
      shiftOn("2026-10-05"),
      shiftOn("2026-10-08", { status: "open", employee: null }),
    ]);

    await showWeek("?week=2026-10-07&department=d1");

    // Any day of the week shows that week, Monday to Sunday.
    expect(mocked.mock.calls[0][0]).toEqual({
      from: "2026-10-05",
      to: "2026-10-11",
      departmentId: "d1",
    });
    expect(document.querySelectorAll("#days .day-card")).toHaveLength(7);
    expect(document.querySelectorAll("#days .shift--open")).toHaveLength(1);
    expect(text("days")).toContain("Ana Diaz");
    expect(text("title")).toBe("Kitchen");
  });

  it("fills the calendar and the week's numbers when the page has them", async () => {
    page([
      "title",
      "week-range",
      "previous-week",
      "current-week",
      "next-week",
      "status",
      "days",
      "calendar",
      "stats",
    ]);
    mocked.mockResolvedValue([
      shiftOn("2026-10-05"),
      shiftOn("2026-10-08", { status: "open", employee: null }),
    ]);

    await showWeek("?week=2026-10-05&department=d1");

    // One block: Ana's, on Monday. The open shift is not in the calendar.
    expect(document.querySelectorAll("#calendar .week-calendar__block")).toHaveLength(1);
    expect(
      document.querySelector('#calendar .week-calendar__day[data-day="2026-10-05"] li'),
    ).not.toBeNull();
    expect(document.getElementById("stats")?.hidden).toBe(false);
    expect(document.querySelectorAll("#stats .stat")).toHaveLength(4);
  });

  it("shows the open shifts and the people without a shift under the week", async () => {
    page([
      "title",
      "week-range",
      "previous-week",
      "current-week",
      "next-week",
      "status",
      "days",
      "sections",
    ]);
    mocked.mockResolvedValue([
      shiftOn("2026-10-05"),
      shiftOn("2026-10-08", { status: "open", employee: null }),
    ]);

    await showWeek("?week=2026-10-05&department=d1");

    expect(peopleMock).toHaveBeenCalledWith("d1");
    expect(document.querySelectorAll("#sections button.open-shift")).toHaveLength(1);
    const names = [...document.querySelectorAll("#sections .people-tag")].map((t) => t.textContent);
    expect(names).toEqual(["Ben Okafor"]);
  });

  it("does not even ask for the people without user.view", async () => {
    page([
      "title",
      "week-range",
      "previous-week",
      "current-week",
      "next-week",
      "status",
      "days",
      "sections",
    ]);
    signedIn("d1", ["schedule.view"]);
    mocked.mockResolvedValue([shiftOn("2026-10-05")]);

    await showWeek("?week=2026-10-05&department=d1");

    // The week itself still shows; only that one section is missing.
    expect(peopleMock).not.toHaveBeenCalled();
    expect(text("status")).toBe("");
    expect(document.querySelectorAll("#days .day-card")).toHaveLength(7);
    expect(document.querySelector("#sections .people-tags")).toBeNull();
    expect(document.querySelector("#sections .week-section--open")).not.toBeNull();
  });

  // 403: the server refuses after all (user.view elsewhere only). 404: the people endpoint
  // does not exist yet (backend #54). Either way the week shows without that section.
  it.each([
    [403, "Forbidden"],
    [404, "Not Found"],
  ])(
    "leaves out the unscheduled list when the people request answers %i",
    async (status, title) => {
      page([
        "title",
        "week-range",
        "previous-week",
        "current-week",
        "next-week",
        "status",
        "days",
        "sections",
      ]);
      mocked.mockResolvedValue([shiftOn("2026-10-05")]);
      peopleMock.mockRejectedValue(new ApiError(status, { title }));

      await showWeek("?week=2026-10-05&department=d1");

      expect(text("status")).toBe("");
      expect(document.querySelectorAll("#days .day-card")).toHaveLength(7);
      expect(document.querySelector("#sections .people-tags")).toBeNull();
      expect(document.querySelector("#sections .week-section--open")).not.toBeNull();
    },
  );

  it("still reports any other failure of the people request", async () => {
    page([
      "title",
      "week-range",
      "previous-week",
      "current-week",
      "next-week",
      "status",
      "days",
      "sections",
    ]);
    mocked.mockResolvedValue([shiftOn("2026-10-05")]);
    peopleMock.mockRejectedValue(new ApiError(500, { title: "Internal Server Error" }));

    await showWeek("?week=2026-10-05&department=d1");

    expect(text("status")).toBe("Problem: Internal Server Error");
  });

  it("hides the week's numbers and sections when the week cannot load", async () => {
    page([
      "title",
      "week-range",
      "previous-week",
      "current-week",
      "next-week",
      "status",
      "days",
      "calendar",
      "stats",
      "sections",
    ]);
    mocked.mockRejectedValue(new NetworkError(new TypeError("Failed to fetch")));

    await showWeek("");

    expect(document.getElementById("stats")?.hidden).toBe(true);
    expect(document.getElementById("sections")?.childElementCount).toBe(0);
  });

  it("removes the week before when the next one cannot load", async () => {
    page([
      "title",
      "week-range",
      "previous-week",
      "current-week",
      "next-week",
      "status",
      "days",
      "calendar",
    ]);
    mocked.mockResolvedValueOnce([shiftOn("2026-10-05")]);
    await showWeek("?week=2026-10-05");
    mocked.mockRejectedValueOnce(new ApiError(403, { title: "Forbidden" }));

    await showWeek("?week=2026-10-12");

    expect(document.getElementById("days")?.childElementCount).toBe(0);
    expect(document.getElementById("calendar")?.childElementCount).toBe(0);
    expect(text("status")).toBe("Problem: Forbidden");
  });

  it("fills the department picker with the company's departments, the one shown selected", async () => {
    // The picker as the page has it: a wrapper holding a list.
    const picker = document.createElement("div");
    picker.id = "department-picker";
    picker.hidden = true;
    picker.append(document.createElement("select"));
    document.body.append(picker);
    mocked.mockResolvedValue([]);

    await showWeek("?week=2026-10-05&department=d2");

    expect(picker.hidden).toBe(false);
    expect(picker.querySelector("select")?.value).toBe("d2");
    expect(picker.querySelectorAll("option")).toHaveLength(2);

    // A company with one department: nothing to choose, so no picker.
    theirDepartments([{ id: "d1", name: "Kitchen" }]);
    await showWeek("?week=2026-10-05&department=d1");
    expect(picker.hidden).toBe(true);
  });

  it("links to other weeks, keeping the department", async () => {
    mocked.mockResolvedValue([]);

    await showWeek("?week=2026-10-05&department=d1");

    expect(document.getElementById("next-week")?.getAttribute("href")).toBe(
      "?week=2026-10-12&department=d1",
    );
    expect(document.getElementById("current-week")?.getAttribute("href")).toBe(
      `?week=${mondayOf(today())}&department=d1`,
    );
    expect(document.getElementById("current-week")?.hasAttribute("aria-disabled")).toBe(false);
  });

  it("shows the person's own department (from the session) when the address names none", async () => {
    signedIn("d2", ["schedule.view"]);
    mocked.mockResolvedValue([]);

    await showWeek("?week=2026-10-05");

    // One department only, so shifts of different departments are never mixed.
    expect(mocked.mock.calls[0][0]).toEqual({
      from: "2026-10-05",
      to: "2026-10-11",
      departmentId: "d2",
    });
    expect(text("title")).toBe("Front of House");
  });

  it("names a chosen department even when its week has no shifts", async () => {
    mocked.mockResolvedValue([]);

    await showWeek("?week=2026-10-05&department=d2");

    expect(mocked.mock.calls[0][0].departmentId).toBe("d2");
    expect(text("title")).toBe("Front of House");
  });

  it("says a department it does not know is unavailable, without asking for its shifts", async () => {
    mocked.mockResolvedValue([]);

    // Another company's department, a deleted one, or a typo: not in this company's list.
    await showWeek("?week=2026-10-05&department=other-company-dept");

    expect(text("title")).toBe("Department week");
    expect(text("status")).toContain(UNAVAILABLE);
    // Not mistaken for a real department with nobody scheduled (#47).
    expect(text("days")).toBe("");
    expect(text("status")).not.toContain("Nobody is scheduled");
    // No shifts request at all: there is nothing the person could see.
    expect(mocked).not.toHaveBeenCalled();
  });

  it("offers the way back to the person's own department, keeping the week", async () => {
    await showWeek("?week=2026-10-05&department=unknown");

    const link = document.querySelector("#status a");
    expect(link?.textContent).toBe("Show my department");
    expect(link?.getAttribute("href")).toBe("?week=2026-10-05");
  });

  it("gives the same answer for every unknown ID, so none is confirmed to exist", async () => {
    await showWeek("?week=2026-10-05&department=00000000-0000-0000-0000-000000000000");
    const first = text("status");
    await showWeek("?week=2026-10-05&department=not-an-id");

    expect(text("status")).toBe(first);
  });

  it("treats an empty department in the address as unavailable, not as no departments", async () => {
    // "?department=" chose a department (an empty one), unlike an address without it.
    await showWeek("?week=2026-10-05&department=");

    expect(text("status")).toContain(UNAVAILABLE);
    expect(text("status")).not.toContain("No departments yet");
    expect(document.querySelector("#status a")?.getAttribute("href")).toBe("?week=2026-10-05");
    expect(mocked).not.toHaveBeenCalled();
  });

  it("removes the week before when moving to an unavailable department", async () => {
    page([
      "title",
      "week-range",
      "previous-week",
      "current-week",
      "next-week",
      "status",
      "days",
      "stats",
      "calendar",
      "sections",
    ]);
    mocked.mockResolvedValue([shiftOn("2026-10-05")]);
    await showWeek("?week=2026-10-05&department=d1");

    await showWeek("?week=2026-10-05&department=unknown");

    expect(document.getElementById("stats")?.hidden).toBe(true);
    expect(text("calendar")).toBe("");
    expect(text("sections")).toBe("");
    expect(text("days")).toBe("");
  });

  it("opens the first of the person's departments when their home is not one of them", async () => {
    // For example a team lead whose role is for a team in Kitchen, living in another
    // department: the page opens Kitchen instead of a department they are not part of.
    signedIn("gone", ["schedule.view"]);
    mocked.mockResolvedValue([]);

    await showWeek("?week=2026-10-05");

    expect(mocked.mock.calls[0][0].departmentId).toBe("d1");
    expect(text("status")).not.toBe(UNAVAILABLE);
  });

  it("offers no link back when the person has no departments at all", async () => {
    signedIn("d1", ["schedule.view"]);
    theirDepartments([]);

    await showWeek("?week=2026-10-05");

    expect(text("status")).toBe("No departments yet.");
    expect(document.querySelector("#status a")).toBeNull();
  });

  // Found in review: a Kitchen manager switching to Front of House kept the manager tools.
  it("gives edit tools only in departments where the person may edit", async () => {
    page(["title", "week-range", "previous-week", "current-week", "next-week", "status", "days"]);
    signedIn("d1", ["schedule.view", "schedule.edit"]);
    // schedule.edit in Kitchen only.
    departmentsMock.mockImplementation(async () => [
      {
        id: "d1",
        name: "Kitchen",
        timezone: null,
        permissions: ["schedule.view", "schedule.edit"],
      },
      { id: "d2", name: "Front of House", timezone: null, permissions: ["schedule.view"] },
    ]);
    mocked.mockResolvedValue([]);
    const update = vi.fn();
    setEditor({ update });

    await showWeek("?week=2026-10-05&department=d1");
    expect(update.mock.calls.at(-1)?.[0]?.canEdit).toBe(true);
    await showWeek("?week=2026-10-05&department=d2");
    expect(update.mock.calls.at(-1)?.[0]?.canEdit).toBe(false);
  });

  it("uses the first department when the session names none", async () => {
    signedIn(null, []);
    mocked.mockResolvedValue([]);

    await showWeek("?week=2026-10-05");

    expect(mocked.mock.calls[0][0].departmentId).toBe("d1");
  });

  it("falls back to the current week for a day that does not exist", async () => {
    mocked.mockResolvedValue([]);

    // Well formed but impossible: the page shows this week instead of failing.
    await showWeek("?week=2026-99-99");

    const monday = mocked.mock.calls[0][0].from;
    expect(monday).toBe(mondayOf(today()));
    expect(document.querySelectorAll("#days .day-card")).toHaveLength(7);
  });

  it("shows an error answer's title", async () => {
    mocked.mockRejectedValue(new ApiError(403, { title: "Forbidden" }));

    await showWeek("");

    expect(text("status")).toBe("Problem: Forbidden");
  });

  it("does not disguise a bug as a network problem", async () => {
    mocked.mockRejectedValue(new TypeError("a bug"));

    await expect(showWeek("")).rejects.toThrow("a bug");
    expect(text("status")).toBe("Problem: this page could not load");
  });
});

describe("weekStats", () => {
  it("counts shifts, open shifts, open hours, and people", () => {
    const tiles = weekStats([
      shiftOn("2026-10-05"),
      shiftOn("2026-10-06"),
      shiftOn("2026-10-07", { employee: { id: "u2", display_name: "Ben Okafor" } }),
      shiftOn("2026-10-08", { status: "open", employee: null }),
      // An open overnight shift, 10:00 PM to 3:30 AM: 5.5 hours.
      shiftOn("2026-10-09", {
        status: "open",
        employee: null,
        starts_at: "2026-10-10T03:00:00Z",
        ends_at: "2026-10-10T08:30:00Z",
      }),
    ]);

    expect(tiles.map((t) => t.querySelector(".stat__label")?.textContent)).toEqual([
      "Shifts",
      "Open shifts",
      "Open hours",
      "People working",
    ]);
    // Only the open shifts' hours: 8 + 5.5, not the 24 hours people are assigned.
    expect(tiles.map((t) => t.querySelector(".stat__value")?.textContent)).toEqual([
      "5",
      "2",
      "13.5",
      "2",
    ]);
    // Open shifts and open hours need action, so those tiles stand out.
    expect(tiles[1].classList.contains("stat--attention")).toBe(true);
    expect(tiles[2].classList.contains("stat--attention")).toBe(true);
  });

  it("shows no open hours, calmly, when every shift has someone", () => {
    const tiles = weekStats([shiftOn("2026-10-05")]);

    expect(tiles[2].querySelector(".stat__value")?.textContent).toBe("0");
    expect(tiles[2].classList.contains("stat--attention")).toBe(false);
  });
});

describe("Department week: the people menu", () => {
  const MONDAY = "2026-10-05";
  const ana = { id: "u1", display_name: "Ana Diaz" };
  const ben = { id: "u2", display_name: "Ben Okafor" };

  beforeEach(() => {
    // The page's filters stay between weeks; each test starts with none.
    filters.hidden.clear();
    filters.query = "";
    page([
      "title",
      "week-range",
      "previous-week",
      "current-week",
      "next-week",
      "status",
      "days",
      "stats",
      "people-menu",
      "calendar",
    ]);
    mocked.mockResolvedValue([
      shiftOn(MONDAY, { id: "a", employee: ana }),
      shiftOn("2026-10-06", { id: "b", employee: ben }),
      shiftOn("2026-10-07", { id: "o", employee: null, status: "open" }),
    ]);
  });

  /** @param {string} name */
  const toggle = (name) =>
    /** @type {HTMLButtonElement} */ (
      [...document.querySelectorAll("#people-menu .people-menu__person")].find((b) =>
        b.textContent?.includes(name),
      )
    );
  const hiddenBlocks = () =>
    [...document.querySelectorAll("#calendar .week-calendar__block")]
      .filter((b) => /** @type {HTMLElement} */ (b).hidden)
      .map((b) => /** @type {HTMLElement} */ (b).dataset.shift);
  const tile = (/** @type {string} */ label) =>
    [...document.querySelectorAll("#stats .stat")]
      .find((t) => t.querySelector(".stat__label")?.textContent === label)
      ?.querySelector(".stat__value")?.textContent;

  it("lists the week's people beside the calendar", async () => {
    await showWeek(`?week=${MONDAY}`);
    const names = [...document.querySelectorAll("#people-menu .people-menu__name")].map(
      (n) => n.textContent,
    );
    expect(names).toEqual(["Ana Diaz", "Ben Okafor"]);
    expect(document.querySelector("#stats .stats__filter")).toBeNull();
  });

  it("hides a person's blocks, counts the tiles again, and says a filter is on", async () => {
    await showWeek(`?week=${MONDAY}`);
    expect(tile("Shifts")).toBe("3");
    toggle("Ben Okafor").click();
    expect(hiddenBlocks()).toEqual(["b"]);
    // Ben's shift is no longer counted; the open shift still is.
    expect(tile("Shifts")).toBe("2");
    expect(tile("People working")).toBe("1");
    expect(tile("Open shifts")).toBe("1");
    expect(document.querySelector("#stats .stats__filter")?.textContent).toBe(
      "Filter on: these numbers count 1 of 2 people, and every open shift.",
    );
  });

  it("sets the filters aside on the narrow layout, where the menu is not shown", async () => {
    // The day cards show everyone below 64rem, so the tiles must count everyone too
    // (review of #103); the choice itself is kept for the wide layout.
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    try {
      filters.hidden.add("u2");
      await showWeek(`?week=${MONDAY}`);
      expect(tile("Shifts")).toBe("3");
      expect(document.querySelector("#stats .stats__filter")).toBeNull();
      expect(filters.hidden.has("u2")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the choices when another week loads", async () => {
    await showWeek(`?week=${MONDAY}`);
    toggle("Ana Diaz").click();
    await showWeek("?week=2026-10-12");
    expect(toggle("Ana Diaz").getAttribute("aria-pressed")).toBe("false");
    expect(hiddenBlocks()).toEqual(["a"]);
  });

  it("empties the menu when a week cannot load", async () => {
    await showWeek(`?week=${MONDAY}`);
    mocked.mockRejectedValue(new NetworkError(new TypeError("Failed to fetch")));
    await showWeek("?week=2026-10-12");
    expect(document.getElementById("people-menu")?.childElementCount).toBe(0);
  });
});
