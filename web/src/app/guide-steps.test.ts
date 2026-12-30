// 初めて使う人への操作の案内（F-GUIDE-1）の進み具合の単体テスト。
import { describe, expect, it } from "vitest";
import { markStep, nextStep, serializeGuide, startGuide, type GuideState } from "./guide-steps";

describe("startGuide（起動したときに案内を出すか、F-GUIDE-1）", () => {
  it.each([
    ["初めて使うときは出す", null, true, { open: true, done: [] }],
    ["前から使っている人には出さない", null, false, { open: false, done: [] }],
    ["閉じたら、もう出さない", "closed", true, { open: false, done: [] }],
    ["途中なら、済ませた手順から続ける", "open:select,rename", false, { open: true, done: ["select", "rename"] }],
    ["まだ何も済ませていない（境界値）", "open:", false, { open: true, done: [] }],
    ["知らない手順は捨てる（異常系）", "open:gone,gap", false, { open: true, done: ["gap"] }],
    ["壊れた記憶では出さない（異常系）", "???", true, { open: false, done: [] }],
    ["空の記憶では出さない（境界値）", "", true, { open: false, done: [] }],
  ] as const)("%s", (_name, saved, firstVisit, want) => {
    // Act
    const got = startGuide(saved, firstVisit);
    // Assert
    expect(got).toEqual(want);
  });
});

describe("serializeGuide（案内の状態の記憶）", () => {
  it.each([
    { open: true, done: [] },
    { open: true, done: ["select", "rename", "gap"] },
    { open: false, done: [] },
  ] as GuideState[])("覚えた状態を読むと元に戻る（%o）", (state) => {
    // Act
    const got = startGuide(serializeGuide(state), false);
    // Assert
    expect(got).toEqual(state);
  });
});

describe("markStep・nextStep（手順を進める）", () => {
  it("済ませた手順を足し、次の手順へ進む", () => {
    // Act
    const got = markStep({ open: true, done: [] }, "select");
    // Assert
    expect(got.done).toEqual(["select"]);
    expect(nextStep(got)).toBe("rename");
  });

  it("順番どおりでなくても済ませられ、次は抜けている最初の手順になる", () => {
    // Act
    const got = markStep({ open: true, done: ["select"] }, "gap");
    // Assert
    expect(nextStep(got)).toBe("rename");
  });

  it("最後の手順を済ませると、次の手順は無い（境界値）", () => {
    // Act
    const got = markStep({ open: true, done: ["select", "rename"] }, "gap");
    // Assert
    expect(nextStep(got)).toBeNull();
  });

  it.each([
    ["もう済ませた手順", { open: true, done: ["select"] }],
    ["閉じている案内", { open: false, done: [] }],
  ] as [string, GuideState][])("%sでは、何も変えない（異常系）", (_name, state) => {
    // Act
    const got = markStep(state, "select");
    // Assert
    expect(got).toBe(state);
  });
});
