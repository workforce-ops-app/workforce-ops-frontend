// The coworker's card on the home screen (docs/features/coverage.md): a time-off request
// still collecting offers, with each shift the person could take, their own answer so far,
// and the buttons to cover it, swap it for one of their own shifts, or decline, and to
// change that answer later.
//
// Only the builders live here; js/pages/my-shifts.js loads the data. Every name and API
// message goes on the page as text with el(), never as HTML (threat T5). The card never
// shows why the time off was asked for: that may be medical or personal, so the API does
// not send the reason to coworkers at all (threat I10), and the card has no place for it. The API
// checks every rule again (who may offer, overlaps, the swap shift), and a refusal (409)
// is shown in place, under the shift it is about.

import { ApiError, NetworkError } from "../api/client.js";
import { answerOffer } from "../api/time-off.js";
import { el, setText } from "../core/dom.js";
import { answerText, dayRange, shiftWhen } from "../core/time-off-words.js";

/** @typedef {import("../api/time-off.js").Offerable} Offerable */
/** @typedef {import("../api/time-off.js").AffectedShift} AffectedShift */
/** @typedef {import("../api/shifts.js").Shift} Shift */

/**
 * The coworker's own shifts they could give for a swap of this shift: scheduled, not
 * started, in the same department, and not overlapping the requested days at all (the
 * API's rule in offers.offer_problem; the API also checks the person asking could work it).
 * @param {AffectedShift} wanted the requested shift
 * @param {Shift[]} mine the coworker's own shifts
 * @param {{ days_start: string, days_end: string }} days where the requested days begin and
 *   end, in the employee's workplace zone, as the API sends them on the card
 * @param {Date} now
 */
export function swapChoices(wanted, mine, days, now) {
  // The requested days as two moments, so the check is the same in every browser zone.
  const daysStart = new Date(days.days_start);
  const daysEnd = new Date(days.days_end);
  return mine.filter((shift) => {
    // Step 1: only a scheduled shift still to come, in the same department.
    if (shift.status !== "scheduled" || new Date(shift.starts_at) <= now) return false;
    if (shift.department.id !== wanted.department_id) return false;
    // Step 2: outside the time off, the way the API checks it (review of #113): the whole
    // shift, start to end, must stay clear of the requested days. Checking only the day it
    // starts on let a night shift running into the first day through, and read the days
    // in the wrong zone when the employee's workplace is not the company's.
    return !(new Date(shift.starts_at) < daysEnd && new Date(shift.ends_at) > daysStart);
  });
}

/**
 * What a failed answer says, in place: the API's own words for a refusal.
 * @param {unknown} error
 */
function problemText(error) {
  if (error instanceof ApiError) return error.detail || error.title;
  if (error instanceof NetworkError) return "The server could not be reached.";
  throw error; // a bug, not a refusal: let it show
}

/**
 * One coworker's card.
 * @param {Offerable} item
 * @param {{ zone: string, myShifts: Shift[], now: Date, onChange: () => Promise<void> }} options
 *   zone: the workplace's time zone; myShifts: the person's own upcoming shifts (for swaps);
 *   onChange: reload the cards after an answer
 * @returns {HTMLElement}
 */
export function offerCard(item, options) {
  const { request } = item;
  return el("li", { className: "offer-card" }, [
    el("p", {
      className: "offer-card__title",
      text: `${request.employee_name} asked for time off: ${dayRange(request.first_day, request.last_day)}`,
    }),
    el(
      "ul",
      { className: "offer-card__shifts" },
      item.shifts.map((shift) => shiftRow(item, shift, options)),
    ),
  ]);
}

/**
 * One shift of the request: when it is, then either the person's answer with Change, or
 * the three choices (issue #135).
 *
 * The row has two looks. With no answer yet, or after Change, it shows Cover, Swap, and
 * Decline; Swap opens the person's own shifts to give, with Submit next to them. With an
 * answer, it shows the answer ("You offered to cover.") and Change, and the three buttons
 * go away. Change only shows the choices again: the answer stays until a new one replaces
 * it (a PUT replaces the earlier answer, backend coverage.md). The card is only listed
 * while the request is with coworkers, so Change ends when the employee sends it up or
 * offers close, as Take back did.
 * @param {Offerable} item
 * @param {AffectedShift} shift
 * @param {{ zone: string, myShifts: Shift[], now: Date, onChange: () => Promise<void> }} options
 */
function shiftRow(item, shift, options) {
  const requestId = item.request.id;
  const mine = item.answers.find((offer) => offer.shift_id === shift.id);
  const problem = el("p", { className: "form__message", attrs: { role: "alert" } });
  problem.hidden = true;
  // Where the answer or the buttons go; redrawn when Change or Swap is pressed.
  const actions = el("div", { className: "offer-card__actions" });
  const row = el("li", { className: "offer-card__shift" }, [
    el("p", { className: "offer-card__when", text: shiftWhen(shift, options.zone) }),
    actions,
    problem,
  ]);

  /**
   * Send one answer, then reload the cards; a refusal shows under this shift.
   * @param {() => Promise<unknown>} call
   */
  async function send(call) {
    problem.hidden = true;
    try {
      await call();
      await options.onChange();
    } catch (error) {
      setText(problem, problemText(error));
      problem.hidden = false;
    }
  }

  /**
   * A button that runs `onClick`.
   * @param {string} text
   * @param {() => void} onClick
   * @param {string} [className]
   * @param {string} [ariaLabel]
   */
  const button = (text, onClick, className = "button", ariaLabel) => {
    const made = el("button", {
      className,
      text,
      attrs: { type: "button", ...(ariaLabel ? { "aria-label": ariaLabel } : {}) },
    });
    made.addEventListener("click", onClick);
    return made;
  };

  // The person's own shifts they could give for this one (the API checks again).
  const choices = swapChoices(shift, options.myShifts, item, options.now);
  const when = shiftWhen(shift, options.zone);

  /** Look 1: the answer so far, and Change. */
  function drawAnswer() {
    if (!mine) return;
    actions.replaceChildren(
      el("p", {
        className: "offer-card__answer",
        text: `${answerText(mine, options.zone, true)}.`,
      }),
      el("div", { className: "offer-card__buttons" }, [
        button("Change", () => drawChoices(false), "button", `Change your answer for ${when}`),
      ]),
    );
  }

  /**
   * Look 2: Cover, Swap, Decline; with `swapping`, the swap menu and Submit under them.
   * @param {boolean} swapping
   */
  function drawChoices(swapping) {
    problem.hidden = true;
    const children = [
      // After Change, the answer still in force stays in sight until a new one replaces it.
      el("p", {
        className: "muted",
        text: mine
          ? `Your answer now: ${answerText(mine, options.zone, true)}.`
          : "You have not answered.",
      }),
      el("div", { className: "offer-card__buttons" }, [
        button(
          "Cover",
          () => send(() => answerOffer(requestId, shift.id, "cover")),
          "button button--primary",
        ),
        button("Swap", () => drawChoices(true)),
        button("Decline", () => send(() => answerOffer(requestId, shift.id, "decline"))),
      ]),
    ];
    if (swapping) children.push(swapPicker());
    actions.replaceChildren(...children);
    // Keyboard and screen reader users land on the menu that just opened.
    if (swapping) actions.querySelector("select")?.focus();
  }

  /** The person's own shifts to give, with Submit next to them; or why there are none. */
  function swapPicker() {
    if (!choices.length) {
      return el("p", {
        className: "muted offer-card__swap",
        text: "You have no shift you could give for this one: it must be yours, coming up, in this department, and outside the days off.",
      });
    }
    const label = `Your shift to give for ${when}`;
    const select = /** @type {HTMLSelectElement} */ (
      el(
        "select",
        { className: "field__input", attrs: { "aria-label": label } },
        choices.map((given) =>
          el("option", {
            text: `${shiftWhen(given, given.timezone)}, ${given.department.name}`,
            attrs: { value: given.id },
          }),
        ),
      )
    );
    return el("div", { className: "offer-card__swap" }, [
      select,
      button(
        "Submit",
        () => send(() => answerOffer(requestId, shift.id, "swap", select.value)),
        "button button--primary",
      ),
    ]);
  }

  if (mine) drawAnswer();
  else drawChoices(false);
  return row;
}
