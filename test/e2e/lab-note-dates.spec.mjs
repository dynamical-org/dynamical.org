import { expect, test } from "@playwright/test";

const publicationMonth = /\b\d{4}-(?:0[1-9]|1[0-2])\b/;

async function labelTextBounds(tag, text) {
  return tag.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent.indexOf(text);
      if (start === -1) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + text.length);
      return range.getBoundingClientRect().toJSON();
    }
    throw new Error(`Text missing from the label: ${text}`);
  }, text);
}

async function checkTitleClearance(row, tag, location) {
  const box = await tag.boundingBox();
  const titleOverlapsTag = await row.getByRole("heading").evaluate((heading, tagBox) => {
    const text = document.createRange();
    text.selectNodeContents(heading);
    return Array.from(text.getClientRects()).some((line) =>
      line.right > tagBox.x && line.left < tagBox.x + tagBox.width &&
      line.bottom > tagBox.y && line.top < tagBox.y + tagBox.height
    );
  }, box);
  expect(titleOverlapsTag, `${location} title clears the label`).toBe(false);
}

async function checkMobileNote(row, tag, location) {
  const label = await tag.innerText();
  expect(label, location).toMatch(publicationMonth);
  expect(label, location).not.toContain("·");
  await expect(row, location).toHaveAccessibleName(new RegExp(` ${publicationMonth.source} Lab note →$`));
  const monthBox = await labelTextBounds(tag, label.match(publicationMonth)[0]);
  const typeBox = await labelTextBounds(tag, "Lab note →");
  expect(monthBox.top, `${location} month sits below the type`).toBeGreaterThanOrEqual(typeBox.bottom);
  expect(monthBox.right, `${location} label lines align right`).toBeCloseTo(typeBox.right, 0);
  const summary = row.locator("p");
  if (await summary.count()) {
    const summaryBox = await summary.boundingBox();
    expect(summaryBox.y, `${location} summary clears the month`).toBeGreaterThanOrEqual(monthBox.bottom);
    const rowBox = await row.boundingBox();
    expect(summaryBox.width, `${location} summary spans the row`).toBeCloseTo(rowBox.width, 0);
  }
}

async function checkWorkListings(page, widths, checkLabNote, checkShortTitle = false) {
  await page.setViewportSize({ width: widths[0], height: 700 });
  await page.goto("/");
  const areas = await page.locator("#research a.area-card").evaluateAll((links) =>
    links.map((link) => new URL(link.href).pathname)
  );

  let areaNotes = 0;
  for (const path of ["/", ...areas]) {
    if (path !== "/") await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    const rows = await page.locator(".work-list a.work-item").all();
    for (const width of widths) {
      await page.setViewportSize({ width, height: 700 });
      const notes = [];
      for (const row of rows) {
        const tag = row.locator(":scope > span");
        const location = `${path} at ${width}px, ${await row.getAttribute("href")}`;
        if (/\bLab note\b/.test(await tag.innerText())) {
          notes.push({ row, tag, location });
          await checkLabNote(row, tag, location);
        }
        await checkTitleClearance(row, tag, location);
      }
      if (path === "/") expect(notes.length, "featured work lab notes").toBeGreaterThan(0);
      else areaNotes += notes.length;

      if (checkShortTitle && width === widths.at(-1) && notes.length) {
        const { row, tag, location } = notes[0];
        await row.getByRole("heading").evaluate((heading) => { heading.textContent = "Forecasts"; });
        await checkLabNote(row, tag, `${location} with a one-line title`);
        await checkTitleClearance(row, tag, location);
      }
    }
  }
  expect(areaNotes, "research area lab notes").toBeGreaterThan(0);
}

test("mobile work listings stack lab note months clear of titles and summaries", async ({ page }) => {
  await checkWorkListings(page, [320, 375, 640], checkMobileNote, true);
});

test("desktop work listings keep the month and type on one line in date-first order", async ({ page }) => {
  await checkWorkListings(page, [641, 1024], async (row, tag, location) => {
    const label = await tag.innerText();
    expect(label, location).toMatch(new RegExp(`^${publicationMonth.source} · Lab note →$`));
    await expect(row, location).toHaveAccessibleName(new RegExp(` ${publicationMonth.source} · Lab note →$`));
    const monthBox = await labelTextBounds(tag, label.match(publicationMonth)[0]);
    const typeBox = await labelTextBounds(tag, "Lab note →");
    expect(monthBox.top, `${location} month and type share a line`).toBeCloseTo(typeBox.top, 0);
    expect(monthBox.right, `${location} month is left of the type`).toBeLessThan(typeBox.left);
  });
});
