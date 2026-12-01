// The page heading's focus ring in a real browser (workforce-ops-app/workforce-ops-frontend#122).
//
// Why this test exists: keepFocus() (js/components/admin-page.js) moves focus to the page
// heading when there is nowhere better, which also happens as the page first loads.
// Browsers decide on their own whether a script's focus draws the :focus-visible ring
// (before any mouse use they do), and jsdom does not draw anything, so only a real
// browser shows whether the ring appears. It must not appear on its own, and must appear
// as soon as the person uses the keyboard.
//
// The API stub knows nobody, so the test answers the page's API requests itself: a
// session that may manage the structure, and empty lists for everything else.
import { expect, test } from "@playwright/test";

/** A session for an administrator, as GET /api/sessions/current answers it. */
const SESSION = {
  user: { id: "u1", display_name: "Ana Diaz", email: "ana@example.com", department_id: null },
  company: { id: "c1", name: "Northwind Cafe", timezone: "America/Chicago" },
  permissions: ["org.manage", "org.view"],
  expires_at: "2099-01-01T00:00:00Z",
  csrf_token: "test-token",
};

/**
 * Answer every API request (only paths starting /api/, never the page's own /js/api/
 * scripts), then open the departments and teams page.
 * @param {import("@playwright/test").Page} page
 */
async function openStructure(page) {
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/sessions/current") return route.fulfill({ json: SESSION });
      return route.fulfill({ json: { items: [], next_cursor: null } });
    },
  );
  await page.goto("/pages/admin-structure.html");
}

/**
 * The outline style the browser really draws on an element: "none" means no ring.
 * @param {import("@playwright/test").Locator} locator
 */
const outline = (locator) => locator.evaluate((node) => getComputedStyle(node).outlineStyle);

test("the heading gets focus without a ring until the keyboard is used", async ({ page }) => {
  await openStructure(page);
  const heading = page.locator("main h1");
  // The page loaded, nothing had focus, so keepFocus() put it on the heading: no ring.
  await expect(heading).toBeFocused();
  expect(await outline(heading)).toBe("none");

  // The person begins using the keyboard (here a key that does not move focus): the ring.
  await page.keyboard.press("ArrowDown");
  await expect(heading).toBeFocused();
  expect(await outline(heading)).toBe("solid");
});
