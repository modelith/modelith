import { describe, expect, it } from "vitest";
import { isLocalKey, renamedKeys } from "./rename-keys";

describe("isLocalKey（F-EDIT-3）", () => {
  it("部品・ライフライン・アクション・状態のキーは、図の対象の中でだけ通じる", () => {
    // Act
    const local = ["u:a", "l:a", "a:a", "s:a"].map(isLocalKey);
    // Assert
    expect(local).toEqual([true, true, true, true]);
  });

  it("定義・メモ・接続の点のキーは含めない（異常系）", () => {
    // Act
    const others = ["A", "A@Q", "note:#1", "j:k"].map(isLocalKey);
    // Assert
    expect(others).toEqual([false, false, false, false]);
  });
});

describe("renamedKeys（F-EDIT-3）", () => {
  it("名前を変えると、その要素と中の要素のキーを付け替え、名前の頭が同じだけの要素は変えない", () => {
    // Act
    const moves = renamedKeys("s:on", "on", "run", ["s:on", "s:on.low", "s:on#done", "s:only", "s:off"]);
    // Assert
    expect(moves).toEqual([
      ["s:on", "s:run"],
      ["s:on.low", "s:run.low"],
      ["s:on#done", "s:run#done"],
    ]);
  });

  it("入れ子の要素の名前を変えると、最後の名前だけを変える（境界値）", () => {
    // Act
    const moves = renamedKeys("u:a.b", "b", "c", ["u:a", "u:a.b"]);
    // Assert
    expect(moves).toEqual([["u:a.b", "u:a.c"]]);
  });

  it("「.」を含む名前（引用名）も、名前の全体を変える（境界値）", () => {
    // Act
    const moves = renamedKeys("a:ver 1.0", "ver 1.0", "v2", ["a:ver 1.0"]);
    // Assert
    expect(moves).toEqual([["a:ver 1.0", "a:v2"]]);
  });

  it("キーが変える前の名前で終わらない・名前が空なら、何も付け替えない（異常系）", () => {
    // Act
    const none = [renamedKeys("a:#1", "x", "y", ["a:#1"]), renamedKeys("s:#start", "", "y", ["s:#start"])];
    // Assert
    expect(none).toEqual([[], []]);
  });
});
