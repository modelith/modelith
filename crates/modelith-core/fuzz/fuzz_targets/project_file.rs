//! プロジェクトのファイル（`modelith.json`）を、どんなテキストでも落ちずに読むか。
//! 読めたものは、書き出してもう一度読むと同じ設定に戻ることを確かめる。
#![no_main]

use libfuzzer_sys::fuzz_target;
use modelith_core::project_file::{parse, to_text};

fuzz_target!(|text: &str| {
    let parsed = parse(text);
    let Some(project) = parsed.project else { return };
    let again = parse(&to_text(&project));
    // 書き出して読み直しても変わらない
    assert_eq!(again.project.as_ref(), Some(&project));
});
