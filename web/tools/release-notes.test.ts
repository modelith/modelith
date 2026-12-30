import { describe, expect, it } from "vitest";
import {
  BILINGUAL_FROM,
  CHANGE_SECTIONS,
  CHANGE_SECTIONS_EN,
  compareVersions,
  FOOTER,
  FOOTER_EN,
  isBilingual,
  isPatch,
  isPrerelease,
  isVersion,
  PATCH_SECTIONS,
  previousVersion,
  SEPARATOR,
  skeleton,
  TODO,
  validate,
  versionProblems,
} from "./release-notes";

/** 形の正しいノート（日本語だけで出していた版）。 */
const good = (version = "0.1.0-alpha.4", upgrade = "") =>
  `# Modelith ${version}\n\n要約です。\n\n## 新しい機能\n\n- 枠：枠で描けます\n\n## 不具合の修正\n\n- 名前：正しく変わるようになりました\n\n${upgrade}${FOOTER}`;

/** 形の正しい、英語と日本語を並べたノート。 */
const bilingual = (version = "0.3.0", en = "## Bug fixes\n\n- Names: renaming works again\n\n", ja = "## 不具合の修正\n\n- 名前：正しく変わるようになりました\n\n") =>
  `# Modelith ${version}\n\nSummary.\n\n${en}${FOOTER_EN}\n${SEPARATOR}\n\n要約です。\n\n${ja}${FOOTER}`;

describe("skeleton", () => {
  it("前の版があれば「をお使いの方へ」の節を入れ、決まった部分を最後に付ける", () => {
    // Act
    const s = skeleton("0.1.0-alpha.4", "0.1.0-alpha.3");
    // Assert
    expect(s.startsWith("# Modelith 0.1.0-alpha.4\n")).toBe(true);
    expect(s).toContain("## 0.1.0-alpha.3 をお使いの方へ");
    for (const h of CHANGE_SECTIONS) expect(s).toContain(`${h}\n`);
    expect(s.endsWith(FOOTER)).toBe(true);
  });

  it("ひな形のままでは、埋めていない箇所があるとして検査に落ちる（異常系）", () => {
    // Act
    const problems = validate("0.1.0-alpha.4", skeleton("0.1.0-alpha.4"));
    // Assert
    expect(problems).toEqual([`埋めていない箇所「${TODO}」が残っています`]);
  });
});

describe("validate", () => {
  it("形の正しいノートは問題が無い（前の版の節あり・なし）", () => {
    // Act・Assert
    expect(validate("0.1.0-alpha.4", good())).toEqual([]);
    expect(validate("0.1.0-alpha.4", good("0.1.0-alpha.4", "## 0.1.0-alpha.3 をお使いの方へ\n\n- そのまま開けます\n\n"))).toEqual([]);
  });

  it("改行が CRLF でも同じに扱う（GitHub の画面で編集した本文）", () => {
    // Act・Assert
    expect(validate("0.1.0-alpha.4", good().replace(/\n/g, "\r\n"))).toEqual([]);
  });

  it("1 行目の版がファイル名と違えば落ちる（異常系）", () => {
    // Act
    const problems = validate("0.1.0-alpha.5", good("0.1.0-alpha.4"));
    // Assert
    expect(problems).toContain("1 行目は「# Modelith 0.1.0-alpha.5」にしてください");
  });

  it("要約が無い・変更の節が無い・決まっていない節がある・決まった部分を変えた、をそれぞれ知らせる（異常系）", () => {
    // Arrange
    const text = `# Modelith 0.1.0-alpha.4\n\n## 開発者向け\n\n- ADR を足した\n\n${FOOTER.replace("無保証", "保証なし")}`;
    // Act
    const problems = validate("0.1.0-alpha.4", text);
    // Assert
    expect(problems).toEqual([
      "1 行目の後に、この版の要約を 1 段落で書いてください",
      "決まっていない節があります：## 開発者向け（使えるのは「## 新しい機能」「## 改善」「## 不具合の修正」「## その他」と「## <前の版> をお使いの方へ」）",
      "要約の次に、変更の節（「## 新しい機能」「## 改善」「## 不具合の修正」「## その他」のどれか）を 1 つ以上書いてください",
      "最後は決まった部分（ご注意・商標・ライセンス）をそのまま付けてください（release-notes-cli.ts new で入ります）",
    ]);
  });

  it("変更の節の順番が違う・前の版の節が先にある・箇条書きの無い節を知らせる（異常系）", () => {
    // Arrange
    const text = `# Modelith 0.1.0-alpha.4\n\n要約。\n\n## 不具合の修正\n\n- a：直りました\n\n## 新しい機能\n\n説明だけ\n\n${FOOTER}`;
    // Act
    const problems = validate("0.1.0-alpha.4", text);
    // Assert
    expect(problems).toEqual([
      "節は「新しい機能・改善・不具合の修正・その他・<前の版> をお使いの方へ」の順に、1 つずつ並べてください",
      "「## 新しい機能」に箇条書き（- ）を 1 つ以上書いてください",
    ]);
  });

  it("変更の節は 1 つだけでもよい（境界値）", () => {
    // Act・Assert
    expect(validate("0.1.0-alpha.4", `# Modelith 0.1.0-alpha.4\n\n要約。\n\n## その他\n\n- 文書：直しました\n\n${FOOTER}`)).toEqual([]);
  });
});

describe("パッチ（ADR-0030）", () => {
  /** パッチの形の正しいノート。 */
  const patch = (version: string, sections: string) => `# Modelith ${version}\n\n要約です。\n\n${sections}${FOOTER}`;

  it("パッチのひな形は「不具合の修正」と「その他」の節だけを持つ", () => {
    // Act
    const s = skeleton("0.2.1", "0.2.0");
    // Assert
    for (const h of PATCH_SECTIONS) expect(s).toContain(`${h}\n`);
    expect(s).not.toContain("## 新しい機能");
    expect(s).not.toContain("## 改善");
  });

  it("不具合の修正だけのパッチは問題が無い", () => {
    // Act・Assert
    expect(validate("0.2.1", patch("0.2.1", "## 不具合の修正\n\n- 名前：正しく変わるようになりました\n\n"))).toEqual([]);
  });

  it("パッチに新しい機能・改善の節があれば落ちる（異常系）", () => {
    // Arrange
    const text = patch("0.2.1", "## 新しい機能\n\n- 枠：描けます\n\n## 改善\n\n- 速さ：速くなりました\n\n## 不具合の修正\n\n- 名前：直りました\n\n");
    // Act・Assert
    expect(validate("0.2.1", text)).toEqual(["パッチには不具合の修正だけを入れます。## 新しい機能、## 改善は次の版で出してください（ADR-0030）"]);
  });

  it("MINOR の正式版（PATCH が 0）は新しい機能を書いてよい（境界値）", () => {
    // Act・Assert
    expect(validate("0.3.0", bilingual("0.3.0", "## New features\n\n- Frames: you can draw them\n\n", "## 新しい機能\n\n- 枠：描けます\n\n"))).toEqual([]);
  });

  it.each([
    ["0.2.1", true],
    ["0.2.10", true],
    ["0.2.1-rc.1", true],
    ["0.3.0", false],
    ["0.3.0-rc.1", false],
    ["1.0.0", false],
  ])("isPatch(%s) = %s", (v, expected) => {
    expect(isPatch(v)).toBe(expected);
  });

  it.each([
    ["0.2.1", []],
    ["0.3.0-rc.1", []],
    ["0.3.0-alpha.1", []],
    ["0.2.1-rc.1", ["パッチ（0.2.1）には rc などの段階を付けず、0.2.1 として出してください（ADR-0030）"]],
    ["0.2.1-beta.1", ["パッチ（0.2.1）には rc などの段階を付けず、0.2.1 として出してください（ADR-0030）"]],
  ])("versionProblems(%s)", (v, expected) => {
    expect(versionProblems(v)).toEqual(expected);
  });

  it("段階の付いたパッチのノートは、形が正しくても落ちる（異常系）", () => {
    // Act・Assert
    expect(validate("0.2.1-rc.1", patch("0.2.1-rc.1", "## 不具合の修正\n\n- 名前：直りました\n\n"))).toEqual([
      "パッチ（0.2.1）には rc などの段階を付けず、0.2.1 として出してください（ADR-0030）",
    ]);
  });
});

describe("版", () => {
  it.each([
    ["0.1.0", true],
    ["0.1.0-alpha.4", true],
    ["v0.1.0", false],
    ["0.1", false],
  ])("isVersion(%s) = %s", (v, expected) => {
    expect(isVersion(v)).toBe(expected);
  });

  it("段階の付いた版はプレリリース", () => {
    expect([isPrerelease("0.1.0-rc.1"), isPrerelease("0.1.0")]).toEqual([true, false]);
  });

  it("SemVer の順に並べる（段階の番号は数として比べ、段階の無い版がいちばん後）", () => {
    // Arrange
    const vs = ["0.1.0", "0.1.0-alpha.10", "0.1.0-beta.1", "0.1.0-alpha.2", "0.1.0-rc.1"];
    // Act
    const sorted = [...vs].sort(compareVersions);
    // Assert
    expect(sorted).toEqual(["0.1.0-alpha.2", "0.1.0-alpha.10", "0.1.0-beta.1", "0.1.0-rc.1", "0.1.0"]);
  });

  it("直前の版を選ぶ（無ければ undefined）", () => {
    // Act・Assert
    expect(previousVersion("0.1.0-alpha.4", ["0.1.0-alpha.2", "0.1.0-alpha.3", "0.1.0-beta.1"])).toBe("0.1.0-alpha.3");
    expect(previousVersion("0.1.0-alpha.1", ["0.1.0-alpha.2"])).toBeUndefined();
  });
});

describe("英語と日本語のノート（ADR-0027）", () => {
  it.each([
    ["0.3.0-rc.1", false],
    [BILINGUAL_FROM, true],
    ["0.3.0", true],
    ["0.4.0-alpha.1", true],
  ])("isBilingual(%s) = %s（境界値）", (v, expected) => {
    expect(isBilingual(v)).toBe(expected);
  });

  it("ひな形は、英語の部分・「---」の行・日本語の部分の順に、同じ節を並べる", () => {
    // Act
    const s = skeleton("0.3.0", "0.3.0-rc.2");
    // Assert
    const [en = "", ja = ""] = s.split(`\n${SEPARATOR}\n`);
    for (const h of CHANGE_SECTIONS_EN) expect(en).toContain(`${h}\n`);
    for (const h of CHANGE_SECTIONS) expect(ja).toContain(`${h}\n`);
    expect(en).toContain("## For users of 0.3.0-rc.2");
    expect(ja).toContain("## 0.3.0-rc.2 をお使いの方へ");
    expect(en.endsWith(FOOTER_EN)).toBe(true);
    expect(s.endsWith(FOOTER)).toBe(true);
    expect(validate("0.3.0", s)).toEqual([`埋めていない箇所「${TODO}」が残っています`]);
  });

  it("パッチのひな形は、どちらの言語も不具合の修正とその他だけ", () => {
    // Act
    const s = skeleton("0.3.1", "0.3.0");
    // Assert
    expect(s).not.toContain("## New features");
    expect(s).not.toContain("## 新しい機能");
    expect(s).toContain("## Bug fixes");
  });

  it("形の正しいノートは問題が無い（前の版の節あり・CRLF）", () => {
    // Arrange
    const withUpgrade = bilingual(
      "0.3.0",
      "## Bug fixes\n\n- Names: renaming works again\n\n## For users of 0.3.0-rc.2\n\n- Files open as before\n\n",
      "## 不具合の修正\n\n- 名前：正しく変わるようになりました\n\n## 0.3.0-rc.2 をお使いの方へ\n\n- そのまま開けます\n\n",
    );
    // Act・Assert
    expect(validate("0.3.0", bilingual())).toEqual([]);
    expect(validate("0.3.0", withUpgrade)).toEqual([]);
    expect(validate("0.3.0", bilingual().replace(/\n/g, "\r\n"))).toEqual([]);
  });

  it("日本語だけのノートは、境目が無いとして落ちる（異常系）", () => {
    // Act・Assert
    expect(validate("0.3.0", good("0.3.0"))).toEqual(["英語の部分と日本語の部分の間に「---」の行を置いてください（英語を先に）"]);
  });

  it("英語の部分の誤りは「英語の部分：」を付けて知らせる（異常系）", () => {
    // Arrange
    const text = bilingual("0.3.0", "## 改善\n\n- a\n\n").replace("Summary.\n\n", "");
    // Act
    const problems = validate("0.3.0", text);
    // Assert
    expect(problems).toEqual([
      "英語の部分：1 行目の後に、この版の要約を 1 段落で書いてください",
      "英語の部分：決まっていない節があります：## 改善（使えるのは「## New features」「## Improvements」「## Bug fixes」「## Other」と「## For users of <前の版>」）",
      "英語の部分：要約の次に、変更の節（「## New features」「## Improvements」「## Bug fixes」「## Other」のどれか）を 1 つ以上書いてください",
      "英語と日本語で変更の節がそろっていません（英語：無し、日本語：## 不具合の修正）",
    ]);
  });

  it("英語の決まった部分を変えれば落ちる（異常系）", () => {
    // Act
    const problems = validate("0.3.0", bilingual().replace("no warranty", "a warranty"));
    // Assert
    expect(problems).toEqual(["英語の部分：最後は決まった部分（Notes・Trademarks・License）をそのまま付けてください（release-notes-cli.ts new で入ります）"]);
  });

  it("片方だけに足した項目を知らせる（異常系）", () => {
    // Arrange
    const text = bilingual("0.3.0", undefined, "## 不具合の修正\n\n- 名前：直りました\n- 色：直りました\n\n");
    // Act・Assert
    expect(validate("0.3.0", text)).toEqual(["「## Bug fixes」と「## 不具合の修正」の項目の数が違います（英語 1、日本語 2）"]);
  });

  it("前の版（BILINGUAL_FROM より前）の日本語だけのノートは、そのまま通る（境界値）", () => {
    // Act・Assert
    expect(validate("0.3.0-rc.1", good("0.3.0-rc.1"))).toEqual([]);
  });
});
