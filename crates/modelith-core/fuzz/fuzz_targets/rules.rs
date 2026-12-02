//! プラグインのチェックルール（`rules.yaml`）を、どんなテキストでも落ちずに読み、モデルに当てられるか。
#![no_main]

use std::collections::BTreeMap;

use libfuzzer_sys::fuzz_target;
use modelith_core::rules::check_text;
use modelith_core::rules::load_plugin_files;

/// ルールのファイルを 1 つだけ持つ、正しいマニフェスト。
const MANIFEST: &str = r#"{
  "id": "org.example.fuzz",
  "name": "fuzz",
  "version": "0.1.0",
  "apiVersion": "0",
  "runtime": "rules",
  "license": "MIT",
  "contributes": { "rules": ["rules.yaml"] }
}"#;

/// ルールを当てるモデル。要求・部品・満たす関係・検証の関係・ポートを 1 つずつ含む。
const MODEL: &str = "package P {\n  requirement def R1;\n  part def Lamp { port p; }\n  part def L2;\n  satisfy R1 by Lamp;\n  verification def V { verify R1; }\n}\n";

fuzz_target!(|yaml: &str| {
    let files = BTreeMap::from([
        ("modelith-plugin.json".to_owned(), MANIFEST.to_owned()),
        ("rules.yaml".to_owned(), yaml.to_owned()),
    ]);
    let plugin = load_plugin_files("org.example.fuzz", &files);
    check_text(MODEL, &[], &[plugin]);
});
