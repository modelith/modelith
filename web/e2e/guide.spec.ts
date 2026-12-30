// 初めて使う人への操作の案内（F-GUIDE-1）。初めて開いたときに出て、サンプルで 3 つの操作を試すと次へ進む。
import { expect, openApp, test } from "./fixtures";
import type { Page } from "@playwright/test";

test.use({ firstGuide: true });

/** 案内の、次に試す手順。 */
const now = (page: Page) => page.locator("#guide li.now");

/** 1 つ目と 2 つ目の手順（図の要素を選ぶ・名前を変える）を済ませる。 */
async function selectAndRename(page: Page): Promise<void> {
  await page.locator('#gNodes .node[data-key="QuickBoilNeed"]').click();
  await expect(now(page)).toContainText("名前を変える");
  await page.locator('#insp [data-act="rename"]').click();
  await page.locator("#renameIn").fill("FastBoilNeed");
  await page.locator('#insp [data-act="renameOk"]').click();
  await expect(now(page)).toContainText("トレースの抜け");
}

test("F-GUIDE-1: 初めて開くと案内が出て、3 つの操作を試すと、新しいファイルへ進める", async ({ page }) => {
  // Arrange
  await openApp(page);
  await expect(page.locator("#guide")).toContainText("はじめての方へ");
  await expect(now(page)).toContainText("図の箱を 1 つ押す");
  // Act
  await selectAndRename(page);
  await page.locator("#btnGaps").click();
  // Assert
  await expect(page.locator("#guide")).toContainText("ひと通り試せました");
  // Act
  await page.locator('#guide [data-guide="new"]').click();
  // Assert
  await expect(page.locator("#docName")).toHaveText("untitled-1.sysml");
  await expect(page.locator("#guide")).toBeHidden();
});

test("F-GUIDE-1: 途中でページを開き直すと続きから出て、閉じると、開き直しても出ない", async ({ page }) => {
  // Arrange
  await openApp(page);
  await selectAndRename(page);
  // Act
  await page.reload();
  // Assert
  await expect(now(page)).toContainText("トレースの抜け");
  // Act
  await page.locator('#guide [data-guide="close"]').click();
  // Assert
  await expect(page.locator("#toast")).toContainText("操作の案内");
  await page.reload();
  await page.locator("#gNodes .node").first().waitFor();
  await expect(page.locator("#guide")).toBeHidden();
});

test("F-GUIDE-1: 前から使っている人（図のタブの記憶がある）には出さず、「ヘルプ」から始められる", async ({ page }) => {
  // Arrange
  await openApp(page);
  await page.evaluate(() => localStorage.removeItem("modelith-guide"));
  // Act
  await page.reload();
  await page.locator("#gNodes .node").first().waitFor();
  // Assert
  await expect(page.locator("#guide")).toBeHidden();
  // Act（別のファイルを表示していても、サンプルに戻って始まる）
  await page.locator("#fileMenu > summary").click();
  await page.locator("#btnNew").click();
  await expect(page.locator("#docName")).toHaveText("untitled-1.sysml");
  await page.locator("#helpMenu > summary").click();
  await page.locator("#btnGuide").click();
  // Assert
  await expect(page.locator("#docName")).toHaveText("electric-kettle.sysml");
  await expect(now(page)).toContainText("図の箱を 1 つ押す");
});

test.describe("幅 390px", () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test("F-GUIDE-1・Q-2: 狭い画面では、図の上に、次に試す操作だけを出す", async ({ page }) => {
    // Act
    await openApp(page);
    // Assert
    await expect(page.locator(".diagrampane > #guide")).toBeVisible();
    await expect(page.locator("#guide li:visible")).toHaveCount(1);
    await expect(now(page)).toContainText("図の箱を 1 つ押す");
  });
});
