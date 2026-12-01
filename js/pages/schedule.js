// Department week: everyone's shifts for one week, with open shifts highlighted
// (frontend docs, features/schedules.md). It is laid out for planning: tiles with the
// week's numbers at the top, then, on a laptop, a week calendar with the days across, the
// hours down the side, and each shift drawn as a block in its person's colour
// (js/components/week-calendar.js), with the open shifts in their own section under it.
// Phones see a card per day instead, open shifts included (js/components/day-list.js);
// css/pages/schedule.css shows one or the other. Last comes the list of the department's
// people without a shift that week (js/components/week-sections.js), for people allowed to
// list them.
//
// The address says which week and department to show, so a week can be bookmarked or
// shared: schedule.html?week=2026-10-05&department=<id>. Without a week it shows the
// current one. Without a department it shows the person's own (home) department, from the
// loaded session, so shifts of different departments are never mixed on one page; if the
// session names none, it shows the first department of the company. When the company has
// more than one department, a picker in the heading switches between them
// (js/components/department-picker.js).
//
// Beside the calendar, the people menu (js/components/people-menu.js, #83) shows or hides
// people's shifts and searches by name. Its choices stay while the page is open, also
// across weeks and departments (by employee ID), and are not saved between visits.

import { ApiError, NetworkError } from "../api/client.js";
import { listDepartmentPeople, listShifts, myDepartments } from "../api/shifts.js";
import { startSignedInPage } from "../components/app-shell.js";
import { dayCard, groupByDay } from "../components/day-list.js";
import { followDepartmentPicker, showDepartmentPicker } from "../components/department-picker.js";
import { isShown, noFilters, peopleMenu, peopleOf } from "../components/people-menu.js";
import { weekEditor } from "../components/week-editor.js";
import { weekStats } from "../components/week-stats.js";
import {
  followNow,
  openAtFirstShift,
  showPeople,
  weekCalendar,
} from "../components/week-calendar.js";
import { followWeekLinks } from "../components/week-nav.js";
import { openShiftsSection, unscheduledSection } from "../components/week-sections.js";
import { el, setText } from "../core/dom.js";
import { currentSession } from "../core/session.js";
import { addDays, formatWeekRange } from "../core/time.js";
import { requestedMonday, today, weekLink } from "../core/week.js";

// The tiles' numbers live in components/week-stats.js (the home screen shows some of them
// too); exported here as well, so the page's tests keep their import.
export { weekStats };

/** The heading when the department's name is not known (e.g. an ID from an old link). */
const DEFAULT_TITLE = "Department week";

/** What the page says about a department it cannot show (#47). The same words for every
 * reason, so they never reveal whether the department exists in another company. */
export const UNAVAILABLE =
  "This department is unavailable. It may not exist, or you may not have access to it.";

/**
 * Say that the department cannot be shown and, when the address chose it, offer a way
 * back to the person's own department (the same week, without the department).
 * @param {HTMLElement} status
 * @param {URLSearchParams} params the address's parameters
 * @param {string} monday the week shown, "YYYY-MM-DD"
 */
function showUnavailable(status, params, monday) {
  const message = el("span", { className: "error", text: UNAVAILABLE });
  if (!params.has("department")) {
    // The person's own department is the missing one: there is nowhere better to send them.
    status.replaceChildren(message);
    return;
  }
  // weekLink builds the address with URLSearchParams, so the link can only ever carry a
  // week and the remaining settings, never a script or another site.
  const others = new URLSearchParams(params);
  others.delete("department");
  status.replaceChildren(
    message,
    " ",
    el("a", { text: "Show my department", attrs: { href: weekLink(monday, 0, others) } }),
  );
}

/**
 * What the people menu has chosen (who is switched off, and the search). One for the
 * page, so it stays when another week or department loads. Exported for the tests.
 */
export const filters = noFilters();

/**
 * The layout with the calendar and the people menu, the same width as in
 * css/pages/schedule.css. Narrower, the day cards show every shift and the menu is not on
 * the page, so the filters are set aside there (filtering on phones is a later slice):
 * the tiles count everyone, and nothing is hidden from edit mode. The choices are kept
 * for when the window is wide again (review of #103).
 */
const WIDE_LAYOUT = "(width >= 64rem)";

/** The filters that apply now: the menu's on the wide layout, none on the narrow one.
 * Without matchMedia (the unit tests) the page counts as wide. */
function activeFilters() {
  return (window.matchMedia?.(WIDE_LAYOUT).matches ?? true) ? filters : noFilters();
}

/**
 * Apply the filters to the week on screen again: set by showWeek once a week is shown,
 * null while none is. Called when the layout changes between narrow and wide.
 * @type {(() => void) | null}
 */
let refilter = null;

/**
 * The tiles at the top, for the shifts the people menu shows: open shifts always count
 * (they belong to nobody), assigned ones only if their person is shown. While some people
 * are hidden, a line under the tiles says so, so the numbers are never mistaken for the
 * whole week's.
 * @param {HTMLElement} stats
 * @param {import("../api/shifts.js").Shift[]} shifts the week's shifts
 */
function showStats(stats, shifts) {
  const active = activeFilters();
  const people = peopleOf(shifts);
  const shownPeople = people.filter((person) => isShown(active, person));
  const visible = shifts.filter(
    (shift) =>
      !shift.employee ||
      isShown(active, { id: shift.employee.id, name: shift.employee.display_name }),
  );
  const note =
    shownPeople.length < people.length
      ? [
          el("p", {
            className: "stats__filter",
            text: `Filter on: these numbers count ${shownPeople.length} of ${people.length} people, and every open shift.`,
          }),
        ]
      : [];
  stats.replaceChildren(...weekStats(visible), ...note);
}

/**
 * Edit mode (js/components/week-editor.js), set up once the session has loaded; null
 * before that, and in the tests that call showWeek directly.
 * unselect is optional only so the tests' stand-in editors (setEditor) need not have it.
 * @type {{ update: (context: import("../components/week-editor.js").WeekContext | null) => void, unselect?: (ids: Iterable<string>) => void } | null}
 */
let editor = null;

/**
 * For the tests: put a stand-in editor in place, to see what each week tells it (for
 * example whether the person may edit in that department).
 * @param {{ update: (context: import("../components/week-editor.js").WeekContext | null) => void, unselect?: (ids: Iterable<string>) => void } | null} next
 */
export function setEditor(next) {
  editor = next;
}

/**
 * The department's people, or null when the page should leave out the "Unscheduled
 * employees" section: seeing the week's shifts does not need the right to list people.
 * - Without user.view in the session, nothing is asked at all (no request bound to fail).
 * - 403: the server says no after all (for example, user.view in another department only).
 * - 404: the people endpoint does not exist yet (backend #54, after the midterm).
 * Any other failure is a real problem and is thrown on, like a failed shifts request.
 * @param {string} departmentId
 * @param {string[]} permissions what the person may do in this department
 * @returns {Promise<import("../api/shifts.js").EmployeeRef[] | null>}
 */
async function peopleOrNull(departmentId, permissions) {
  // Only where they may see people: user.view in this department, not just somewhere.
  if (!permissions.includes("user.view")) return null;
  try {
    return await listDepartmentPeople(departmentId);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return null;
    throw error;
  }
}

/**
 * Load one department's week and show it, with links to the weeks before and after.
 * Exported for the tests; the page calls it when it loads and for each week chosen with
 * Previous, Next, Back, or Forward (below).
 * @param {string} search the address's query string, e.g. "?week=2026-10-05"
 */
export async function showWeek(search) {
  const title = document.getElementById("title");
  const range = document.getElementById("week-range");
  const previous = document.getElementById("previous-week");
  const current = document.getElementById("current-week");
  const next = document.getElementById("next-week");
  const status = document.getElementById("status");
  const week = document.getElementById("days");
  if (!title || !range || !previous || !current || !next || !status || !week) return;
  // The tiles, the calendar, the department picker, and the sections are optional, so a
  // page (or a test) without them still works.
  const stats = document.getElementById("stats");
  const calendarCard = document.getElementById("calendar");
  const picker = document.getElementById("department-picker");
  const sections = document.getElementById("sections");
  const menuSlot = document.getElementById("people-menu");

  // Everything that reads the address or the server is inside try, so a bad address or a
  // failed request shows a message instead of leaving the page on "Loading".
  try {
    // While a week loads, edit mode has no week to change: its buttons wait (and stay off
    // if this week cannot be shown).
    editor?.update(null);
    refilter = null;

    // Which week, from the address (an impossible ?week= falls back to the current week),
    // and the links to other weeks (they keep the department).
    const params = new URLSearchParams(search);
    const todayKey = today();
    const monday = requestedMonday(params, todayKey);
    const currentMonday = requestedMonday(new URLSearchParams(), todayKey);
    setText(range, formatWeekRange(monday));
    previous.setAttribute("href", weekLink(monday, -1, params));
    if (monday === currentMonday) {
      current.removeAttribute("href");
      current.setAttribute("aria-disabled", "true");
    } else {
      current.setAttribute("href", weekLink(currentMonday, 0, params));
      current.removeAttribute("aria-disabled");
    }
    next.setAttribute("href", weekLink(monday, 1, params));

    // Which department: the one in the address, else the person's own home (when it is
    // one of theirs), else the first of theirs. Only the departments where the person
    // holds a role are offered (found in review): a Kitchen manager no longer sees Front
    // of House in the picker. The address is only a choice of what to look at: a
    // department not in the list gets the "not available" message below, and the API
    // still filters every shift to what the person may see.
    const departments = await myDepartments();
    const home = currentSession()?.user.department_id;
    const departmentId =
      params.get("department") ??
      departments.find((d) => d.id === home)?.id ??
      departments[0]?.id ??
      null;

    // Name the department in the heading from the departments list, not from the shifts,
    // so a week with no shifts is still named.
    const department = departments.find((d) => d.id === departmentId);
    setText(title, department?.name ?? DEFAULT_TITLE);
    // The picker lists the same departments, with this one selected (hidden when there is
    // only one).
    if (picker) showDepartmentPicker(picker, departments, departmentId);

    // No department at all (a company without departments yet): nothing to show.
    // Only null means that. An address with an empty "?department=" gives "" here (`??`
    // keeps it, since it is not null), and an empty ID is just another unknown department,
    // so it gets the unavailable message below instead of "No departments yet".
    if (departmentId === null) {
      setText(status, "No departments yet.");
      week.replaceChildren();
      calendarCard?.replaceChildren();
      menuSlot?.replaceChildren();
      sections?.replaceChildren();
      if (stats) stats.hidden = true;
      return;
    }

    // A department that is not in the company's list (#47): an ID of another company, a
    // department that no longer exists, or a mistyped address. Without this check the page
    // would ask for its shifts, get an empty list (the server filters out everything the
    // person may not see), and say "Nobody is scheduled this week", which looks like a
    // real, empty department. Instead the page says it cannot show it.
    //
    // All three cases get the same words on purpose. Saying "this belongs to another
    // company" would confirm that the ID exists somewhere, which is exactly what company
    // isolation must not reveal (threat model: cross-company access). The departments
    // list only ever holds the person's own company, so nothing here can leak another
    // company's names either.
    if (!department) {
      showUnavailable(status, params, monday);
      week.replaceChildren();
      calendarCard?.replaceChildren();
      menuSlot?.replaceChildren();
      sections?.replaceChildren();
      if (stats) stats.hidden = true;
      return;
    }

    // The seven days of the week, Monday to Sunday, for that one department, and its
    // people (for the unscheduled list). The two requests do not depend on each other,
    // so they run at the same time.
    const [shifts, people] = await Promise.all([
      listShifts({ from: monday, to: addDays(monday, 6), departmentId }),
      sections ? peopleOrNull(departmentId, department.permissions) : null,
    ]);

    // A card for all seven days, even empty ones, with who works each shift.
    setText(status, "");
    const grouped = groupByDay(shifts);
    const keys = Array.from({ length: 7 }, (_, offset) => addDays(monday, offset));
    week.replaceChildren(
      ...keys.map((key) =>
        dayCard(key, grouped.get(key) ?? [], { showEmployee: true, today: todayKey }),
      ),
    );

    // The same shifts as a calendar, for wide screens. It can only scroll to the week's
    // first shift once it is on the page and has a size. The red "now" line follows the
    // workplace's clock, like the blocks: the zone of the department's shifts (they all
    // share it), else the company's, else the viewer's own.
    if (calendarCard) {
      const calendar = weekCalendar(keys, shifts, { today: todayKey });

      // The people menu on its left. Each change shows the chosen people's blocks, counts
      // the tiles again, and unselects in edit mode the shifts it hid, so Make open or
      // Cancel never changes a shift that is off the screen (review of #103). The choices
      // from earlier weeks apply straight away. It is put on the page first, so the
      // calendar arrives in its final place, next to it.
      if (menuSlot) {
        const names = new Map(peopleOf(shifts).map((person) => [person.id, person.name]));
        const apply = () => {
          const active = activeFilters();
          /** @param {string} id */
          const shown = (id) => isShown(active, { id, name: names.get(id) ?? "" });
          showPeople(calendar, shown);
          if (stats) showStats(stats, shifts);
          editor?.unselect?.(
            shifts
              .filter((shift) => shift.employee && !shown(shift.employee.id))
              .map((shift) => shift.id),
          );
        };
        menuSlot.replaceChildren(peopleMenu(peopleOf(shifts), filters, apply));
        apply();
        refilter = apply;
      }

      calendarCard.replaceChildren(calendar);
      openAtFirstShift(calendar);
      const zone =
        shifts.find((shift) => shift.timezone)?.timezone ??
        currentSession()?.company.timezone ??
        Intl.DateTimeFormat().resolvedOptions().timeZone;
      followNow(calendar, zone);
    }

    // Under it, the open shifts (wide screens; phones have them in the day cards) and the
    // people without a shift, when the person may see the department's people.
    sections?.replaceChildren(
      openShiftsSection(shifts),
      ...(people ? [unscheduledSection(people, shifts)] : []),
    );

    // The week's numbers at the top.
    if (stats) {
      showStats(stats, shifts);
      stats.hidden = false;
    }

    // Edit mode works on exactly this week and department.
    // The tools follow what the person may do in THIS department: a manager of another
    // department, or an employee here, gets no edit buttons (the API refuses anyway).
    editor?.update({
      departmentId,
      monday,
      days: keys,
      shifts,
      people,
      today: todayKey,
      canEdit: department.permissions.includes("schedule.edit"),
    });
  } catch (error) {
    // The two failures a page expects get a plain-language message. Whatever week is still
    // on screen (the one before, when moving between weeks) is not this week's, so the
    // tiles, the calendar, the day cards, and the sections all go.
    if (stats) stats.hidden = true;
    refilter = null;
    week.replaceChildren();
    calendarCard?.replaceChildren();
    menuSlot?.replaceChildren();
    sections?.replaceChildren();
    if (error instanceof ApiError || error instanceof NetworkError) {
      const message = error instanceof ApiError ? error.title : "the server could not be reached";
      status.replaceChildren(el("span", { className: "error", text: `Problem: ${message}` }));
      return;
    }
    // Anything else is a bug in our own code: say something went wrong, and throw it on.
    status.replaceChildren(
      el("span", { className: "error", text: "Problem: this page could not load" }),
    );
    throw error;
  }
}

// Once the session has loaded (signed-out visitors go to the sign-in page instead), show
// the week the address asks for. Other weeks then load in place (components/week-nav.js).
startSignedInPage(() => {
  const load = followWeekLinks(showWeek);
  // Choosing another department loads it through the same queue as the week links.
  followDepartmentPicker(load);
  // After a saved change, edit mode loads the week again through the same queue as the
  // week links, so a reload and a week change never race each other.
  editor = weekEditor({ reload: () => load(window.location.search) });
  // Between the narrow and the wide layout the filters are set aside or apply again, so
  // the tiles and the selection follow the layout on screen.
  window.matchMedia?.(WIDE_LAYOUT).addEventListener("change", () => refilter?.());
  return showWeek(window.location.search);
});
