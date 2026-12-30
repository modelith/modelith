// リリースノートの定型（純粋関数）。ファイルの読み書きは release-notes-cli.ts が行う。
// 形は docs/development/releasing.md の「リリースノート」に従う。中身（要約・変更の種類ごとの節・前の版をお使いの方へ）は人かエージェントが書き、
// 決まった部分（ご注意・商標・ライセンス）はここから入れる。
// BILINGUAL_FROM 以降の版は、英語の部分を先に、「---」の行を挟んで日本語の部分を置く（ADR-0027）。それより前の版は日本語だけ。

/** すべての版に付ける、決まった部分。変えるときはここだけを直し、新しい版から反映する。 */
export const FOOTER = `## ご注意

- 開発中の版のため、操作方法や保存形式は予告なく変わることがあります。
- 本ソフトウェアは無保証です。
- フォルダを開いてファイルを直接保存できるのは、Chrome と Edge です。
- 保存先のないファイル（新規作成したファイルやサンプル）は、ブラウザ内に下書きとして一時的に残るだけです。必要なものは「名前を付けて保存」で保存してください。

## 商標

SysML® と OMG® は Object Management Group, Inc. の登録商標、KerML™ は同社の商標です。Modelith は OMG と関係がなく、その認定・推奨も受けていません。

## ライセンス

AGPL-3.0（Modelith Plugin Exception 付き）
Copyright (C) 2026 The Modelith Authors

不具合のご報告やご要望は、[GitHub Issues](https://github.com/modelith/modelith/issues/new/choose) にお寄せください。
`;

/** 書き手が埋める箇所の印。残っていれば検査で落とす。 */
export const TODO = "（ここに書く）";

/** 変更の種類ごとの節（この順に並べる。使わない節は書かない）。 */
export const CHANGE_SECTIONS = ["## 新しい機能", "## 改善", "## 不具合の修正", "## その他"] as const;

/** パッチに書いてよい変更の節（ADR-0030。機能の追加と改善は次の版で出す）。 */
export const PATCH_SECTIONS = ["## 不具合の修正", "## その他"] as const;

/** 英語の部分の決まった部分（FOOTER と同じ中身）。変えるときは FOOTER と一緒に直す。 */
export const FOOTER_EN = `## Notes

- This is a development version. How it works and the file format may change without notice.
- This software comes with no warranty.
- Opening a folder and saving files to it directly works in Chrome and Edge.
- Files without a save location (new files and samples) are only kept as drafts in the browser for a while. Save the ones you need with 「名前を付けて保存」 (Save as).

## Trademarks

SysML® and OMG® are registered trademarks of Object Management Group, Inc., and KerML™ is a trademark of the same company. Modelith is not affiliated with OMG and is not certified or endorsed by it.

## License

AGPL-3.0 (with the Modelith Plugin Exception)
Copyright (C) 2026 The Modelith Authors

Please send bug reports and requests to [GitHub Issues](https://github.com/modelith/modelith/issues/new/choose).
`;

/** 英語の部分の変更の節（CHANGE_SECTIONS と同じ順で、1 つずつ対応する）。 */
export const CHANGE_SECTIONS_EN = ["## New features", "## Improvements", "## Bug fixes", "## Other"] as const;

/** 英語と日本語の部分の境目の行。 */
export const SEPARATOR = "---";

/** 英語と日本語を並べる最初の版（ADR-0027。メンテナの判断、2026-12-30）。これより前の版のノートは日本語だけ。 */
export const BILINGUAL_FROM = "0.3.0-rc.2";

/** 1 つの言語の部分の決まり（節の名前と決まった部分）。 */
interface Language {
  /** 変更の種類ごとの節（この順） */
  changes: readonly string[];
  /** パッチに書いてよい変更の節 */
  patch: readonly string[];
  /** 前の版を使っていた人への節の見出しの本文（`<前の版>` を版に置き換えて使う） */
  upgrade: string;
  /** 決まった部分 */
  footer: string;
  /** 決まった部分の節の呼び名（問題の文に使う） */
  footerName: string;
}

/** 日本語の部分の決まり。 */
const JA: Language = {
  changes: CHANGE_SECTIONS,
  patch: PATCH_SECTIONS,
  upgrade: "<前の版> をお使いの方へ",
  footer: FOOTER,
  footerName: "ご注意・商標・ライセンス",
};

/** 英語の部分の決まり。 */
const EN: Language = {
  changes: CHANGE_SECTIONS_EN,
  patch: ["## Bug fixes", "## Other"],
  upgrade: "For users of <前の版>",
  footer: FOOTER_EN,
  footerName: "Notes・Trademarks・License",
};

/**
 * 版（SemVer。`0.1.0-alpha.3` など）の形か。
 *
 * @param v 調べる文字列
 * @returns `数.数.数` に、任意で `-段階`（英数字と `.`）が付いた形なら true
 * @example
 * isVersion("0.1.0-alpha.4") // → true
 * isVersion("v0.1.0")        // → false（先頭の v は付けない）
 */
export const isVersion = (v: string): boolean => /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(v);

/**
 * 段階の付いた版（alpha・beta・rc）か。GitHub のリリースではプレリリースにする。
 *
 * @param v 版（`isVersion` が true になる形）
 * @returns `-` を含めば true
 * @example
 * isPrerelease("0.1.0-rc.1") // → true
 * isPrerelease("0.1.0")      // → false
 */
export const isPrerelease = (v: string): boolean => v.includes("-");

/**
 * 英語と日本語を並べる版か（BILINGUAL_FROM 以降）。
 *
 * @param v 版（`isVersion` が true になる形）
 * @returns BILINGUAL_FROM と同じか新しければ true
 * @example
 * isBilingual("0.3.0")      // → true
 * isBilingual("0.3.0-rc.1") // → false（日本語だけで出した版）
 */
export const isBilingual = (v: string): boolean => compareVersions(v, BILINGUAL_FROM) >= 0;

/**
 * パッチの版（`X.Y.Z` で Z が 1 以上）か。パッチは不具合の修正だけを、段階を付けずに出す（ADR-0030）。
 *
 * @param v 版（`isVersion` が true になる形）
 * @returns PATCH の数が 1 以上なら true（段階の有無は問わない）
 * @example
 * isPatch("0.2.1")      // → true
 * isPatch("0.2.1-rc.1") // → true（段階が付いていても、パッチの番号）
 * isPatch("0.3.0")      // → false
 */
export const isPatch = (v: string): boolean => /^\d+\.\d+\.[1-9]\d*(-|$)/.test(v);

/**
 * 版の決まり（ADR-0030）に合わない点を返す。パッチには段階（alpha・beta・rc）を付けない。
 *
 * @param version 調べる版（`isVersion` が true になる形）
 * @returns 直すべきこと（画面にそのまま出す文）。合っていれば空
 * @example
 * versionProblems("0.2.1")      // → []
 * versionProblems("0.3.0-rc.1") // → []
 * versionProblems("0.2.1-rc.1") // → ["パッチ（0.2.1）には rc などの段階を付けず、0.2.1 として出してください（ADR-0030）"]
 */
export function versionProblems(version: string): string[] {
  if (!isPatch(version) || !isPrerelease(version)) return [];
  const base = version.slice(0, version.indexOf("-"));
  return [`パッチ（${base}）には rc などの段階を付けず、${base} として出してください（ADR-0030）`];
}

/**
 * 1 つの言語の部分のひな形（要約・変更の節・前の版の節・決まった部分）を作る。
 *
 * @param lang 言語の決まり
 * @param version 出す版
 * @param previous 直前の版。あれば前の版の節を入れる
 * @returns Markdown（1 行目の見出しは含まない）
 * @example
 * part(JA, "0.2.1", "0.2.0") // → "（ここに書く）\n\n## 不具合の修正\n…## 0.2.0 をお使いの方へ\n…" + FOOTER
 */
function part(lang: Language, version: string, previous?: string): string {
  const upgrade = previous ? `## ${lang.upgrade.replace("<前の版>", previous)}\n\n- ${TODO}\n\n` : "";
  const sections = isPatch(version) ? lang.patch : lang.changes;
  const changes = sections.map((h) => `${h}\n\n- ${TODO}：${TODO}\n\n`).join("");
  return `${TODO}\n\n${changes}${upgrade}${lang.footer}`;
}

/**
 * 新しい版のリリースノートのひな形を作る。書き手が埋める箇所には「（ここに書く）」を入れる。
 *
 * @param version 出す版
 * @param previous 直前の版。あれば前の版を使っていた人への節を入れる
 * @returns 見出しの後に、言語ごとの部分（要約・変更の種類ごとの節（使わない節は書き手が消す）・（前の版の節）・決まった部分）を並べた Markdown。
 *   BILINGUAL_FROM 以降の版は英語の部分、「---」の行、日本語の部分の順。それより前は日本語の部分だけ。
 *   節は 4 つすべて。パッチ（`isPatch`）だけは「不具合の修正」と「その他」の 2 つ
 * @example
 * skeleton("0.3.0", "0.3.0-rc.2")
 * // → "# Modelith 0.3.0\n\n（ここに書く）\n\n## New features\n…## For users of 0.3.0-rc.2\n…" + FOOTER_EN + "\n---\n\n（ここに書く）\n\n## 新しい機能\n…" + FOOTER
 * skeleton("0.1.0-alpha.4", "0.1.0-alpha.3")
 * // → "# Modelith 0.1.0-alpha.4\n\n（ここに書く）\n\n## 新しい機能\n…## 0.1.0-alpha.3 をお使いの方へ\n…" + FOOTER
 */
export function skeleton(version: string, previous?: string): string {
  const head = `# Modelith ${version}\n\n`;
  if (!isBilingual(version)) return head + part(JA, version, previous);
  return `${head}${part(EN, version, previous)}\n${SEPARATOR}\n\n${part(JA, version, previous)}`;
}

/**
 * リリースノートの形を確かめ、問題を返す（空なら合格）。
 * 1 行目が `# Modelith <版>`。BILINGUAL_FROM 以降の版は、英語の部分・「---」の行・日本語の部分の順に並べ、
 * それより前の版は日本語の部分だけ。どの部分も、要約の段落、変更の種類ごとの節（この順で 1 つ以上、それぞれ箇条書き）、
 * 任意で前の版を使っていた人への節、最後に決まった部分。英語と日本語は、同じ節に同じ数の項目を並べる。
 * パッチ（`isPatch`）は、段階を付けず、変更の節は「不具合の修正」と「その他」だけ（ADR-0030）。
 *
 * @param version ノートの版（1 行目と比べる）
 * @param text ノートの全文（改行は LF でも CRLF でもよい）
 * @returns 直すべきことの一覧（画面にそのまま出す文）。形が正しければ空
 * @example
 * validate("0.1.0-alpha.4", skeleton("0.1.0-alpha.4")) // → ["埋めていない箇所「（ここに書く）」が残っています"]
 * validate("0.3.0", "# Modelith 0.3.0\n\n要約。\n…")  // → ["英語の部分と日本語の部分の間に「---」の行を置いてください（英語を先に）"]
 */
export function validate(version: string, text: string): string[] {
  const problems: string[] = [];
  const body = text.replace(/\r\n/g, "\n");
  const lines = body.split("\n");
  problems.push(...versionProblems(version));
  if (lines[0] !== `# Modelith ${version}`) problems.push(`1 行目は「# Modelith ${version}」にしてください`);
  if (!isBilingual(version)) {
    problems.push(...partProblems(JA, version, lines.slice(1)));
  } else {
    const sep = lines.indexOf(SEPARATOR);
    if (sep < 0) {
      problems.push(`英語の部分と日本語の部分の間に「${SEPARATOR}」の行を置いてください（英語を先に）`);
    } else {
      const [en, ja] = [lines.slice(1, sep), lines.slice(sep + 1)];
      problems.push(...partProblems(EN, version, en).map((p) => `英語の部分：${p}`));
      problems.push(...partProblems(JA, version, ja).map((p) => `日本語の部分：${p}`));
      problems.push(...pairProblems(en, ja));
    }
  }
  if (body.includes(TODO)) problems.push(`埋めていない箇所「${TODO}」が残っています`);
  return problems;
}

/**
 * 1 つの言語の部分の形を確かめる。
 *
 * @param lang 言語の決まり
 * @param version ノートの版
 * @param lines 部分の行（1 行目の見出しと「---」の行は含まない）
 * @returns 直すべきことの一覧。形が正しければ空
 * @example
 * partProblems(JA, "0.2.1", ["", "要約。", "", "## 不具合の修正", "", "- a：直りました", "", ...FOOTER.split("\n")]) // → []
 */
function partProblems(lang: Language, version: string, lines: string[]): string[] {
  const problems: string[] = [];
  const firstSection = lines.findIndex((l) => l.startsWith("## "));
  const summary = lines.slice(0, firstSection < 0 ? undefined : firstSection).join("\n").trim();
  if (!summary) problems.push("1 行目の後に、この版の要約を 1 段落で書いてください");
  const sections = lines.filter((l) => l.startsWith("## "));
  const footerSections = lang.footer.split("\n").filter((l) => l.startsWith("## "));
  const own = sections.slice(0, sections.length - footerSections.length);
  const isChange = (h: string): boolean => lang.changes.includes(h);
  const upgradeRe = new RegExp(`^## ${lang.upgrade.replace("<前の版>", "\\d+\\.\\d+\\.\\d+\\S*")}$`);
  const isUpgrade = (h: string): boolean => upgradeRe.test(h);
  const names = lang.changes.map((h) => `「${h}」`).join("");
  const extra = own.filter((h) => !isChange(h) && !isUpgrade(h));
  if (extra.length) problems.push(`決まっていない節があります：${extra.join("、")}（使えるのは${names}と「## ${lang.upgrade}」）`);
  const changes = own.filter(isChange);
  if (!changes.length) problems.push(`要約の次に、変更の節（${names}のどれか）を 1 つ以上書いてください`);
  const notForPatch = isPatch(version) ? changes.filter((h) => !lang.patch.includes(h)) : [];
  if (notForPatch.length) {
    problems.push(`パッチには不具合の修正だけを入れます。${notForPatch.join("、")}は次の版で出してください（ADR-0030）`);
  }
  const known = own.filter((h) => isChange(h) || isUpgrade(h));
  const rank = (h: string): number => (isChange(h) ? lang.changes.indexOf(h) : lang.changes.length);
  if (known.some((h, i) => i > 0 && rank(h) <= rank(known[i - 1] ?? ""))) {
    const order = [...lang.changes.map((h) => h.slice(3)), lang.upgrade].join("・");
    problems.push(`節は「${order}」の順に、1 つずつ並べてください`);
  }
  for (const h of changes) {
    if (!sectionBody(lines, h).some((l) => l.startsWith("- "))) problems.push(`「${h}」に箇条書き（- ）を 1 つ以上書いてください`);
  }
  if (!lines.join("\n").endsWith(lang.footer)) {
    problems.push(`最後は決まった部分（${lang.footerName}）をそのまま付けてください（release-notes-cli.ts new で入ります）`);
  }
  return problems;
}

/**
 * 英語と日本語の部分が、同じ節に同じ数の項目を並べているかを確かめる（片方だけ直した食い違いを見つける）。
 *
 * @param en 英語の部分の行
 * @param ja 日本語の部分の行
 * @returns 食い違いの一覧。そろっていれば空
 * @example
 * pairProblems(["## Bug fixes", "- a"], ["## 不具合の修正", "- a", "- b"])
 * // → ["「## Bug fixes」と「## 不具合の修正」の項目の数が違います（英語 1、日本語 2）"]
 */
function pairProblems(en: string[], ja: string[]): string[] {
  const kinds = (lines: string[], lang: Language): number[] => lang.changes.flatMap((h, i) => (lines.includes(h) ? [i] : []));
  const [ke, kj] = [kinds(en, EN), kinds(ja, JA)];
  if (ke.join() !== kj.join()) {
    const list = (ks: number[], lang: Language) => ks.map((i) => lang.changes[i]).join("、") || "無し";
    return [`英語と日本語で変更の節がそろっていません（英語：${list(ke, EN)}、日本語：${list(kj, JA)}）`];
  }
  const count = (lines: string[], h: string): number => sectionBody(lines, h).filter((l) => l.startsWith("- ")).length;
  return ke.flatMap((i) => {
    const [he, hj] = [EN.changes[i] ?? "", JA.changes[i] ?? ""];
    const [ne, nj] = [count(en, he), count(ja, hj)];
    return ne === nj ? [] : [`「${he}」と「${hj}」の項目の数が違います（英語 ${ne}、日本語 ${nj}）`];
  });
}

/**
 * 見出しの節の本文の行を取り出す。
 *
 * @param lines ノートの行
 * @param heading 見出しの行（`## 改善` など。完全に一致するもの）
 * @returns 見出しの次の行から、次の `## ` 見出しの手前までの行。見出しが無ければ空
 * @example
 * sectionBody(["## 改善", "- a", "## 商標"], "## 改善") // → ["- a"]
 * sectionBody(["## 商標"], "## 改善")                 // → []
 */
function sectionBody(lines: string[], heading: string): string[] {
  const start = lines.indexOf(heading);
  if (start < 0) return [];
  const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/**
 * 版の並び（SemVer の大小）で、`version` の直前の版を探す。
 *
 * @param version 基準の版
 * @param known 知っている版（タグとノートから集めたもの。順不同・重複してよい）
 * @returns `version` より小さい版のうち最大のもの。無ければ undefined
 * @example
 * previousVersion("0.1.0-alpha.4", ["0.1.0-alpha.2", "0.1.0-alpha.3"]) // → "0.1.0-alpha.3"
 * previousVersion("0.1.0-alpha.1", [])                                // → undefined
 */
export function previousVersion(version: string, known: string[]): string | undefined {
  return known.filter((v) => compareVersions(v, version) < 0).sort(compareVersions).pop();
}

/**
 * SemVer の大小を比べる（段階の付いた版は、付かない版より小さい。段階は `.` ごとに、数は数として比べる）。
 *
 * @param a 比べる版
 * @param b 比べる版
 * @returns a が小さければ負、等しければ 0、大きければ正（`Array.prototype.sort` にそのまま渡せる）
 * @example
 * compareVersions("0.1.0-alpha.10", "0.1.0-alpha.9") // → 正（10 > 9）
 * compareVersions("0.1.0-rc.1", "0.1.0")             // → 負（段階の付いた版が小さい）
 * compareVersions("0.1.0", "0.1.0")                  // → 0
 */
export function compareVersions(a: string, b: string): number {
  const [ca = "", pa] = a.split(/-(.*)/s);
  const [cb = "", pb] = b.split(/-(.*)/s);
  const core = (s: string) => s.split(".").map(Number);
  const [x, y] = [core(ca), core(cb)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0);
  if (pa === pb) return 0;
  if (pa === undefined) return 1;
  if (pb === undefined) return -1;
  const [ia, ib] = [pa.split("."), pb.split(".")];
  for (let i = 0; i < Math.max(ia.length, ib.length); i++) {
    const [s, t] = [ia[i], ib[i]];
    if (s === undefined) return -1;
    if (t === undefined) return 1;
    if (s === t) continue;
    const [ns, nt] = [Number(s), Number(t)];
    if (!Number.isNaN(ns) && !Number.isNaN(nt)) return ns - nt;
    return s < t ? -1 : 1;
  }
  return 0;
}
