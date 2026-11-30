//! コアの約束を、たくさんの入力で確かめるプロパティベーステスト（proptest）。
//!
//! 例を 1 つずつ書く単体テストと違い、「どんな入力でも成り立つはずの性質」を書き、入力は proptest が作る。
//! 破れる入力が見つかったら、proptest がそれを小さく縮めて示す（失敗した入力は
//! `tests/properties.proptest-regressions` に残り、次からは最初に試す。そのファイルはコミットする）。
//!
//! 確かめる性質（どれも doc コメントに書いた約束）:
//! - 字句解析：トークンの長さの和は入力の長さ。どのトークンの境目も文字の境目
//! - 構文解析：どんな入力でも止まらず、木の文字列は入力と同じ（ロスレス）。エラーの位置はテキストの中で、順に並ぶ
//! - 解析とモデル構築：同じ入力からは同じ結果になる（決定的）。モデルの位置と番号は解析結果の中を指す
//! - 位置の変換：行・列とバイトオフセットは行き来できる。UTF-16 の位置は単調に増える
//! - テキストの差分：差分を古いテキストに当てると新しいテキストになる
//!
//! 入力は 2 種類を混ぜる。何でもありの文字列（壊れた入力・多バイト文字・制御文字）と、
//! SysML v2 のキーワードと記号を並べた文字列（文法の奥まで届く入力）。

// テストの準備に失敗したら、その場で落とす
#![allow(clippy::unwrap_used, clippy::expect_used)]

use modelith_core::edit::text::{diff, utf16_of};
use modelith_core::model::build;
use modelith_core::project::project;
use modelith_core::syntax::{parse, tokenize};
use modelith_core::{LineCol, LineIndex};
use proptest::prelude::*;

/// 並べる字句。キーワード・記号・名前・壊れた形（閉じない括弧やコメント・引用名・多バイト文字）を混ぜる。
const TOKENS: &[&str] = &[
    "package",
    "part",
    "def",
    "attribute",
    "port",
    "item",
    "in",
    "out",
    "requirement",
    "satisfy",
    "by",
    "verify",
    "state",
    "action",
    "transition",
    "first",
    "then",
    "accept",
    "entry",
    "flow",
    "from",
    "to",
    "connect",
    "interface",
    "end",
    "enum",
    "view",
    "expose",
    "filter",
    "doc",
    "message",
    "perform",
    "import",
    "alias",
    "private",
    "#Phase",
    "@",
    "{",
    "}",
    "(",
    ")",
    "[",
    "]",
    ";",
    ":",
    "::",
    ":>",
    ":>>",
    "~",
    ".",
    ",",
    "=",
    ":=",
    "*",
    "**",
    "<'R1'>",
    "'q n'",
    "'",
    "/*",
    "*/",
    "//",
    "\"s\"",
    "1.5",
    "A",
    "B",
    "Pt",
    "日本語",
    "🚀",
    "\n",
    "\t",
];

/// SysML v2 らしい入力：字句を 0〜80 個、空白・改行・なしのどれかでつないだ文字列。
fn sysml_like() -> impl Strategy<Value = String> {
    prop::collection::vec(
        (
            prop::sample::select(TOKENS),
            prop::sample::select(&[" ", "", "\n"][..]),
        ),
        0..80,
    )
    .prop_map(|parts| parts.into_iter().flat_map(|(t, s)| [t, s]).collect())
}

/// 何でもありの入力と、SysML v2 らしい入力を半々で作る。
fn any_text() -> impl Strategy<Value = String> {
    prop_oneof![any::<String>(), sysml_like()]
}

proptest! {
    #[test]
    fn tokens_cover_the_whole_text_on_char_boundaries(text in any_text()) {
        // Arrange・Act
        let (tokens, errors) = tokenize(&text);
        // Assert
        let mut at = 0;
        for t in &tokens {
            prop_assert!(t.len > 0, "長さ 0 のトークン");
            at += t.len;
            prop_assert!(text.is_char_boundary(at));
        }
        prop_assert_eq!(at, text.len());
        prop_assert!(errors.iter().all(|e| e.offset <= text.len()));
    }

    #[test]
    fn parse_is_lossless_and_errors_stay_in_text(text in any_text()) {
        // Arrange・Act
        let p = parse(&text);
        // Assert
        prop_assert_eq!(p.syntax().to_string(), text.as_str());
        let offsets: Vec<usize> = p.errors().iter().map(|e| e.offset).collect();
        prop_assert!(offsets.iter().all(|&o| o <= text.len()));
        prop_assert!(offsets.is_sorted());
        prop_assert!(p.comments().iter().all(|&(s, e)| s <= e && e <= text.len()));
    }

    #[test]
    fn parse_and_model_are_deterministic(text in sysml_like()) {
        // Arrange
        let run = || {
            let r = project(&text, &parse(&text));
            let m = build(&r);
            (r, m)
        };
        // Act
        let first = run();
        let second = run();
        // Assert
        prop_assert_eq!(first, second);
    }

    #[test]
    fn model_points_inside_the_parse_result(text in sysml_like()) {
        // Arrange
        let r = project(&text, &parse(&text));
        let utf16_len = text.encode_utf16().count();
        // Act
        let m = build(&r);
        // Assert
        prop_assert!(m.problems.iter().all(|x| x.pos <= utf16_len));
        prop_assert!(m.nodes.iter().all(|n| n.entry < r.entries.len()));
        prop_assert!(m.edges.iter().all(|e| e.rel.is_none_or(|i| i < r.rels.len())));
    }

    #[test]
    fn line_col_and_offset_round_trip(text in any_text(), pick in any::<prop::sample::Index>()) {
        // Arrange（文字の境目から 1 つ選ぶ。末尾も含む）
        let boundaries: Vec<usize> = (0..=text.len()).filter(|&i| text.is_char_boundary(i)).collect();
        let offset = *pick.get(&boundaries);
        let index = LineIndex::new(&text);
        // Act
        let pos = index.line_col(offset).expect("文字の境目は行・列にできる");
        // Assert
        prop_assert_eq!(index.offset(pos), Some(offset));
    }

    #[test]
    fn line_col_rejects_offsets_past_the_end(text in any_text(), extra in 1usize..8) {
        // Arrange
        let index = LineIndex::new(&text);
        // Act
        let pos = index.line_col(text.len() + extra);
        // Assert
        prop_assert_eq!(pos, None);
    }

    #[test]
    fn offset_rejects_lines_past_the_end(text in any_text(), col in 0u32..4) {
        // Arrange（行の数は改行の数 + 1。それを超える行は無い）
        let lines = u32::try_from(text.matches('\n').count() + 1).unwrap();
        let index = LineIndex::new(&text);
        // Act
        let offset = index.offset(LineCol { line: lines, col });
        // Assert
        prop_assert_eq!(offset, None);
    }

    #[test]
    fn utf16_positions_grow_with_the_byte_offset(text in any_text(), a in 0usize..256, b in 0usize..256) {
        // Arrange
        let (lo, hi) = (a.min(b), a.max(b));
        // Act
        let (x, y) = (utf16_of(&text, lo), utf16_of(&text, hi));
        // Assert
        prop_assert!(x <= y);
        prop_assert!(y <= text.encode_utf16().count());
    }

    #[test]
    fn diff_applied_to_old_gives_new(old in any_text(), new in any_text()) {
        // Arrange
        let old16: Vec<u16> = old.encode_utf16().collect();
        // Act
        let d = diff(&old, &new);
        // Assert
        match d {
            None => prop_assert_eq!(&old, &new),
            Some((start, end, text)) => {
                prop_assert!(start <= end && end <= old16.len());
                let applied: Vec<u16> = old16[..start]
                    .iter()
                    .copied()
                    .chain(text.encode_utf16())
                    .chain(old16[end..].iter().copied())
                    .collect();
                prop_assert_eq!(String::from_utf16(&applied).expect("サロゲートの途中で切らない"), new);
            }
        }
    }
}
