// Departments and teams (pages/admin-structure.html; docs/features/administration.md).
//
// Each active department, with its time zone (the company's unless set), its teams, and
// who is in each team. With org.manage: add, rename, and archive departments and teams,
// change a department's time zone, and add or remove team members. Archiving is refused
// while a department still has people or teams; the API says why, and the page shows it.
//
// Each department also shows its send-up minimum for time off with coworkers' offers
// (docs/features/coverage.md): how many days before the time off a collecting request goes
// to the managers. Its managers, and people reviewing time off company-wide, may raise it
// (never below the company's); with several managers the change waits until every other
// one confirms it on the Approvals screen, and the card says who it waits for.
//
// Display only: the API checks org.manage (and the department's managers) on every change.

import { listDepartments } from "../api/shifts.js";
import {
  addMember,
  archiveDepartment,
  archiveTeam,
  changeDepartmentSetting,
  createDepartment,
  createTeam,
  departmentSettings,
  listTeams,
  removeMember,
  renameTeam,
  updateDepartment,
} from "../api/org.js";
import { ApiError, NetworkError } from "../api/client.js";
import { listPeople } from "../api/users.js";
import {
  actionButton,
  joinNames,
  keepFocus,
  markStale,
  reportProblem,
  say,
} from "../components/admin-page.js";
import { startSignedInPage } from "../components/app-shell.js";
import { confirmChange } from "../components/confirm-dialog.js";
import { explainFormFailure, openFormDialog } from "../components/form-dialog.js";
import { PartlySaved } from "../components/modal.js";
import { el } from "../core/dom.js";
import { can, currentSession } from "../core/session.js";

/** @typedef {import("../api/org.js").Team} Team */
/** @typedef {import("../api/users.js").Person} Person */
/** @typedef {{ id: string, name: string }} Named */
/** @typedef {Named & { timezone?: string | null }} DepartmentRow */
/** @typedef {import("../api/org.js").DepartmentSetting} DepartmentSetting */

// --- Small rules, exported for the tests --------------------------------------------------

/**
 * The members of a team, by name.
 * @param {Team} team
 * @param {Person[]} people
 */
export function membersOf(team, people) {
  return people
    .filter((p) => p.team_ids.includes(team.id))
    .sort((a, b) => a.display_name.localeCompare(b.display_name));
}

/**
 * The time zones to choose from: the company's (no zone of its own), then the
 * department's current zone if the browser's list lacks it, then every zone the browser
 * knows.
 *
 * The browser's list holds only the main name of each zone ("America/New_York"), not the
 * older names the server also accepts ("US/Eastern", "UTC", "Etc/UTC"). A department
 * saved with one of those must keep it: without its own choice the select would fall back
 * to the company's zone, and saving a new name would quietly send `timezone: null` (review
 * of #93, point 2).
 * @param {string} companyZone
 * @param {string} [current] the department's zone now ("" or missing: the company's)
 */
export function zoneChoices(companyZone, current = "") {
  // Every zone this browser knows (an older browser without the list offers none).
  const known =
    typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  // The current zone, kept as a choice of its own when the list does not have it.
  const kept =
    current && !known.includes(current)
      ? [{ value: current, label: `${current.replaceAll("_", " ")} (current)` }]
      : [];
  return [
    { value: "", label: `The company's (${companyZone})` },
    ...kept,
    ...known.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") })),
  ];
}

/** "1 day", "3 days". @param {number} n */
export function daysWord(n) {
  return n === 1 ? "1 day" : `${n} days`;
}

/**
 * The send-up minimum in words, with any change still waiting for the other managers.
 * @param {DepartmentSetting} setting
 */
export function minimumText(setting) {
  const own =
    setting.department_value !== null && setting.department_value > setting.company_value
      ? `this department's own (the company's is ${daysWord(setting.company_value)})`
      : "the company's";
  const line = `Time off with coworkers' offers goes to the managers at least ${daysWord(setting.value)} before it starts: ${own}.`;
  if (!setting.pending) return line;
  const who = setting.pending.waiting_for;
  return `${line} A change to ${daysWord(setting.pending.value)} is waiting for ${who.length ? joinNames(who) : "the other managers"} to confirm.`;
}

/**
 * The values a department may choose: from the company's up to the limit.
 * @param {DepartmentSetting} setting
 */
export function minimumChoices(setting) {
  const choices = [];
  for (let n = setting.company_value; n <= setting.limit; n += 1) {
    choices.push({
      value: String(n),
      label: n === setting.company_value ? `${daysWord(n)} (the company's)` : daysWord(n),
    });
  }
  return choices;
}

/**
 * The team-member changes still to send: who to remove (a member whose box was unticked)
 * and who to add, worked out from the people as they are now. Worked out again on every
 * save, so after a save that stopped half way, saving again sends only what is left and
 * never repeats a change already made (review of #93, point 1).
 *
 * Only members the popup showed (`shown`) can be removed: someone added by an earlier try,
 * or by someone else meanwhile, has no box to untick, so is never removed by mistake.
 * @param {Team} team
 * @param {Person[]} people
 * @param {Set<string>} shown the members the popup listed, each with a box
 * @param {Set<string>} keep the members whose boxes are still ticked
 * @param {string} add the person chosen to add ("" for nobody)
 * @returns {{ remove: Person[], add: Person | null }}
 */
export function memberChanges(team, people, shown, keep, add) {
  // Members now who had a box in the popup and whose box was unticked.
  const remove = membersOf(team, people).filter((p) => shown.has(p.id) && !keep.has(p.id));
  // The person to add, unless they are in the team already (added by the last try).
  const adding = people.find((p) => p.id === add && !p.team_ids.includes(team.id)) ?? null;
  return { remove, add: adding };
}

/**
 * The member changes saved so far, in plain words ("Ana removed", "Cy added"): everyone
 * a try asked about whose membership now differs from when the popup opened, by the
 * people as the server last said. Worked out from the people, not from the answers, so it
 * adds up over every try and stays right when an answer was lost (review of #93, round 2,
 * F1).
 * @param {Team} team
 * @param {Person[]} people
 * @param {Set<string>} before who was in the team when the popup opened
 * @param {Set<string>} asked everyone a try asked to remove or add
 * @returns {string[]}
 */
export function savedChanges(team, people, before, asked) {
  return people
    .filter((p) => asked.has(p.id) && before.has(p.id) !== p.team_ids.includes(team.id))
    .sort((a, b) => a.display_name.localeCompare(b.display_name))
    .map((p) => `${p.display_name} ${before.has(p.id) ? "removed" : "added"}`);
}

// --- The page ----------------------------------------------------------------------------

/**
 * @type {{ departments: DepartmentRow[], teams: Team[], people: Person[],
 *   minimums: Map<string, DepartmentSetting> }}
 *   minimums: the send-up minimum of each department this person may manage it for
 */
const state = { departments: [], teams: [], people: [], minimums: new Map() };

/**
 * A request the API may refuse for this person (403, 404): the screen goes without it.
 * @template T
 * @param {Promise<T>} call
 * @param {T} otherwise
 * @returns {Promise<T>}
 */
async function orWithout(call, otherwise) {
  try {
    return await call;
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
      return otherwise;
    }
    throw error;
  }
}

/**
 * The send-up minimum of each department, where this person may see it.
 * @param {DepartmentRow[]} departments
 */
async function loadMinimums(departments) {
  const found = await Promise.all(
    departments.map(async (department) => {
      const settings = await orWithout(departmentSettings(department.id), []);
      const minimum = settings.find((s) => s.key === "offers_close_days");
      return /** @type {const} */ ([department.id, minimum]);
    }),
  );
  return new Map(
    found.flatMap(([id, minimum]) =>
      minimum ? [/** @type {[string, DepartmentSetting]} */ ([id, minimum])] : [],
    ),
  );
}

function companyZone() {
  return currentSession()?.company.timezone ?? "UTC";
}

export async function showStructure() {
  document
    .getElementById("add-department")
    ?.addEventListener("click", () => departmentDialog(null));
  await reload();
}

/**
 * Load everything again and draw the list.
 *
 * On success the status line says `done` (what was just saved), or nothing at all on the
 * first load, which also clears the page's "Loading…" (review of #93, point 8). On failure
 * the change in `done` was still saved: the line says so, and the old list's buttons are
 * turned off because they act on what may no longer be true (point 4).
 * @param {string} [done] what was just saved
 */
async function reload(done = "") {
  try {
    // The three lists at once: departments, their teams, and the people in the teams.
    // Managers without org.manage reach this screen for the minimum: whatever the API
    // refuses them is left out, and the page shows the rest.
    const [departments, teams, people] = await Promise.all([
      listDepartments(),
      orWithout(listTeams(), []),
      orWithout(listPeople(), []),
    ]);
    const minimums = await loadMinimums(departments);
    Object.assign(state, { departments, teams, people, minimums });
  } catch (error) {
    markStale("department-list");
    reportProblem(error, done);
    return;
  }
  // Drawn so keyboard focus comes back to the button that opened the popup (point 7).
  keepFocus(draw);
  say(done);
}

function draw() {
  const list = document.getElementById("department-list");
  if (!list) return;
  const manage = can("org.manage");
  list.replaceChildren(
    ...[...state.departments]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((department) => {
        const teams = state.teams
          .filter((t) => t.department_id === department.id && !t.archived)
          .sort((a, b) => a.name.localeCompare(b.name));
        /** @type {HTMLElement[]} */
        const buttons = [];
        if (manage) {
          // Each button has a key, so focus can come back to it after the list is drawn
          // again (keepFocus).
          buttons.push(
            actionButton("Change", () => departmentDialog(department), {
              ariaLabel: `Change ${department.name}`,
              key: `department-change:${department.id}`,
            }),
            actionButton("Add a team", () => teamDialog(department.id, null), {
              ariaLabel: `Add a team to ${department.name}`,
              key: `department-add-team:${department.id}`,
            }),
            actionButton("Archive", () => archive("department", department), {
              className: "button button--danger-outline",
              ariaLabel: `Archive ${department.name}`,
              key: `department-archive:${department.id}`,
            }),
          );
        }
        const zone = department.timezone;
        const minimum = state.minimums.get(department.id);
        return el("li", { className: "request-card" }, [
          el("h2", { className: "role-card__name", text: department.name }),
          el("p", {
            className: "muted",
            text: `Time zone: ${zone ? zone.replaceAll("_", " ") : `the company's (${companyZone()})`}`,
          }),
          el("div", { className: "person-actions" }, buttons),
          ...(minimum ? minimumSection(department, minimum) : []),
          el("h3", { text: "Teams" }),
          teams.length
            ? el(
                "ul",
                { className: "person-rows" },
                teams.map((team) => teamRow(team, manage)),
              )
            : el("p", { className: "muted", text: "No teams." }),
        ]);
      }),
  );
}

/**
 * The send-up minimum on a department's card, with its Change button (none while a
 * change already waits: the API would answer 409).
 * @param {DepartmentRow} department
 * @param {DepartmentSetting} minimum
 * @returns {HTMLElement[]}
 */
function minimumSection(department, minimum) {
  return [
    el("h3", { text: "Swaps and coverage" }),
    el("p", { className: "muted", text: minimumText(minimum) }),
    ...(minimum.pending || minimum.company_value >= minimum.limit
      ? []
      : [
          el("div", { className: "person-actions" }, [
            actionButton("Change minimum", () => minimumDialog(department, minimum), {
              ariaLabel: `Change the send-up minimum of ${department.name}`,
            }),
          ]),
        ]),
  ];
}

/**
 * Ask for the new minimum, send it, and say what happened: in force now, or waiting for
 * the other managers (202).
 * @param {DepartmentRow} department
 * @param {DepartmentSetting} minimum
 */
async function minimumDialog(department, minimum) {
  const changed = await openFormDialog({
    title: `Send-up minimum for ${department.name}`,
    lead: "Time off with coworkers' offers goes to the managers at least this many days before it starts. Never fewer than the company's.",
    submitLabel: "Save",
    fields: [
      {
        name: "value",
        label: "Days before",
        type: "select",
        value: String(minimum.value),
        options: minimumChoices(minimum),
      },
    ],
    run: (values) => changeDepartmentSetting(department.id, minimum.key, Number(values.value)),
  });
  if (!changed) return;
  say(
    changed.approval_request_id
      ? `${department.name}: the change waits for the department's other managers to confirm it on the Approvals screen.`
      : `${department.name}: time off with coworkers' offers now goes up at least ${daysWord(changed.value ?? minimum.value)} before.`,
  );
  await reload();
}

/**
 * One team: its members, and (with org.manage) its buttons.
 * @param {Team} team
 * @param {boolean} manage
 */
function teamRow(team, manage) {
  const members = membersOf(team, state.people);
  const names = members.map((p) => p.display_name).join(", ") || "Nobody yet";
  const children = [
    el("div", { className: "person-row__text" }, [
      el("strong", { text: team.name }),
      el("span", { className: "muted", text: ` · ${names}` }),
    ]),
  ];
  if (manage) {
    children.push(
      el("div", { className: "person-actions" }, [
        actionButton("Members", () => membersDialog(team), {
          className: "button button--small",
          ariaLabel: `Members of ${team.name}`,
          key: `team-members:${team.id}`,
        }),
        actionButton("Rename", () => teamDialog(team.department_id, team), {
          className: "button button--small",
          ariaLabel: `Rename ${team.name}`,
          key: `team-rename:${team.id}`,
        }),
        actionButton("Archive", () => archive("team", team), {
          className: "button button--small",
          ariaLabel: `Archive ${team.name}`,
          key: `team-archive:${team.id}`,
        }),
      ]),
    );
  }
  return el("li", { className: "person-row" }, children);
}

/** @param {DepartmentRow | null} department null: a new one */
async function departmentDialog(department) {
  const current = department?.timezone ?? "";
  const saved = await openFormDialog({
    title: department ? `Change ${department.name}` : "Add a department",
    submitLabel: department ? "Save" : "Add",
    fields: [
      { name: "name", label: "Name", type: "text", value: department?.name ?? "", required: true },
      {
        name: "timezone",
        label: "Time zone",
        type: "select",
        value: current,
        hint: "Shift times in this department are shown in this zone.",
        // The current zone is always one of the choices, so it stays selected (point 2).
        options: zoneChoices(companyZone(), current),
      },
    ],
    run: (values) => {
      const timezone = values.timezone || null;
      if (!department) return createDepartment({ name: values.name, timezone });
      // Only what changed is sent: an unchanged time zone is not sent at all.
      /** @type {{ name?: string, timezone?: string | null }} */
      const changes = {};
      if (values.name !== department.name) changes.name = values.name;
      if (values.timezone !== current) changes.timezone = timezone;
      return updateDepartment(department.id, changes);
    },
  });
  if (!saved) return;
  await reload(`${saved.name} saved.`);
}

/**
 * @param {string} departmentId
 * @param {Team | null} team null: a new one
 */
async function teamDialog(departmentId, team) {
  const saved = await openFormDialog({
    title: team ? `Rename ${team.name}` : "Add a team",
    submitLabel: team ? "Save" : "Add",
    fields: [
      { name: "name", label: "Name", type: "text", value: team?.name ?? "", required: true },
    ],
    run: (values) =>
      team ? renameTeam(team.id, values.name) : createTeam(departmentId, values.name),
  });
  if (!saved) return;
  await reload(`${saved.name} saved.`);
}

/**
 * Add someone to a team, or remove members.
 *
 * Each change is its own request, so a save can stop half way: Ana removed, then adding
 * Ben refused. Worse, a request can reach the server and be saved while its answer is
 * lost (the connection drops): the page then cannot know from the answers alone what was
 * saved, and sending the same change again gets 404 (removed already) or 409 (added
 * already). So the answers are not trusted after a failure (review of #93, round 2, F1):
 *   - every change that worked is written into the page's own list of people at once;
 *   - after ANY failure the people are read again from the server (checkWithServer), and
 *     what is left to do is worked out from that (memberChanges). If nothing is left, the
 *     save in fact worked, and the popup closes as after a normal save;
 *   - if that check fails too, nothing is sent blindly: the next Save checks first, and
 *     sends only once it knows what is already done;
 *   - what was saved is worked out from the people as the server last said, against the
 *     members when the popup opened (savedChanges), so it adds up across tries instead of
 *     showing only the last try's changes;
 *   - once the popup closes after any try, saved or not, the list is loaded again, so it
 *     (and the popup, opened again) shows the members as they are.
 * @param {Team} team
 */
async function membersDialog(team) {
  const members = membersOf(team, state.people);
  const others = state.people
    .filter((p) => p.status !== "deactivated" && !p.team_ids.includes(team.id))
    .sort((a, b) => a.display_name.localeCompare(b.display_name));
  // Who was in the team when the popup opened, to tell what has changed since.
  const before = new Set(members.map((p) => p.id));
  /** @type {Set<string>} everyone a try asked to remove or add */
  const asked = new Set();
  // True when a failure could not be checked: the next Save checks before sending.
  let unchecked = false;
  // True once any try was made: the list is loaded again when the popup closes.
  let tried = false;

  /**
   * Read the people again from the server and use that from now on. Answers true when
   * it worked; false when even this failed (the server could not be reached).
   */
  const checkWithServer = async () => {
    try {
      state.people = await listPeople();
      return true;
    } catch (error) {
      if (error instanceof ApiError || error instanceof NetworkError) return false;
      throw error; // a bug in our own code: to the console
    }
  };

  const done = await openFormDialog({
    title: `Members of ${team.name}`,
    submitLabel: "Save",
    fields: [
      {
        name: "add",
        label: "Add",
        type: "select",
        options: [
          { value: "", label: "Nobody" },
          ...others.map((p) => ({ value: p.id, label: p.display_name })),
        ],
      },
      {
        name: "keep",
        label: "Members (untick to remove)",
        type: "checks",
        value: members
          .map((p) => p.id)
          .sort()
          .join(" "),
        options: members.map((p) => ({ value: p.id, label: p.display_name })),
        shown: () => members.length > 0,
      },
    ],
    run: async (values) => {
      tried = true;
      const keep = new Set(values.keep?.split(" ").filter(Boolean));
      // Step 1: the last failure could not be checked, so check now, before sending
      // anything. If the server still cannot be reached, send nothing: a change may
      // already be saved, and sending it again would be refused.
      if (unchecked) {
        if (!(await checkWithServer())) {
          throw new PartlySaved(
            "The server still cannot be reached, so nothing was sent: some changes may already be saved. Try again in a moment, or close this and reload the page.",
          );
        }
        unchecked = false;
      }
      // Step 2: what is left to do, from the people as they are now.
      const changes = memberChanges(team, state.people, before, keep, values.add);
      try {
        // Step 3: one request per change. After each one that worked, the person's teams
        // are updated here too, so a later try does not send it again.
        for (const member of changes.remove) {
          asked.add(member.id);
          await removeMember(team.id, member.id);
          member.team_ids = member.team_ids.filter((id) => id !== team.id);
        }
        if (changes.add) {
          asked.add(changes.add.id);
          await addMember(team.id, changes.add.id);
          changes.add.team_ids = [...changes.add.team_ids, team.id];
        }
      } catch (error) {
        // Step 4: a request failed. Why, in plain words; a lost connection gets its own
        // words, since the server is asked next what was saved.
        const reason =
          error instanceof NetworkError
            ? "The connection failed part way."
            : explainFormFailure(error, []);
        if (reason === null) throw error; // a bug in our own code: to the console
        // Step 5: ask the server what is saved now, whatever the answers said.
        const checked = await checkWithServer();
        unchecked = !checked;
        const left = memberChanges(team, state.people, before, keep, values.add);
        // Everything is in fact saved (the answers were lost on the way back): done.
        if (checked && left.remove.length === 0 && !left.add) return true;
        // Step 6: say what is saved so far, over every try, then why the rest is not.
        const saved = savedChanges(team, state.people, before, asked);
        const already = saved.length ? `Already saved: ${joinNames(saved)}. ` : "";
        const next = checked
          ? "Save tries only what is left."
          : "The server could not be reached to check what was saved, so Save checks first and sends nothing that is already done.";
        throw new PartlySaved(`${already}${reason} ${next}`);
      }
      return true;
    },
  });
  // Load the list again after any try, even one closed with "Go back": what was saved
  // may differ from what the page last showed.
  if (!done && !tried) return;
  const saved = savedChanges(team, state.people, before, asked);
  await reload(saved.length ? `${team.name}: ${joinNames(saved)}.` : "");
}

/**
 * @param {"department" | "team"} what
 * @param {Named} item
 */
async function archive(what, item) {
  const done = await confirmChange({
    title: `Archive ${item.name}?`,
    message:
      what === "department"
        ? "It disappears from the lists. Its past shifts are kept. A department with people or teams cannot be archived."
        : "It disappears from the lists, and its members are no longer in it.",
    confirmLabel: "Archive",
    run: () => (what === "department" ? archiveDepartment(item.id) : archiveTeam(item.id)),
  });
  if (!done) return;
  await reload(`${item.name} archived.`);
}

// Load the session first (signed-out visitors go to the sign-in page), then the page.
if (document.getElementById("department-list")) {
  startSignedInPage(() => showStructure());
}
