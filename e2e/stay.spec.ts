import { expect, test, type Browser, type Page } from "@playwright/test";
import { cleanup, shiftStay } from "./db";

const stamp = String(Date.now()).slice(-5);
const NAME = `E2E Suite ${stamp}`;
const SLUG = NAME.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const ROOM_A = `E${stamp}`;
const ROOM_B = `E${stamp}B`;
const emailDomain = "@staymanager-e2e.example";
const addDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test.describe.configure({ mode: "serial" });
test.afterAll(async () => {
  await cleanup(emailDomain);
});

const login = async (page: Page, who: "owner" | "desk") => {
  await page.goto("/en/login");
  await page.getByLabel("Email").fill(`${who}@staymanager.demo`);
  await page.getByLabel("Password").fill("demo1234");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/en\/admin$/);
};
const newPage = async (browser: Browser) => (await browser.newContext()).newPage();
const token = async (page: Page) => {
  await page.waitForURL(/\/en\/booking\//);
  return new URL(page.url()).pathname.split("/").pop()!;
};

/** Opens the room page for the dates, then books as `who`. */
async function bookOnSite(page: Page, from: number, to: number, who: string, guests = 2) {
  await page.goto(`/en/rooms/${SLUG}?in=${addDays(from)}&out=${addDays(to)}&guests=${guests}`);
  await page.getByLabel("Your name").fill(`E2E ${who}`);
  await page.getByLabel("Email", { exact: true }).fill(`${who.toLowerCase()}-${stamp}${emailDomain}`);
  await page.getByTestId("book-submit").click();
}

test("public site: languages, availability search, sitemap", async ({ page, request }) => {
  await page.goto("/nl");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Een rustig verblijf");
  await page.goto("/fr");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Un séjour tranquille");
  await page.goto(`/en/rooms?in=${addDays(5)}&out=${addDays(7)}&guests=2`);
  expect(await page.getByTestId("result-card").count()).toBe(3);
  await expect(page.getByTestId("result-card").first().getByTestId("result-total")).toContainText("€");
  // a party of 3 does not fit the double room or the attic suite
  await page.goto(`/en/rooms?in=${addDays(5)}&out=${addDays(7)}&guests=3`);
  await expect(page.getByTestId("result-card")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Family room" })).toBeVisible();
  // server-side validation of the dates in the URL
  await page.goto(`/en/rooms?in=${addDays(-3)}&out=${addDays(2)}&guests=2`);
  await expect(page.getByTestId("search-error")).toContainText("cannot be in the past");
  await page.goto(`/en/rooms?in=${addDays(5)}&out=${addDays(5)}&guests=2`);
  await expect(page.getByTestId("search-error")).toContainText("must be after");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/en/rooms/standard-double");
  expect(sitemap).not.toContain("/admin");
  expect(await (await request.get("/robots.txt")).text()).toContain("Disallow: /*/booking/");
  expect((await request.get("/en/booking/not-a-real-token-123")).status()).toBe(404);
});

test("admin requires login; the front desk cannot add room types or see activity", async ({ page }) => {
  await page.goto("/en/admin/calendar");
  await expect(page).toHaveURL(/\/en\/login/);
  await login(page, "desk");
  await page.goto("/en/admin/activity");
  await expect(page).toHaveURL(/\/en\/admin\?forbidden=1/);
  await page.goto("/en/admin/rooms");
  await expect(page.getByRole("form", { name: "Add room type" })).toHaveCount(0);
});

test("owner sets up a room type and rooms; the guest sees the price, books, and double-booking is refused", async ({ page, browser }) => {
  const owner = await newPage(browser);
  await login(owner, "owner");
  await owner.goto("/en/admin/rooms");
  const typeForm = owner.getByRole("form", { name: "Add room type" });
  await typeForm.getByLabel("Name").fill(NAME);
  await typeForm.getByLabel("Capacity").fill("2");
  await typeForm.getByLabel("Nightly rate (EUR)").fill("100.00");
  await typeForm.getByLabel("Free Wi-Fi").check();
  await typeForm.getByRole("button", { name: "Create" }).click();
  await expect(owner.getByTestId("flash-ok")).toBeVisible();
  const li = owner.locator("li", { hasText: NAME });
  await li.getByLabel("Room code").fill(ROOM_A);
  await li.getByRole("button", { name: "Add room" }).click();
  await expect(owner.getByTestId(`room-${ROOM_A}`)).toBeVisible();
  await expect(owner.getByTestId(`hk-${ROOM_A}`)).toHaveText("Ready");

  // The guest searches: one room left, and the total on the search page equals the total on the room page and on the booking.
  await page.goto(`/en/rooms?in=${addDays(10)}&out=${addDays(12)}&guests=2`);
  const card = page.getByTestId("result-card").filter({ hasText: NAME });
  await expect(card).toHaveAttribute("data-free", "1");
  const searchTotal = await card.getByTestId("result-total").innerText();
  await card.getByRole("link", { name: "View and book" }).click();
  await expect(page.getByTestId("q-tax")).toHaveText("€10.00"); // 2.50 x 2 guests x 2 nights
  await expect(page.getByTestId("q-total")).toHaveText(searchTotal);
  await page.getByLabel("Your name").fill("E2E Alice");
  await page.getByLabel("Email", { exact: true }).fill(`alice-${stamp}${emailDomain}`);
  await page.getByTestId("book-submit").click();
  await expect(page).toHaveURL(/\/en\/booking\/[\w-]+\?new=1/);
  await expect(page.getByTestId("booking-status")).toHaveText("Confirmed");
  await expect(page.getByTestId("booking-total")).toHaveText(searchTotal);

  // Another guest: the room is blocked for the same nights, in the search and on the room page.
  const other = await newPage(browser);
  await other.goto(`/en/rooms?in=${addDays(11)}&out=${addDays(13)}&guests=2`);
  const card2 = other.getByTestId("result-card").filter({ hasText: NAME });
  await expect(card2).toHaveAttribute("data-free", "0");
  await expect(card2.getByRole("link", { name: "View and book" })).toHaveCount(0);
  await other.goto(`/en/rooms/${SLUG}?in=${addDays(11)}&out=${addDays(13)}&guests=2`);
  await expect(other.getByTestId("room-full")).toBeVisible();
  // Same-day turnover: arriving the day Alice leaves is fine.
  await bookOnSite(other, 12, 14, "Bob");
  await expect(other.getByTestId("booking-status")).toHaveText("Confirmed");
});

test("blackout dates close the hotel; they cannot cover an existing stay", async ({ page, browser }) => {
  const owner = await newPage(browser);
  await login(owner, "owner");
  await owner.goto("/en/admin/rooms");
  const form = owner.getByRole("form", { name: "Add blackout" });
  await form.getByLabel("From").fill(addDays(11));
  await form.getByLabel("To").fill(addDays(11));
  await form.getByLabel("Reason").fill("E2E closure over a stay");
  await owner.getByTestId("btn-add-blackout").click();
  await expect(owner.getByTestId("flash-error")).toContainText("conflicts with an existing booking");
  const form2 = owner.getByRole("form", { name: "Add blackout" });
  await form2.getByLabel("From").fill(addDays(30));
  await form2.getByLabel("To").fill(addDays(32));
  await form2.getByLabel("Reason").fill("E2E annual closure");
  await owner.getByTestId("btn-add-blackout").click();
  await expect(owner.getByTestId("blackout-row").filter({ hasText: "E2E annual closure" })).toBeVisible();
  await page.goto(`/en/rooms/${SLUG}?in=${addDays(31)}&out=${addDays(33)}&guests=2`);
  await expect(page.getByTestId("room-full")).toContainText("closed");
  await page.goto(`/en/rooms/${SLUG}?in=${addDays(28)}&out=${addDays(30)}&guests=2`); // leaves the morning the closure starts
  await expect(page.getByTestId("book-submit")).toBeVisible();
  await owner.goto("/en/admin/rooms");
  await owner.getByTestId("blackout-row").filter({ hasText: "E2E annual closure" }).getByRole("button", { name: "Remove" }).click();
  await expect(owner.getByTestId("blackout-row").filter({ hasText: "E2E annual closure" })).toHaveCount(0);
});

test("cancellation: free when early, the first night when late; the room is released", async ({ browser }) => {
  const page = await newPage(browser);
  await bookOnSite(page, 40, 41, "Carol");
  await expect(page.getByTestId("booking-status")).toHaveText("Confirmed");
  await expect(page.locator("body")).toContainText("Free cancellation until");
  const total = await page.getByTestId("booking-total").innerText();
  await page.getByTestId("cancel").click();
  await expect(page.getByTestId("booking-status")).toHaveText("Cancelled");
  await expect(page.getByTestId("booking-fee")).toHaveCount(0);
  await bookOnSite(page, 40, 41, "Carol"); // free again
  await expect(page.getByTestId("booking-total")).toHaveText(total);
  // Late: arrival tomorrow -> the first night (100.00 or 115.00 on a Friday/Saturday) is charged.
  const t = await token(page);
  await shiftStay(t, 1, 2);
  await page.reload();
  await expect(page.locator("body")).toContainText("costs the first night");
  await page.getByTestId("cancel").click();
  await expect(page.getByTestId("booking-status")).toHaveText("Cancelled");
  await expect(page.getByTestId("booking-fee")).toHaveText(/€(100|115)\.00/);
});

test("check-in needs a ready room; check-out makes the room dirty until housekeeping has finished", async ({ browser }) => {
  const desk = await newPage(browser);
  await login(desk, "desk");
  await desk.goto("/en/admin/reservations");
  // Staff books a specific room for tonight.
  const form = desk.getByRole("form", { name: "New booking (staff)" });
  const roomValue = await form.locator("select[name=room] option", { hasText: ROOM_A }).first().getAttribute("value");
  await form.getByLabel("Room", { exact: true }).selectOption(roomValue!);
  await form.getByLabel("Check-in").fill(addDays(0));
  await form.getByLabel("Check-out").fill(addDays(2));
  await form.getByLabel("Guest name").fill("E2E Dave");
  await form.getByLabel("Email").fill(`dave-${stamp}${emailDomain}`);
  await desk.getByTestId("btn-staff-book").click();
  await expect(desk.getByTestId("flash-ok")).toBeVisible();
  const row = () => desk.getByTestId("res-row").filter({ hasText: "E2E Dave" });
  await row().getByTestId("btn-checkin").click(); // the new room is ready
  await expect(row().getByTestId("row-status")).toHaveText("Checked in");

  // The in-house stay blocks the room: it cannot be taken out of service while a guest is there.
  await desk.goto("/en/admin/rooms");
  await desk.getByRole("form", { name: `Take out of service ${ROOM_A}` }).getByLabel("Reason").fill("Broken lock");
  await desk.getByTestId(`btn-oos-${ROOM_A}`).click();
  await expect(desk.getByTestId("flash-error")).toContainText("conflicts with an existing booking");

  // Check out: the room is dirty.
  await desk.goto("/en/admin/reservations");
  await row().getByTestId("btn-checkout").click();
  await expect(row().getByTestId("row-status")).toHaveText("Checked out");
  await desk.goto("/en/admin/rooms");
  await expect(desk.getByTestId(`hk-${ROOM_A}`)).toHaveText("Dirty");

  // A new guest arrives today, but the room is not ready: the check-in is refused with a clear reason.
  await desk.goto("/en/admin/reservations");
  const f2 = desk.getByRole("form", { name: "New booking (staff)" });
  await f2.getByLabel("Room", { exact: true }).selectOption(roomValue!);
  await f2.getByLabel("Check-in").fill(addDays(0));
  await f2.getByLabel("Check-out").fill(addDays(1));
  await f2.getByLabel("Guest name").fill("E2E Erin");
  await f2.getByLabel("Email").fill(`erin-${stamp}${emailDomain}`);
  await desk.getByTestId("btn-staff-book").click();
  await expect(desk.getByTestId("flash-ok")).toBeVisible();
  const erin = () => desk.getByTestId("res-row").filter({ hasText: "E2E Erin" });
  await expect(erin().getByTestId("room-not-ready")).toContainText("Dirty");
  await erin().getByTestId("btn-checkin").click();
  await expect(desk.getByTestId("flash-error")).toContainText(`Room ${ROOM_A} is not ready`);
  await expect(erin().getByTestId("row-status")).toHaveText("Confirmed");

  // Housekeeping: dirty -> cleaning -> inspected -> ready, one step at a time.
  await desk.goto("/en/admin/rooms");
  for (const after of ["Cleaning", "Inspected", "Ready"]) {
    await desk.getByTestId(`btn-advance-${ROOM_A}`).click();
    await expect(desk.getByTestId(`hk-${ROOM_A}`)).toHaveText(after);
  }
  await expect(desk.getByTestId(`btn-advance-${ROOM_A}`)).toHaveCount(0);
  await desk.goto("/en/admin/reservations");
  await erin().getByTestId("btn-checkin").click();
  await expect(erin().getByTestId("row-status")).toHaveText("Checked in");
});

test("a room out of service is never offered or assignable", async ({ browser }) => {
  const owner = await newPage(browser);
  await login(owner, "owner");
  await owner.goto("/en/admin/rooms");
  const li = owner.locator("li", { hasText: NAME }).filter({ has: owner.getByLabel("Room code") });
  await li.getByLabel("Room code").fill(ROOM_B);
  await li.getByRole("button", { name: "Add room" }).click();
  await expect(owner.getByTestId(`room-${ROOM_B}`)).toBeVisible();
  await owner.getByRole("form", { name: `Take out of service ${ROOM_B}` }).getByLabel("Reason").fill("E2E broken window");
  await owner.getByTestId(`btn-oos-${ROOM_B}`).click();
  await expect(owner.getByTestId(`oos-${ROOM_B}`)).toContainText("E2E broken window");
  // Not offered to staff for booking, and it does not count as a free room for guests.
  await owner.goto("/en/admin/reservations");
  expect(await owner.locator("select[name=room] option", { hasText: ROOM_B }).count()).toBe(0);
  await owner.goto(`/en/rooms?in=${addDays(80)}&out=${addDays(81)}&guests=2`);
  await expect(owner.getByTestId("result-card").filter({ hasText: NAME })).toHaveAttribute("data-free", "1");
  // The calendar marks it.
  await owner.goto("/en/admin/calendar");
  await expect(owner.getByTestId(`cal-${ROOM_B}`)).toContainText("✕");
});
