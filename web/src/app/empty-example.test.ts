// 空のテキスト欄に出す例（F-EDIT-14）が、本物のコア（Rust の wasm）でそのまま読めることを確かめる。
import { describe, expect, it } from "vitest";
import { build, parse } from "../core/rust";
import { t } from "../l10n";

describe("空のテキスト欄の例（F-EDIT-14）", () => {
  it("例のとおりに書くと、エラー無しで図に要素が出る", () => {
    // Arrange（説明の行を除いた、package から後ろ）
    const text = t("shell-text-example");
    const example = text.slice(text.indexOf("package"));
    // Act
    const model = build(parse(example));
    // Assert
    expect(model.problems).toEqual([]);
    expect(model.nodes.map((n) => n.name)).toEqual(["ポンプ", "タンク"]);
    expect(example).toContain("\n    part def");
  });
});
