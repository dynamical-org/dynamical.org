import { expect, test } from "@playwright/test";

async function checkWorkRows(page) {
  await page.evaluate(() => document.fonts.ready);
  const rows = await page.locator(".work-list a.work-item").all();
  let labNotes = 0;
  for (const row of rows) {
    const location = `${new URL(page.url()).pathname} row for ${await row.getAttribute("href")}`;
    const tag = row.locator(":scope > span");
    const label = await tag.innerText();
    if (/\bLab note\b/.test(label)) {
      expect(label, location).toMatch(/^\d{4}-(?:0[1-9]|1[0-2]) · /);
      labNotes++;
    }
    const box = await tag.boundingBox();
    expect(box, location).not.toBeNull();
    const titleOverlapsTag = await row.getByRole("heading").evaluate((heading, tagBox) => {
      const text = document.createRange();
      text.selectNodeContents(heading);
      return Array.from(text.getClientRects()).some((line) =>
        line.right > tagBox.x && line.left < tagBox.x + tagBox.width &&
        line.bottom > tagBox.y && line.top < tagBox.y + tagBox.height
      );
    }, box);
    expect(titleOverlapsTag, location).toBe(false);
  }
  return labNotes;
}

test("work listings show lab note months and keep titles clear of labels at 360px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto("/");
  const areas = await page.locator("#research a.area-card").evaluateAll((links) =>
    links.map((link) => link.href)
  );
  expect(await checkWorkRows(page), "featured work lab notes").toBeGreaterThan(0);

  let areaNotes = 0;
  for (const area of areas) {
    await page.goto(area);
    areaNotes += await checkWorkRows(page);
  }
  expect(areaNotes, "research area lab notes").toBeGreaterThan(0);
});
