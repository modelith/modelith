// まだ何も書いていないファイルの、始め方の案内（F-EDIT-14）。
import { editorText, expect, openApp, replaceText, test } from "./fixtures";
import type { Page } from "@playwright/test";

/** 新しいファイルを作る。 */
async function newFile(page: Page): Promise<void> {
  await openApp(page);
  await page.locator("#fileMenu > summary").click();
  await page.locator("#btnNew").click();
  await expect(page.locator("#empty")).toContainText("最初の要素を置いてみましょう");
}

test("F-EDIT-14: 新しいファイルに始め方が出て、「部品を置く」で要素を置くと消える", async ({ page }) => {
  // Arrange
  await newFile(page);
  await expect(page.locator("#ed")).toHaveAttribute("placeholder", /part def 'ポンプ';/);
  await expect(page.locator("#btnPhaseInit")).toHaveCount(0);
  // Act（package が無いので、名前を決めて作る。F-EDIT-7）
  await page.locator('#empty [data-start="part def"]').click();
  await page.locator('#dialogButtons [data-id="ok"]').click();
  // Assert
  await expect(page.locator("#gNodes .node")).toHaveCount(1);
  await expect(page.locator("#empty")).toBeHidden();
  await expect(page.locator("#btnPhaseInit")).toBeVisible();
  expect(await editorText(page)).toContain("part def NewPart");
});

test("F-EDIT-14: 「サンプルを見る」で、サンプルの一覧が出る", async ({ page }) => {
  // Arrange
  await newFile(page);
  // Act
  await page.locator("#empty [data-start-sample]").click();
  // Assert
  await expect(page.locator("#dialogTitle")).toHaveText("サンプルを開く");
});

test("F-EDIT-14・F-EDIT-1: テキストに書いて要素ができても、案内は消える", async ({ page }) => {
  // Arrange
  await newFile(page);
  // Act
  await replaceText(page, "package P {\n    part def A;\n}\n");
  // Assert
  await expect(page.locator("#gNodes .node")).toHaveCount(1);
  await expect(page.locator("#empty")).toBeHidden();
});
