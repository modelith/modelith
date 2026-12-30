// つながったポートをそろえる（F-VIEW-18）。
import { expect, openApp, test } from "./fixtures";
import type { Page } from "@playwright/test";

// Src と Dst は区画の行数が違うので、上をそろえただけではポートの高さが合わない
const TEXT = `package G {
    item def Heat;
    port def HeatPort { out item h : Heat; }
    part def Src { attribute a : Real; attribute b : Real; attribute c : Real; port o : HeatPort; }
    part def Dst { port i : ~HeatPort; }
    part def Sys { part s : Src; part d : Dst; connect s.o to d.i; }
}
`;
const LINE = "#gEdges .edge path.line";

/** 制御ループの図に Src と Dst と、その間の線を出す。 */
async function openControl(page: Page): Promise<void> {
  await openApp(page);
  await page.locator("#ed").fill(TEXT);
  await page.waitForTimeout(400); // 入力の反映（0.28 秒）を待つ
  await page.locator(".tabadd summary").click();
  await page.locator('[data-open="control"]').click();
  await expect(page.locator(LINE)).toHaveCount(1);
}

/** 線が 1 本のまっすぐな横の線か（折れ曲がりの Q が無く、両端の高さが同じ）。 */
const isStraight = (d: string | null): boolean => {
  const m = /^M[-\d.]+,([-\d.]+) L[-\d.]+,([-\d.]+)$/.exec(d ?? "");
  return !!m && m[1] === m[2];
};
const lineIsStraight = async (page: Page): Promise<boolean> => isStraight(await page.locator(LINE).getAttribute("d"));

/** 要素の頭をつかみ、縦に dy（画面の px）動かす。離さない。 */
async function grab(page: Page, key: string, dy: number): Promise<void> {
  const b = await page.locator(`#gNodes .node[data-key="${key}"] .body`).boundingBox();
  if (!b) throw new Error(`${key} がありません`);
  const x = b.x + b.width / 2, y = b.y + 14;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy / 2, { steps: 4 });
  await page.mouse.move(x, y + dy, { steps: 4 });
}

test("F-VIEW-18: 自動の配置でポートの高さがそろい、ブロックを動かしても相手のポートの高さに合う", async ({ page }) => {
  // Arrange
  await openControl(page);
  expect(await lineIsStraight(page)).toBe(true);
  // Act（大きく外してから、少しずれた高さまで戻す）
  await grab(page, "Dst", 60);
  await page.mouse.up();
  expect(await lineIsStraight(page)).toBe(false);
  await grab(page, "Dst", -56);
  // Assert（動かしている間は補助線を出し、離すと消す。テキストは変えない）
  await expect(page.locator("#gOver .guide")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator("#gOver .guide")).toHaveCount(0);
  expect(await lineIsStraight(page)).toBe(true);
  await expect(page.locator("#ed")).toHaveValue(TEXT);
});

test("F-VIEW-18: 複数選択の「ポートをそろえる」で、線がまっすぐになる", async ({ page }) => {
  // Arrange
  await openControl(page);
  await grab(page, "Dst", 60);
  await page.mouse.up();
  await page.locator("#editMenu summary").click();
  await page.locator("#menuSelectAll").click();
  // Act
  await page.locator('#insp [data-act="alPorts"]').click();
  // Assert
  await expect(page.locator("#toast")).toHaveText("つながったポートをそろえました");
  expect(await lineIsStraight(page)).toBe(true);
});
