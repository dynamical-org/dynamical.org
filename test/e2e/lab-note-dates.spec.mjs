import { expect, test } from "@playwright/test";

const LISTINGS = ["/", "/research/weather-product-design/"];
const NOTES = [
  ["/research/virtual-data-products/", "2026-07-16"],
  ["/research/when-the-forecast-is-ready/", "2026-07-07"],
];

test("lab note listings show the publication month and articles show the day", async ({ page }) => {
  for (const listing of LISTINGS) {
    await page.goto(listing);
    for (const [url, date] of NOTES) {
      const note = page.locator(`a[href="${url}"]`);
      await expect(note.getByText(new RegExp(`^${date.slice(0, 7)} ·`))).toBeVisible();
    }
    const project = page.locator('a[href="/catalog"]').filter({
      has: page.getByRole("heading", { level: 3 }),
    });
    await expect(project).toBeVisible();
    await expect(project.getByText(/^\d{4}\b/)).toHaveCount(0);
  }

  for (const [url, date] of NOTES) {
    await page.goto(url);
    await expect(page.getByRole("article").getByText(date, { exact: true })).toBeVisible();
  }
});

test("a lab note date tag stays clear of its title on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  for (const listing of LISTINGS) {
    await page.goto(listing);
    await page.evaluate(() => document.fonts.ready);
    for (const [url] of NOTES) {
      const note = page.locator(`a[href="${url}"]`);
      const tag = await note.getByText(/ · Lab note →$/).boundingBox();
      expect(tag).not.toBeNull();
      const titleOverlapsTag = await note.getByRole("heading").evaluate((heading, tag) => {
        const text = document.createRange();
        text.selectNodeContents(heading);
        return Array.from(text.getClientRects()).some((line) =>
          line.right > tag.x && line.left < tag.x + tag.width &&
          line.bottom > tag.y && line.top < tag.y + tag.height
        );
      }, tag);
      expect(titleOverlapsTag, `${listing} ${url}`).toBe(false);
    }
  }
});
