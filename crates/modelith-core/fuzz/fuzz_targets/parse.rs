//! テキストの読み取り（字句 → 構文 → 投影 → モデル → ルールの検査）を、どんなテキストでも落ちずに終えるか。
//! あわせて、構文木がテキストをそのまま保つことと、誤りの位置がテキストの中にあることを確かめる。
#![no_main]

use libfuzzer_sys::fuzz_target;
use modelith_core::model::build;
use modelith_core::project::project;
use modelith_core::rules::check_text;
use modelith_core::syntax::parse;

fuzz_target!(|text: &str| {
    let p = parse(text);
    // 構文木はテキストをそのまま保つ
    assert_eq!(p.syntax().to_string(), text);
    assert!(p.errors().iter().all(|e| e.offset <= text.len()));
    let r = project(text, &p);
    let m = build(&r);
    let utf16_len = text.encode_utf16().count();
    assert!(m.problems.iter().all(|x| x.pos <= utf16_len));
    // ほかのファイルと合わせて読む道も通す（同じテキストを 2 つ目のファイルとして渡す）
    check_text(text, &[text], &[]);
});
