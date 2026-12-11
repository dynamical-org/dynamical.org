import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import sharp from "sharp";

test("the world outline leaves the Atlantic and South Pacific open and retains land on both sides of the dateline", async () => {
  const source = readFileSync(new URL("../_includes/model-world-land.njk", import.meta.url), "utf8");
  const path = source.match(/<path[\s\S]*?\/>/)[0];
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="720" viewBox="0 0 180 90">' + path + "</svg>";
  const { data, info } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alphaAt = (lon, lat) => {
    const x = Math.floor((lon + 180) * info.width / 360);
    const y = Math.floor((90 - lat) * info.height / 180);
    return data[(y * info.width + x) * info.channels + info.channels - 1];
  };

  assert.deepEqual([alphaAt(-15, 67), alphaAt(-120, -16.7)], [0, 0], "open Atlantic and South Pacific");
  assert.ok(alphaAt(179, 67) > 200 && alphaAt(-178, 67) > 200, "Chukotka on both sides of 180°");
  assert.ok(alphaAt(179.5, -86) > 200 && alphaAt(-179.5, -86) > 200, "Antarctic land at the seam");
});
