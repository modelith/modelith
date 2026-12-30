// 線の形の調整（F-VIEW-16）。
import { expect, openApp, test } from "./fixtures";
import type { Page } from "@playwright/test";

const TEXT = `package G {
    part def Vehicle;
    part def Car :> Vehicle;
    view gv : GeneralView { expose G::*; }
}
`;
const EDGE = '[data-edge="specialize|Car|Vehicle|#1"]';

/** 特殊化の線が 1 本ある図を開き、その線を選ぶ。 */
async function selectEdge(page: Page): Promise<void> {
  await openApp(page);
  await page.locator("#ed").fill(TEXT);
  await page.waitForTimeout(400); // 入力の反映（0.28 秒）を待つ。反映でタブのメニューが描き直されるため
  await page.locator(".tabadd summary").click();
  await page.locator('[data-open-mv="gv"]').click();
  await page.locator(`${EDGE} path.hit`).click({ force: true });
}

/**
 * つまみを、図の上で dx・dy だけドラッグする。
 *
 * @param page ページ
 * @param sel つまみのセレクタ
 * @param dx 横に動かす量（画面の px）
 * @param dy 縦に動かす量（画面の px）
 */
async function dragBy(page: Page, sel: string, dx: number, dy: number): Promise<void> {
  const b = await page.locator(sel).boundingBox();
  if (!b) throw new Error(`${sel} がありません`);
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

/**
 * 線の折れ点を、描いた線（path の d）から読む。角の丸めの制御点が折れ点になる。
 *
 * @param page ページ
 * @returns 始点・折れ点・終点（図の座標）
 */
async function corners(page: Page): Promise<number[][]> {
  const d = (await page.locator(`${EDGE} path.line`).getAttribute("d")) ?? "";
  const points = [/^M(\S+)/, /Q(\S+)/g, /L(\S+)$/].flatMap((re) => (re.global ? [...d.matchAll(re)] : [d.match(re)]).map((m) => m?.[1] ?? ""));
  return points.map((p) => p.split(",").map(Number));
}

/**
 * 行って戻る出っ張りがあるか（続く 2 つの区間が、同じ向きの線の上で逆に進む）。
 *
 * @param pts 折れ点
 * @returns あれば true
 */
const hasSpur = (pts: number[][]): boolean =>
  pts.some((q, i) => {
    const p = pts[i - 1], r = pts[i + 1];
    return !!p && !!r && ((p[0] === q[0] && q[0] === r[0]) || (p[1] === q[1] && q[1] === r[1]));
  });

test("F-VIEW-16: 選んでいない線をつかんで動かすと、その区間が平行に動いて線が選ばれ、元に戻せる", async ({ page }) => {
  // Arrange（Vehicle を Car の斜め上へ動かし、途中に横の区間のある線にする）
  await selectEdge(page);
  await dragBy(page, '#gNodes .node[data-key="Vehicle"]', 150, -220);
  await page.locator('#gNodes .node[data-key="Car"]').click();
  await expect(page.locator(".eh")).toHaveCount(0);
  const before = await corners(page);
  expect(before).toHaveLength(4);
  // Act（横の区間を上へ）
  const mid = [((before[1]?.[0] ?? 0) + (before[2]?.[0] ?? 0)) / 2, before[1]?.[1] ?? 0] as const;
  const { x, y } = await page.locator(`${EDGE} path.line`).evaluate((el, [px, py]) => {
    const p = new DOMPoint(px, py).matrixTransform((el as SVGPathElement).getScreenCTM() ?? undefined);
    return { x: p.x, y: p.y };
  }, mid);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 5, y - 30, { steps: 4 });
  await page.mouse.move(x + 5, y - 60, { steps: 4 });
  await page.mouse.up();
  // Assert（折れの数も縦の区間の位置も同じで、横の区間だけが上がる。テキストは変えない）
  const after = await corners(page);
  expect(after.map((p) => p[0])).toEqual(before.map((p) => p[0]));
  expect(after[1]?.[1]).toBeLessThan(before[1]?.[1] ?? 0);
  expect(after[1]?.[1]).toBe(after[2]?.[1]);
  await expect(page.locator(".eh.bend")).toHaveCount(2);
  await expect(page.locator("#ed")).toHaveValue(TEXT);
  // 元に戻す
  await page.locator('#insp [data-act="resetShape"]').click();
  expect(await corners(page)).toEqual(before);
});

test("F-VIEW-16: 線を選んで動かしても、線の太さ・色・端の記号は変えず、後ろの帯で選んだことを示す", async ({ page }) => {
  // Arrange（ほかの要素を選んで線の選択を外したときの見た目を、完成時の見た目とする）
  await selectEdge(page);
  const look = () => page.locator(`${EDGE} path.line`).evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.stroke, s.strokeWidth, s.markerStart, s.markerEnd];
  });
  await page.locator('#gNodes .node[data-key="Car"]').click();
  await expect(page.locator(`${EDGE} path.halo`)).toHaveCount(0);
  const finished = await look();
  // Act
  await page.locator(`${EDGE} path.hit`).click({ force: true });
  await dragBy(page, '#gNodes .node[data-key="Vehicle"]', 150, -220);
  await dragBy(page, ".eh.mid.h", 0, -60);
  // Assert（帯は、動かした後の線と同じ形）
  expect(await look()).toEqual(finished);
  const d = await page.locator(`${EDGE} path.line`).getAttribute("d");
  await expect(page.locator(`${EDGE} path.halo`)).toHaveAttribute("d", d ?? "");
});

test("F-VIEW-16: 形を調整した線は、要素を動かしても出っ張らずにつながり、曲がり角をダブルクリックすると折れが減る", async ({ page }) => {
  // Arrange
  await selectEdge(page);
  await dragBy(page, '#gNodes .node[data-key="Vehicle"]', 150, -220);
  await dragBy(page, ".eh.mid.h", 0, -60);
  const y = (await corners(page))[1]?.[1];
  // Act（要素を左右に動かす。動かしても線は選んだまま）
  for (const dx of [100, -180]) {
    await dragBy(page, '#gNodes .node[data-key="Car"]', dx, 0);
    // Assert（横の区間の高さは同じ）
    const pts = await corners(page);
    expect([pts.length, pts[1]?.[1], hasSpur(pts)]).toEqual([4, y, false]);
  }
  // ダブルクリックで折れを減らす
  await page.locator(".eh.bend").first().dblclick();
  expect((await corners(page)).length).toBeLessThan(4);
});

test("F-VIEW-16: 形を調整した線の端を横の辺から上の辺へ移すと、上の辺からまっすぐ出る経路に引き直す", async ({ page }) => {
  // Arrange（始点を Car の左の辺に付け、形も調整する）
  await selectEdge(page);
  await dragBy(page, '#gNodes .node[data-key="Vehicle"]', 150, -220);
  const car = await page.locator('#gNodes .node[data-key="Car"] .body').boundingBox();
  if (!car) throw new Error("要素がありません");
  const moveStart = async (x: number, y: number): Promise<void> => {
    const end = await page.locator('.eh.end[data-end="f"]').boundingBox();
    if (!end) throw new Error("つまみがありません");
    await dragBy(page, '.eh.end[data-end="f"]', x - (end.x + end.width / 2), y - (end.y + end.height / 2));
  };
  await moveStart(car.x, car.y + car.height / 2);
  await dragBy(page, ".eh.mid.v >> nth=0", -60, 0);
  // Act
  await moveStart(car.x + car.width / 2, car.y);
  // Assert（始点は上の辺にあり、線は上へ出て、出っ張りが無い）
  const end = await page.locator('.eh.end[data-end="f"]').boundingBox();
  expect(Math.abs((end?.y ?? 0) + (end?.height ?? 0) / 2 - car.y)).toBeLessThan(4);
  const pts = await corners(page);
  expect(pts[1]?.[0]).toBeCloseTo(pts[0]?.[0] ?? 0, 0);
  expect(pts[1]?.[1]).toBeLessThan(pts[0]?.[1] ?? 0);
  expect(hasSpur(pts)).toBe(false);
});

test("F-VIEW-16: 線の端を別の縁へ付け替え、調整した形を draw.io にも書く", async ({ page }) => {
  // Arrange
  await selectEdge(page);
  const end = await page.locator('.eh.end[data-end="f"]').boundingBox();
  const car = await page.locator('#gNodes .node[data-key="Car"] .body').boundingBox();
  if (!end || !car) throw new Error("つまみか要素がありません");
  // Act（始点の端を、Car の右の縁へ動かす。線の形も調整する）
  await dragBy(page, '.eh.end[data-end="f"]', car.x + car.width - (end.x + end.width / 2), car.y + car.height / 2 - (end.y + end.height / 2));
  await dragBy(page, ".eh.mid.v >> nth=0", 60, 0);
  // Assert（端は右の縁に移る）
  const moved = await page.locator('.eh.end[data-end="f"]').boundingBox();
  expect(Math.abs((moved?.x ?? 0) + (moved?.width ?? 0) / 2 - (car.x + car.width))).toBeLessThan(4);
  // draw.io の線に、曲がり角の点と付け替えた端を書く
  await page.locator("#fileMenu summary").click();
  await page.locator("#btnExport").click();
  await page.locator("#exportFormat").selectOption({ label: "draw.io（.drawio）" });
  const download = page.waitForEvent("download");
  await page.locator("#exportName").press("Enter");
  const xml = Buffer.concat(await (await (await download).createReadStream()).toArray()).toString();
  expect(xml).toMatch(/<Array as="points">(<mxPoint x="-?[\d.]+" y="-?[\d.]+"\/>)+<\/Array>/);
  expect(xml).toContain("exitX=1;");
});
