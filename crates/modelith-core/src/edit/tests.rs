//! 図の操作の単体テスト。テキストに意図を当て、編集後のテキストを比べる（ADR-0016）。
//! 画面からの振る舞いは e2e テストで確かめる。

use super::more::sysml_name;
use super::text::{Target, diff, indent_at, insert_into, line_start, remove_range, utf16_of};
use super::*;

/// UTF-16 の位置の編集を適用する。
fn apply(text: &str, edits: &[TextEdit]) -> String {
    let mut u: Vec<u16> = text.encode_utf16().collect();
    for e in edits.iter().rev() {
        u.splice(e.start..e.end, e.text.encode_utf16());
    }
    String::from_utf16_lossy(&u)
}

fn run(text: &str, json: &str) -> (String, Outcome) {
    let intent: Intent = serde_json::from_str(json).unwrap_or_else(|e| panic!("{json}: {e}"));
    let out = edit(text, &intent).unwrap_or_else(|e| panic!("{json}: {e}"));
    (apply(text, &out.edits), out)
}

fn refused(text: &str, json: &str) -> Message {
    let intent: Intent = serde_json::from_str(json).unwrap_or_else(|e| panic!("{json}: {e}"));
    edit(text, &intent).expect_err(json)
}

/// 光らせる範囲の文字列（編集後のテキストの UTF-16 の位置）。
fn flashed(text: &str, out: &Outcome) -> String {
    let [a, b] = out.flash.expect("光らせる範囲");
    String::from_utf16_lossy(&text.encode_utf16().collect::<Vec<_>>()[a..b])
}

// ---- 括弧が閉じていないテキスト ----

#[test]
fn edits_are_refused_while_braces_or_comments_are_open() {
    // 同値分割：閉じ括弧が無い・閉じていないコメント・閉じが多い。どれも書く場所を取り違えるので断る（#222）
    for text in [
        "package G {\n    part def A;\n    requirement def R;\n",
        "package G {\n    part def A;\n    /* note\n}\n",
        "package G {\n    part def A;\n}\n}\n",
    ] {
        // Act
        let why = refused(text, r#"{"op":"addNode","kind":"requirement def"}"#);
        // Assert
        assert_eq!(why, Message::new("edit.unbalanced"), "{text}");
    }
}

#[test]
fn braces_inside_comments_and_strings_do_not_count() {
    // Arrange（境界値：コメント・文字列の中の括弧は数えない）
    let text = "package G {\n    /* { */\n    part def A { doc /* } */ }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"addNode","kind":"part def"}"#);
    // Assert
    assert!(
        after.ends_with("    part def NewPart {\n    }\n}\n"),
        "{after}"
    );
}

// ---- 要素の追加 ----

#[test]
fn add_node_puts_definition_in_package_of_same_kind() {
    // Arrange（同じ種類が最後に置かれた package に入れる）
    let text = "package A {\n    part def X;\n}\npackage B {\n    requirement def R;\n}\n";
    // Act
    let (after, out) = run(text, r#"{"op":"addNode","kind":"requirement def"}"#);
    // Assert
    assert_eq!(
        after,
        "package A {\n    part def X;\n}\npackage B {\n    requirement def R;\n    requirement def NewRequirement {\n        doc /* ここに要求文を書く */\n    }\n}\n"
    );
    assert_eq!(out.select.as_deref(), Some("NewRequirement"));
    assert!(flashed(&after, &out).contains("requirement def NewRequirement {"));
}

#[test]
fn add_node_picks_unused_name() {
    // Arrange（境界値：NewPart も NewPart2 も使われている）
    let text = "package P { part def NewPart; part def NewPart2; }";
    // Act
    let (_, out) = run(text, r#"{"op":"addNode","kind":"part def"}"#);
    // Assert
    assert_eq!(out.select.as_deref(), Some("NewPart3"));
}

#[test]
fn add_node_writes_phase_only_when_not_inherited() {
    // Arrange
    let defs = "enum def K { enum a; enum b; } metadata def Phase { attribute stage : K; }";
    let text =
        format!("package P {{ {defs} }}\npackage Q {{ @Phase {{ stage = K::a; }} part def X; }}\n");
    // Act（Q は a を継いでいる。a を書かず、b なら書く）
    let (same, _) = run(&text, r#"{"op":"addNode","kind":"part def","phase":"a"}"#);
    let (other, _) = run(&text, r#"{"op":"addNode","kind":"part def","phase":"b"}"#);
    // Assert
    assert!(
        same.contains("part def X; part def NewPart {\n    } }"),
        "{same}"
    );
    assert!(
        other.contains("part def X; part def NewPart {\n        @Phase { stage = K::b; }\n    } }"),
        "{other}"
    );
}

#[test]
fn add_node_without_package_creates_one_before_layout_comment() {
    // Arrange（package が無いファイル。配置の @layout コメントは末尾に残す）
    let text = "// メモ\n/* @layout {} */\n";
    // Act
    let (after, out) = run(
        text,
        r#"{"op":"addNode","kind":"part def","newPackage":"Model"}"#,
    );
    // Assert
    assert_eq!(
        after,
        "// メモ\n\npackage Model {\n    part def NewPart {\n    }\n}\n\n/* @layout {} */\n"
    );
    assert_eq!(out.select.as_deref(), Some("NewPart"));
}

#[test]
fn add_node_without_package_is_refused_unless_asked_to_create_one() {
    // 異常系：package が無く、作る名前も無い・作る名前が使えない
    assert_eq!(
        refused("part def A;", r#"{"op":"addNode","kind":"part def"}"#),
        Message::new("edit.element-no-package")
    );
    assert_eq!(
        refused(
            "",
            r#"{"op":"addNode","kind":"part def","newPackage":"1x"}"#
        ),
        Message::new("edit.package-name-invalid")
    );
}

#[test]
fn add_usage_adds_part_with_lowercase_unique_name() {
    // Arrange
    let text = "package P { part def E; part def C { part e : E; } }";
    // Act
    let (after, out) = run(text, r#"{"op":"addUsage","ctx":"C","type":"E"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { part def E; part def C { part e : E; part e2 : E; } }"
    );
    assert_eq!(out.select.as_deref(), Some("e2"));
}

// ---- 名前の変更 ----

#[test]
fn rename_definition_changes_every_reference_but_not_comments_or_longer_names() {
    // Arrange
    let text = "package P {\n    part def Engine; // Engine の説明\n    part def Car { part e : Engine; }\n    part def EngineX;\n    part def 'Q' { part q : 'Engine'; }\n}";
    // Act
    let (after, out) = run(text, r#"{"op":"rename","key":"Engine","name":"Motor"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def Motor; // Engine の説明\n    part def Car { part e : Motor; }\n    part def EngineX;\n    part def 'Q' { part q : Motor; }\n}"
    );
    assert_eq!(out.select.as_deref(), Some("Motor"));
    assert_eq!(flashed(&after, &out), "part def Motor");
}

#[test]
fn rename_definition_keeps_value_operators_and_renames_comment_targets() {
    // Arrange（FeatureValue の `:=`・`default`、Comment の `about`。本文の中の名前は変えない）
    let text = "package P {\n    part def T;\n    part def C { attribute m : T := 1; attribute d : T default 2; }\n    comment about T /* T の説明 */\n}";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"T","name":"U"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def U;\n    part def C { attribute m : U := 1; attribute d : U default 2; }\n    comment about U /* T の説明 */\n}"
    );
}

#[test]
fn rename_usage_keeps_initial_and_default_operators() {
    // Arrange（境界値: 名前のすぐ後が `default`。初期値の式の中の参照も変える）
    let text = "package P { part def E; part def C { part e := f; part f : E default e; } }";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"u:f","ctx":"C","name":"g"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { part def E; part def C { part e := g; part g : E default e; } }"
    );
}

#[test]
fn rename_usage_changes_declaration_and_paths_only() {
    // Arrange（使用の名前は、宣言と「名前.」の参照だけを変える。型の名前や a.e の e は変えない）
    let text = "package P { part def E { port e; } part def C { part e : E; part f : E; flow from e.e to f.e; } }";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"u:e","ctx":"C","name":"g"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { part def E { port e; } part def C { part g : E; part f : E; flow from g.e to f.e; } }"
    );
}

#[test]
fn rename_state_changes_transition_sources_and_targets() {
    // Arrange（遷移の元 `first a`・省略形の `then a`・`accept … then a` のどれも、状態 a を指す。#221）
    let text = "package D {\n    attribute def E;\n    state def S {\n        entry; then a;\n        state a;\n        state c;\n        transition first a accept E then c;\n        transition t3 first c then a;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"s:a","name":"aa","ctx":"S"}"#);
    // Assert
    assert_eq!(
        after,
        "package D {\n    attribute def E;\n    state def S {\n        entry; then aa;\n        state aa;\n        state c;\n        transition first aa accept E then c;\n        transition t3 first c then aa;\n    }\n}\n"
    );
}

#[test]
fn rename_usage_changes_references_in_values_and_specializations() {
    // Arrange（属性の値の式・`:>` の参照も変える。`k.a` は k の型 D の a を指すので変える。#267）
    let text = "package P { part def D { attribute a : Real; attribute u : Real = a * 2; attribute f :> a; part k : D; attribute w = k.a; } }";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"u:a","ctx":"D","name":"z"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { part def D { attribute z : Real; attribute u : Real = z * 2; attribute f :> z; part k : D; attribute w = k.z; } }"
    );
}

#[test]
fn rename_flash_follows_earlier_renamed_references() {
    // Arrange（境界値：宣言より前に参照がある。光らせる範囲が、ずれた後の宣言を指す）
    let text = "package P { part def C { part a : Long; } part def Long; }";
    // Act
    let (after, out) = run(text, r#"{"op":"rename","key":"Long","name":"L"}"#);
    // Assert
    assert_eq!(flashed(&after, &out), "part def L");
}

#[test]
fn rename_writes_non_basic_names_as_quoted_names() {
    // Arrange（同値分割：日本語・空白を含む・数字で始まる・予約語。引用名の参照も、新しい名前の引用名で書く。短い名前は変えない）
    let text = "package P {\n    requirement def <'Kettle'> Kettle;\n    part def C { part k : Kettle; part q : 'Kettle'; }\n}";
    // Act
    let (jp, out) = run(
        text,
        r#"{"op":"rename","key":"Kettle","name":" 電気 ケトル "}"#,
    );
    let (num, _) = run(text, r#"{"op":"rename","key":"Kettle","name":"1A"}"#);
    let (kw, _) = run(text, r#"{"op":"rename","key":"Kettle","name":"part"}"#);
    // Assert
    assert_eq!(
        jp,
        "package P {\n    requirement def <'Kettle'> '電気 ケトル';\n    part def C { part k : '電気 ケトル'; part q : '電気 ケトル'; }\n}"
    );
    assert_eq!(out.select.as_deref(), Some("電気 ケトル"));
    assert_eq!(
        flashed(&jp, &out),
        "requirement def <'Kettle'> '電気 ケトル'"
    );
    assert!(num.contains("part k : '1A'; part q : '1A';"), "{num}");
    assert!(kw.contains("part k : 'part';"), "{kw}");
}

#[test]
fn rename_from_a_quoted_name_back_to_a_basic_name() {
    // Arrange（引用名の定義と使用を、基本名に戻す。宣言も参照も基本名で書き、引用符を外す（#244））
    let text = "package P { part def '電気 ケトル'; part def C { part '中の 部品' : '電気 ケトル'; flow from '中の 部品'.p to x.q; } }";
    // Act
    let (def, _) = run(
        text,
        r#"{"op":"rename","key":"電気 ケトル","name":"Kettle"}"#,
    );
    let (usage, _) = run(
        text,
        r#"{"op":"rename","key":"u:中の 部品","ctx":"C","name":"inner"}"#,
    );
    // Assert
    assert_eq!(
        def,
        "package P { part def Kettle; part def C { part '中の 部品' : Kettle; flow from '中の 部品'.p to x.q; } }"
    );
    assert_eq!(
        usage,
        "package P { part def '電気 ケトル'; part def C { part inner : '電気 ケトル'; flow from inner.p to x.q; } }"
    );
}

#[test]
fn rename_definition_leaves_a_nested_definition_of_the_same_name() {
    // Arrange（K の中の B は外側の B を隠す。K の中の参照と K::B は内側の B を指す。#220）
    let text = "package P {\n    part def B;\n    part def K {\n        part def B;\n        part b : B;\n    }\n    part z : B;\n    part y : K::B;\n    part x : P::B;\n}\n";
    // Act
    let (outer, _) = run(text, r#"{"op":"rename","key":"B","name":"Outer"}"#);
    let (inner, _) = run(text, r#"{"op":"rename","key":"B@K","name":"Inner"}"#);
    // Assert
    assert_eq!(
        outer,
        "package P {\n    part def Outer;\n    part def K {\n        part def B;\n        part b : B;\n    }\n    part z : Outer;\n    part y : K::B;\n    part x : P::Outer;\n}\n"
    );
    assert_eq!(
        inner,
        "package P {\n    part def B;\n    part def K {\n        part def Inner;\n        part b : Inner;\n    }\n    part z : B;\n    part y : K::Inner;\n    part x : P::B;\n}\n"
    );
}

#[test]
fn rename_definition_in_a_package_still_renames_other_packages() {
    // Arrange（境界値：package に置いた定義は、ほかの package からの参照（import した名前）も変える）
    let text = "package P { part def B; }\npackage Q { import P::*; part q : B; }\n";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"B","name":"C"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { part def C; }\npackage Q { import P::*; part q : C; }\n"
    );
}

#[test]
fn rename_allows_a_name_used_only_in_another_namespace() {
    // Arrange（定義 A の名前を、中の特性の名前にできる。同じ名前空間の重なりだけを断る。#244）
    let text = "package P { part def A { part inner; } part def B; }";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"A","name":"inner"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { part def inner { part inner; } part def B; }"
    );
    assert_eq!(
        refused(text, r#"{"op":"rename","key":"A","name":"B"}"#),
        Message::new("edit.name-taken").arg("name", "B")
    );
}

#[test]
fn rename_definition_leaves_the_same_name_in_other_packages() {
    // Arrange（同じ名前の定義が、入れ子の package と、別の package にある。名前を書いた場所から解決して、選んだ定義を指すものだけを変える。#266）
    let text = "package P {\n    part def S;\n    part def Q { part s : S; }\n    package Inner { part def S; part x : S; }\n    part z : Inner::S;\n}\npackage O { part def S; part y : S; }\n";
    // Act
    let (outer, _) = run(text, r#"{"op":"rename","key":"S","name":"T"}"#);
    let (inner, _) = run(text, r#"{"op":"rename","key":"S@Inner","name":"U"}"#);
    // Assert
    assert_eq!(
        outer,
        "package P {\n    part def T;\n    part def Q { part s : T; }\n    package Inner { part def S; part x : S; }\n    part z : Inner::S;\n}\npackage O { part def S; part y : S; }\n"
    );
    assert_eq!(
        inner,
        "package P {\n    part def S;\n    part def Q { part s : S; }\n    package Inner { part def U; part x : U; }\n    part z : Inner::U;\n}\npackage O { part def S; part y : S; }\n"
    );
}

#[test]
fn rename_is_refused_for_bad_or_used_names_and_noop_for_same_name() {
    // 同値分割：使えない名前・既にある名前・同じ名前
    let text = "package P { part def A; part def B; }";
    assert_eq!(
        refused(text, r#"{"op":"rename","key":"A","name":"it's"}"#),
        Message::new("edit.name-bad-character")
    );
    assert_eq!(
        refused(text, r#"{"op":"rename","key":"A","name":"a\nb"}"#),
        Message::new("edit.name-bad-character")
    );
    assert_eq!(
        refused(text, r#"{"op":"rename","key":"A","name":"  "}"#),
        Message::new("edit.name-empty")
    );
    assert_eq!(
        refused(text, r#"{"op":"rename","key":"A","name":"B"}"#),
        Message::new("edit.name-taken").arg("name", "B")
    );
    let (after, out) = run(text, r#"{"op":"rename","key":"A","name":"A"}"#);
    assert_eq!((after.as_str(), out.edits.len()), (text, 0));
}

#[test]
fn unknown_key_is_refused() {
    // 異常系：テキストが先に変わって、要素が無くなった
    let text = "package P { part def A; }";
    assert_eq!(
        refused(text, r#"{"op":"rename","key":"Gone","name":"X"}"#),
        Message::new("edit.element-missing").arg("key", "Gone")
    );
    assert_eq!(
        refused(text, r#"{"op":"delete","keys":["u:x"],"ctx":"Gone"}"#),
        Message::new("edit.element-missing").arg("key", "Gone")
    );
}

// ---- 削除 ----

#[test]
fn delete_removes_whole_line_of_definition() {
    // Arrange
    let text = "package P {\n    part def A;\n    part def B;\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["A"]}"#);
    // Assert
    assert_eq!(after, "package P {\n    part def B;\n}\n");
}

#[test]
fn delete_note_removes_the_comment_and_keeps_the_annotated_element() {
    // Arrange（メモのキー。名前の無いメモ `note:#1` と、名前のあるメモ `note:c`）
    let text = "package P {\n    part def A;\n    comment about A /* 1 つ目 */\n    comment c about A /* 2 つ目 */\n}";
    // Act
    let (unnamed, _) = run(text, r#"{"op":"delete","keys":["note:#1"]}"#);
    let (named, _) = run(text, r#"{"op":"delete","keys":["note:c"]}"#);
    // Assert
    assert_eq!(
        unnamed,
        "package P {\n    part def A;\n    comment c about A /* 2 つ目 */\n}"
    );
    assert_eq!(
        named,
        "package P {\n    part def A;\n    comment about A /* 1 つ目 */\n}"
    );
}

#[test]
fn delete_unknown_note_is_refused() {
    // Arrange（異常系: 図に描かないメモ（相手が package）のキーは無い）
    let text = "package P { comment /* p */ }";
    // Act
    let msg = refused(text, r#"{"op":"delete","keys":["note:#1"]}"#);
    // Assert
    assert_eq!(
        msg,
        Message::new("edit.element-missing").arg("key", "note:#1")
    );
}

#[test]
fn delete_many_skips_elements_inside_other_selected_elements() {
    // Arrange（C の中の部品と C を両方選ぶ。外側だけ消す）
    let text = "package P {\n    part def A;\n    part def C {\n        part def D;\n    }\n    part def B;\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["D","C","A"]}"#);
    // Assert
    assert_eq!(after, "package P {\n    part def B;\n}\n");
}

#[test]
fn delete_edge_removes_relation_statement() {
    // Arrange
    let text = "package P {\n    part def A;\n    requirement def R;\n    satisfy R by A;\n}\n";
    let id = Doc::new(text)
        .m
        .edges
        .iter()
        .find(|e| e.kind == "satisfy")
        .map(|e| e.id.clone())
        .unwrap_or_default();
    // Act
    let (after, _) = run(text, &format!(r#"{{"op":"deleteEdge","id":"{id}"}}"#));
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def A;\n    requirement def R;\n}\n"
    );
}

#[test]
fn delete_edge_in_internal_block_diagram_uses_context_ids() {
    // Arrange（内部ブロック図の流れと、シーケンス図のメッセージ。ID は UI の views.ts と同じ）
    let text = "package P { part def E; part def C { part a : E; part b : E; flow from a to b; } \
                occurrence def S { part x : E; message m1 from x to x; } }";
    // Act
    let (ibd, _) = run(
        text,
        r#"{"op":"deleteEdge","id":"flow|u:a|u:b|#1","ctx":"C"}"#,
    );
    let (seq, _) = run(text, r#"{"op":"deleteEdge","id":"msg|0|m1","ctx":"S"}"#);
    // Assert
    assert!(
        !ibd.contains("flow from") && ibd.contains("message m1"),
        "{ibd}"
    );
    assert!(
        !seq.contains("message m1") && seq.contains("flow from"),
        "{seq}"
    );
}

/// 内部ブロック図の線の ID（図の対象 `ctx` の中）。
fn ibd_ids(text: &str, ctx: &str) -> Vec<String> {
    let d = Doc::new(text);
    let c = d.context(ctx).expect("図の対象");
    ops::context_edges(&d, c)
        .into_iter()
        .map(|(id, _)| id)
        .collect()
}

#[test]
fn internal_block_diagram_ids_cover_bindings_nary_connections_and_named_flows() {
    // Arrange（結び付け 8.2.2.13.2・n 項の接続 8.2.3.13・名前付きのフロー 8.2.2.16。ID は UI の views.ts と同じ）
    let text = "package P { part def E { port p; } flow def FD; part def C { part a : E; part b : E; part e : E; \
                bind a.p = b.p; connect (a.p, b.p, e.p); connection k connect (a, b, e); \
                flow f : FD from a.p to b.p; connect a.p to z.p; } }";
    // Act
    let ids = ibd_ids(text, "C");
    // Assert（見つからない端 z の線は除く）
    assert_eq!(
        ids,
        [
            "bind|u:a|u:b|=#1",
            "connect|j:#1|u:a|#1",
            "connect|j:#1|u:b|#1",
            "connect|j:#1|u:e|#1",
            "connect|j:k|u:a|#1",
            "connect|j:k|u:b|#1",
            "connect|j:k|u:e|#1",
            "flow|u:a|u:b|f : FD#1",
        ]
    );
}

#[test]
fn internal_block_diagram_ids_reach_parts_one_level_deeper() {
    // Arrange（入れ子の 2 段目：型の中の部品へ `a.x.p` で届く線と、部品の本体に書いた線）
    let text = "package P { part def X { port p; } part def A { port q; part x : X; part z : X; connect q to z.p; } \
                part def C { part a : A { part y : X; connect x.p to y.p; connect p to y.p; } part b : X; \
                part d : A; connect a.x.p to b.p; } }";
    // Act
    let ids = ibd_ids(text, "C");
    // Assert（型の中の接続は、同じ型の部品 a・d のそれぞれに描く）
    assert_eq!(
        ids,
        [
            "flow|u:a|u:a.z|#1",
            "flow|u:d|u:d.z|#1",
            "flow|u:a.x|u:a.y|#1",
            "flow|u:a|u:a.y|#1",
            "flow|u:a.x|u:b|#1"
        ]
    );
}

#[test]
fn ibd_ids_put_the_context_own_ports_on_the_frame() {
    // Arrange（対象そのもののポート pwr・out への線は、枠の上のポート `b:` の線（8.2.3.13））
    let text = "package P { part def E { port p; } part def C { in port pwr; out port res; part a : E; \
                connect pwr to a.p; flow from a.p to res; connect zz to a.p; } }";
    // Act
    let ids = ibd_ids(text, "C");
    let (deleted, _) = run(
        text,
        r#"{"op":"deleteEdge","id":"flow|b:pwr|u:a|#1","ctx":"C"}"#,
    );
    // Assert（ポートでも部品でもない端 zz の線は除く）
    assert_eq!(ids, ["flow|b:pwr|u:a|#1", "flow|u:a|b:res|#1"]);
    assert!(
        !deleted.contains("connect pwr to a.p;") && deleted.contains("flow from a.p to res;"),
        "{deleted}"
    );
}

#[test]
fn delete_edge_removes_a_binding_and_a_whole_nary_connection() {
    // Arrange
    let text = "package P { part def E { port p; } part def C { part a : E; part b : E; part e : E; \
                bind a.p = b.p; connect (a.p, b.p, e.p) { } } }";
    // Act
    let (no_bind, _) = run(
        text,
        r#"{"op":"deleteEdge","id":"bind|u:a|u:b|=#1","ctx":"C"}"#,
    );
    let (no_nary, _) = run(
        text,
        r#"{"op":"deleteEdge","id":"connect|j:#1|u:e|#1","ctx":"C"}"#,
    );
    // Assert（n 項の接続は、どの端の線を消しても接続ごと消す）
    assert!(
        !no_bind.contains("bind") && no_bind.contains("connect ("),
        "{no_bind}"
    );
    assert!(
        !no_nary.contains("connect (") && no_nary.contains("bind"),
        "{no_nary}"
    );
}

#[test]
fn nested_part_and_junction_keys_are_found_in_the_context() {
    // Arrange（`u:a.x` は型の中の部品、`j:k` は n 項の接続の使用）
    let text = "package P { part def X; part def A { part x : X; } part def C { part a : A; part b : X; \
                part e : X; connection k connect (a, b, e); } }";
    // Act
    let (renamed, _) = run(
        text,
        r#"{"op":"rename","key":"u:a.x","name":"w","ctx":"C"}"#,
    );
    let (deleted, _) = run(text, r#"{"op":"delete","keys":["j:k"],"ctx":"C"}"#);
    // Assert
    assert!(renamed.contains("part w : X;"), "{renamed}");
    assert!(!deleted.contains("connection k"), "{deleted}");
    assert_eq!(
        refused(text, r#"{"op":"delete","keys":["u:a.zz"],"ctx":"C"}"#),
        Message::new("edit.element-missing").arg("key", "u:a.zz")
    );
}

#[test]
fn connect_flow_to_a_nested_part_writes_its_path() {
    // Arrange（入れ子の部品 `u:a.x` へ、内部ブロック図で流れを引く）
    let text = "package P { part def X { port i; } part def A { part x : X; } part def B { port o; } \
                part def C { part a : A; part b : B; } }";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"connect","rel":"flow","from":"u:b","to":"u:a.x","fromPort":"o","toPort":"i","ctx":"C"}"#,
    );
    // Assert
    assert!(after.contains("flow from b.o to a.x.i;"), "{after}");
}

#[test]
fn ibd_ids_follow_chains_of_three_levels_into_nested_parts() {
    // Arrange（特徴の連鎖 a.x.v.p（8.2.2.6）の端は、型の中をたどった部品 u:a.x.v）
    let text = "package P { part def V { port p; } part def X { part v : V; } part def A { part x : X; } \
                part def C { part a : A; part b : V; connect a.x.v.p to b.p; } }";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"deleteEdge","id":"flow|u:a.x.v|u:b|#1","ctx":"C"}"#,
    );
    let (renamed, _) = run(
        text,
        r#"{"op":"rename","key":"u:a.x.v","name":"valve","ctx":"C"}"#,
    );
    // Assert
    assert!(!after.contains("connect a.x.v.p to b.p;"), "{after}");
    assert!(renamed.contains("part valve : V;"), "{renamed}");
}

#[test]
fn ibd_ids_resolve_quoted_part_names_at_line_ends() {
    // Arrange（接続の端の部品が引用名。引用符の中身を名前として解決し、線の ID にする（8.2.2.3。#230））
    let text = "package P { part def X { port p; } part def C { part 'x 1' : X; part y : X; connect 'x 1'.p to y.p; } }";
    // Act（その線を消せるなら、線として解決できている）
    let (after, _) = run(
        text,
        r#"{"op":"deleteEdge","id":"flow|u:x 1|u:y|#1","ctx":"C"}"#,
    );
    // Assert
    assert!(!after.contains("connect 'x 1'.p to y.p;"), "{after}");
}

#[test]
fn ibd_ids_resolve_short_names_at_line_ends() {
    // Arrange（#461。部品の型・部品・型の中の部品・ポートを短い名前で指す。線の ID は名前で決める）
    let text = "package P { part def V { port <p1> p; } part def <X1> X { part <v1> v : V; } part def C { part <a1> a : X1; part b : V; connect a1.v1.p1 to b.p; } }";
    // Act（その線を消せるなら、線として解決できている）
    let (after, _) = run(
        text,
        r#"{"op":"deleteEdge","id":"flow|u:a.v|u:b|#1","ctx":"C"}"#,
    );
    // Assert
    assert!(!after.contains("connect a1.v1.p1 to b.p;"), "{after}");
}

#[test]
fn rename_and_delete_follow_relations_written_with_a_short_name() {
    // Arrange（#461。短い名前で書いた関係：名前の変更では書き換えず、要素の削除では一緒に消す）
    let text = "package P {\n    requirement <'R-1'> bright;\n    part lamp;\n    satisfy 'R-1' by lamp;\n    satisfy bright by lamp;\n}\n";
    // Act
    let (renamed, _) = run(text, r#"{"op":"rename","key":"bright","name":"shine"}"#);
    let (deleted, _) = run(text, r#"{"op":"delete","keys":["bright"]}"#);
    // Assert
    assert_eq!(
        renamed,
        "package P {\n    requirement <'R-1'> shine;\n    part lamp;\n    satisfy 'R-1' by lamp;\n    satisfy shine by lamp;\n}\n"
    );
    assert_eq!(deleted, "package P {\n    part lamp;\n}\n");
}

#[test]
fn relations_to_a_nested_requirement_are_written_with_its_owner() {
    // Arrange（#463。持ち主の外からは名前だけでは見えないので、修飾名で書く）
    let text =
        "package P {\n    requirement a {\n        requirement b;\n    }\n    part lamp;\n}\n";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"connect","rel":"satisfy","from":"lamp","to":"b"}"#,
    );
    // Assert
    assert!(after.contains("satisfy P::a::b by lamp;"), "{after}");
}

#[test]
fn deleting_the_line_to_a_nested_requirement_removes_it_with_its_relations() {
    // Arrange（#463。線は入れ子の要求の宣言そのもの。残すと相手の無い関係になるので、一緒に消す）
    let text = "package P {\n    requirement a {\n        requirement b;\n        requirement c;\n    }\n    part lamp;\n    satisfy a::b by lamp;\n    satisfy a::c by lamp;\n}\n";
    // Act
    let (after, _) = run(text, r##"{"op":"deleteEdge","id":"comp|a|b|#1"}"##);
    // Assert
    assert_eq!(
        after,
        "package P {\n    requirement a {\n        requirement c;\n    }\n    part lamp;\n    satisfy a::c by lamp;\n}\n"
    );
}

#[test]
fn renaming_a_nested_requirement_updates_qualified_references() {
    // Arrange（#463）
    let text = "package P { requirement a { requirement b; } part lamp; satisfy a::b by lamp; }";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"b","name":"bright"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { requirement a { requirement bright; } part lamp; satisfy a::bright by lamp; }"
    );
}

#[test]
fn delete_removes_relations_and_exposes_that_point_to_the_element() {
    // Arrange（K を指す満たす関係と、作成した図の expose。宣言の中の特殊化（Car :> K）は宣言ごと消えるので残す。#239）
    let text = "package P {\n    part def K;\n    part def J;\n    part def Car :> K;\n    requirement def R;\n    satisfy R by K;\n    satisfy R by J;\n    view v {\n        expose P::K;\n        expose P::J;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["K"]}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def J;\n    part def Car :> K;\n    requirement def R;\n    satisfy R by J;\n    view v {\n        expose P::J;\n    }\n}\n"
    );
}

#[test]
fn delete_removes_unqualified_exposes_that_point_to_the_element() {
    // Arrange（修飾の無い expose。別の package の同じ名前を指す expose は残す。#266）
    let text = "package P {\n    requirement def R;\n    part def M;\n    view v1 {\n        expose R;\n        expose M;\n    }\n    view v2 { expose Q::R; }\n}\npackage Q { requirement def R; }\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["R"]}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def M;\n    view v1 {\n        expose M;\n    }\n    view v2 { expose Q::R; }\n}\npackage Q { requirement def R; }\n"
    );
}

#[test]
fn delete_removes_only_its_own_end_of_a_dependency_with_many_ends() {
    // Arrange（相手が複数ある依存。消す要素を指す相手だけを外し、ほかの関係は残す。一方の側が空になるなら文ごと消す。#266）
    let text = "package P {\n    requirement def A;\n    requirement def B;\n    requirement def C;\n    requirement def D;\n    dependency from A to B, C, D;\n    #derivation dependency from A, B to D;\n}\n";
    let cases = [
        // 並びの最後
        (
            "D",
            "package P {\n    requirement def A;\n    requirement def B;\n    requirement def C;\n    dependency from A to B, C;\n}\n",
        ),
        // 並びの途中
        (
            "C",
            "package P {\n    requirement def A;\n    requirement def B;\n    requirement def D;\n    dependency from A to B, D;\n    #derivation dependency from A, B to D;\n}\n",
        ),
        // 並びの最初（依存する側からも外す）
        (
            "B",
            "package P {\n    requirement def A;\n    requirement def C;\n    requirement def D;\n    dependency from A to C, D;\n    #derivation dependency from A to D;\n}\n",
        ),
        // 依存する側がすべて消える文は、文ごと消す
        (
            "A",
            "package P {\n    requirement def B;\n    requirement def C;\n    requirement def D;\n    #derivation dependency from B to D;\n}\n",
        ),
    ];
    for (key, want) in cases {
        // Act
        let (after, _) = run(text, &format!(r#"{{"op":"delete","keys":["{key}"]}}"#));
        // Assert
        assert_eq!(after, want, "{key}");
    }
}

#[test]
fn delete_many_removes_the_trailing_ends_of_a_dependency_together() {
    // Arrange（境界値：並びの後ろの 2 つを一度に消す。#266）
    let text = "package P {\n    part def A;\n    part def B;\n    part def C;\n    part def D;\n    dependency from A to B, C, D;\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["C","D"]}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def A;\n    part def B;\n    dependency from A to B;\n}\n"
    );
}

#[test]
fn delete_edge_with_unknown_id_is_refused() {
    assert_eq!(
        refused("package P { }", r#"{"op":"deleteEdge","id":"x"}"#),
        Message::new("edit.relation-missing")
    );
}

// ---- 関係の追加 ----

#[test]
fn connect_writes_each_relation_kind() {
    // Arrange
    let text = "package P {\n    part def A;\n    part def B;\n    requirement def R;\n    requirement def S;\n    concern def K;\n    verification def V;\n}\n";
    let cases = [
        (
            r#"{"op":"connect","rel":"comp","from":"A","to":"B"}"#,
            "part def A {\n        part b : B;\n    }",
        ),
        (
            r#"{"op":"connect","rel":"satisfy","from":"A","to":"R"}"#,
            "    satisfy R by A;\n}",
        ),
        (
            r#"{"op":"connect","rel":"verify","from":"V","to":"R"}"#,
            "verification def V {\n        objective { verify R; }\n    }",
        ),
        (
            r#"{"op":"connect","rel":"frame","from":"R","to":"K"}"#,
            "requirement def R {\n        frame concern k : K;\n    }",
        ),
        (
            r#"{"op":"connect","rel":"derive","from":"R","to":"S"}"#,
            "    #derivation dependency from R to S;\n}",
        ),
    ];
    for (json, want) in cases {
        // Act
        let (after, out) = run(text, json);
        // Assert
        assert!(after.contains(want), "{json}\n{after}");
        assert!(out.flash.is_some(), "{json}");
    }
}

#[test]
fn connect_writes_quoted_names_as_quoted_names() {
    // Arrange（同値分割：空白を含む名前・日本語の名前。どちらも引用名で書く（8.2.2.3）。#219）
    let text = "package P {\n    part def 'P one';\n    part def '部品';\n    requirement def 'R one';\n    requirement def '要求';\n    concern def 'K one';\n    verification def 'V one';\n}\n";
    let cases = [
        (
            r#"{"op":"connect","rel":"comp","from":"P one","to":"部品"}"#,
            "part '部品' : '部品';",
        ),
        (
            r#"{"op":"connect","rel":"satisfy","from":"P one","to":"R one"}"#,
            "satisfy 'R one' by 'P one';",
        ),
        (
            r#"{"op":"connect","rel":"verify","from":"V one","to":"要求"}"#,
            "objective { verify '要求'; }",
        ),
        (
            r#"{"op":"connect","rel":"frame","from":"R one","to":"K one"}"#,
            "frame concern 'k one' : 'K one';",
        ),
        (
            r#"{"op":"connect","rel":"derive","from":"R one","to":"要求"}"#,
            "#derivation dependency from 'R one' to '要求';",
        ),
    ];
    for (json, want) in cases {
        // Act
        let (after, _) = run(text, json);
        // Assert
        assert!(after.contains(want), "{json}\n{after}");
    }
}

#[test]
fn connect_flow_writes_quoted_part_and_port_names() {
    // Arrange（境界値：部品とポートの名前が引用名。経路の各段を引用名で書く。#219）
    let text = "package P { part def X { port 'p in'; } part def A { part 'x 1' : X; } part def B { port o; } \
                part def C { part 'a 1' : A; part b : B; } }";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"connect","rel":"flow","from":"u:b","to":"u:a 1.x 1","fromPort":"o","toPort":"p in","ctx":"C"}"#,
    );
    // Assert
    assert!(
        after.contains("flow from b.o to 'a 1'.'x 1'.'p in';"),
        "{after}"
    );
}

#[test]
fn connect_refuses_a_relation_that_is_already_written() {
    // Arrange（同じ満たす・導出の関係を 2 回足さない。空白の違いは同じとみなす。#244）
    let text = "package P {\n    part def A;\n    requirement def R;\n    requirement def S;\n    satisfy  R by A;\n    #derivation dependency from R to S;\n}\n";
    // Act・Assert
    for json in [
        r#"{"op":"connect","rel":"satisfy","from":"A","to":"R"}"#,
        r#"{"op":"connect","rel":"derive","from":"R","to":"S"}"#,
    ] {
        assert_eq!(
            refused(text, json),
            Message::new("edit.relation-exists"),
            "{json}"
        );
    }
    // 向きが逆の導出は別の関係
    let (after, _) = run(
        text,
        r#"{"op":"connect","rel":"derive","from":"S","to":"R"}"#,
    );
    assert!(
        after.contains("#derivation dependency from S to R;"),
        "{after}"
    );
}

#[test]
fn connect_verify_adds_to_existing_objective() {
    // Arrange
    let text = "package P { requirement def R; requirement def S; verification def V { objective { verify R; } } }";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"connect","rel":"verify","from":"V","to":"S"}"#,
    );
    // Assert
    assert_eq!(
        after,
        "package P { requirement def R; requirement def S; verification def V { objective { verify R; verify S; } } }"
    );
}

#[test]
fn connect_verify_is_refused_when_the_same_requirement_is_already_verified() {
    // 同値分割：同じ名前で書いた verify・修飾名で書いた verify（同じ要求を指す）は断る。別の要求は足せる（connect_verify_adds_to_existing_objective）。#267
    for text in [
        "package P { requirement def R; verification def V { objective { verify R; } } }",
        "package P { requirement def R; verification def V { objective { verify P::R; } } }",
    ] {
        // Act
        let why = refused(
            text,
            r#"{"op":"connect","rel":"verify","from":"V","to":"R"}"#,
        );
        // Assert
        assert_eq!(why, Message::new("edit.relation-exists"), "{text}");
    }
}

#[test]
fn connect_verify_twice_from_an_empty_verification_writes_one_objective() {
    // Arrange（境界値：1 回目で objective ができ、2 回目は同じ関係として断る）
    let text = "package P { requirement def R; verification def V; }";
    let (once, _) = run(
        text,
        r#"{"op":"connect","rel":"verify","from":"V","to":"R"}"#,
    );
    // Act
    let why = refused(
        &once,
        r#"{"op":"connect","rel":"verify","from":"V","to":"R"}"#,
    );
    // Assert
    assert_eq!(why, Message::new("edit.relation-exists"));
    assert_eq!(once.matches("verify R;").count(), 1, "{once}");
}

#[test]
fn connect_flow_between_parts_and_ports() {
    // Arrange
    let text = "package P { part def E; part def F; part def C { part e : E; part f : F; } }";
    // Act（定義どうし：両方を部品に持つ定義に書く。内部ブロック図の部品どうし：ポートつき）
    let (defs, _) = run(text, r#"{"op":"connect","rel":"flow","from":"E","to":"F"}"#);
    let (usages, _) = run(
        text,
        r#"{"op":"connect","rel":"flow","from":"u:e","to":"u:f","fromPort":"o","toPort":"i","ctx":"C"}"#,
    );
    // Assert
    assert!(defs.contains("part f : F; flow from e to f; }"), "{defs}");
    assert!(usages.contains("flow from e.o to f.i;"), "{usages}");
}

#[test]
fn connect_is_refused_when_flow_has_no_place_or_kind_is_unknown() {
    // 異常系
    let text = "package P { part def E; part def F; }";
    assert_eq!(
        refused(text, r#"{"op":"connect","rel":"flow","from":"E","to":"F"}"#),
        Message::new("edit.flow-no-common-owner")
    );
    assert_eq!(
        refused(
            text,
            r#"{"op":"connect","rel":"bogus","from":"E","to":"F"}"#
        ),
        Message::new("edit.relation-kind-unknown").arg("kind", "bogus")
    );
}

// ---- 位置 ----

#[test]
fn edits_and_flash_are_utf16_positions() {
    // Arrange（境界値：前に多バイト文字とサロゲートペアがある）
    let text = "package P {\n    // 日本語 🚀\n    part def A;\n}\n";
    // Act
    let (after, out) = run(text, r#"{"op":"rename","key":"A","name":"Bb"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    // 日本語 🚀\n    part def Bb;\n}\n"
    );
    assert_eq!(flashed(&after, &out), "part def Bb");
}

#[test]
fn diff_keeps_surrogate_pairs_whole() {
    // 境界値：同じ上位サロゲートを持つ 2 つの絵文字
    let (s, e, t) = diff("a😀b", "a😁b").unwrap_or_default();
    assert_eq!((s, e, t.as_str()), (1, 3, "😁"));
    assert_eq!(diff("same", "same"), None);
}

#[test]
fn remove_range_keeps_text_on_same_line() {
    // 同値分割：行全体・行の一部
    assert_eq!(remove_range("a\n  b;\nc", 4, 6), ("a\nc".to_owned(), 2));
    assert_eq!(remove_range("x; b; y", 3, 5), ("x; y".to_owned(), 3));
}

#[test]
fn utf16_of_counts_up_to_the_start_of_the_character() {
    // 同値分割：文字の境目・サロゲートペアの文字の途中・範囲外。境界値：0 と末尾
    assert_eq!(utf16_of("a🚀b", 0), 0);
    assert_eq!(utf16_of("a🚀b", 5), 3);
    assert_eq!(utf16_of("a🚀b", 6), 4);
    assert_eq!(utf16_of("a🚀b", 2), 1, "文字の途中は文字の先頭");
    assert_eq!(utf16_of("a🚀b", 9), 4, "範囲外は全体の長さ");
}

#[test]
fn line_start_clamps_to_the_text_like_the_ts_core() {
    // 同値分割：行の中・文字の途中・範囲外。境界値：改行の直後と末尾
    assert_eq!(line_start("ab\ncd", 4), 3);
    assert_eq!(line_start("ab\ncd", 3), 3);
    assert_eq!(line_start("ab\ncd", 5), 3);
    assert_eq!(line_start("x\né", 3), 2, "文字の途中は、その文字の行");
    assert_eq!(
        line_start("ab\ncd", 9),
        3,
        "範囲外は最後の行（web の lineStart と同じ）"
    );
    assert_eq!(indent_at("x\n  y", 99), "  ");
}

#[test]
fn indent_at_keeps_spaces_and_tabs_of_the_line() {
    // 同値分割：空白とタブの混じった字下げ・字下げなし
    assert_eq!(indent_at("x\n \t  y", 5), " \t  ");
    assert_eq!(indent_at("x", 0), "");
}

#[test]
fn insert_into_puts_the_line_in_the_block_or_turns_the_declaration_into_one() {
    // 同値分割：閉じ括弧だけの行がある・閉じ括弧が同じ行にある・`;` で終わる宣言
    let block = |close| Target {
        start: 0,
        head_end: 11,
        close: Some(close),
    };
    assert_eq!(
        insert_into("part def A {\n}\n", block(13), "part b : B;").0,
        "part def A {\n    part b : B;\n}\n"
    );
    assert_eq!(
        insert_into("part def A {}", block(12), "part b : B;"),
        ("part def A { part b : B; }".to_owned(), 12, 25)
    );
    let decl = Target {
        start: 2,
        head_end: 12,
        close: None,
    };
    assert_eq!(
        insert_into("  part def A;", decl, "part b : B;").0,
        "  part def A {\n      part b : B;\n  }"
    );
}

#[test]
fn bad_intent_json_is_rejected_by_serde() {
    // 異常系：知らない操作・欠けた項目
    assert!(serde_json::from_str::<Intent>(r#"{"op":"explode"}"#).is_err());
    assert!(serde_json::from_str::<Intent>(r#"{"op":"rename","key":"A"}"#).is_err());
}

#[test]
fn random_intents_never_panic() {
    // Arrange（ファジング：いろいろなテキストに、いろいろなキーで操作を当てる。断るのはよいが panic しない）
    let texts = [
        "",
        "package P {",
        "package P { part def A { part b : B; } part def B; requirement def R; satisfy R by A; }",
        "package P { part def C { part a : A; part b : A; flow from a.x to b.y; } occurrence def S { part l : A; message m from l to l; } }",
        "part def A; /* @layout {} */ 'q'",
        "package 🚀 { part def 日本語; }",
    ];
    let keys = ["A", "B", "R", "C", "S", "u:a", "l:l", "", "u:", "日本語"];
    for text in texts {
        for k in keys {
            for op in [
                format!(r#"{{"op":"rename","key":"{k}","name":"Z","ctx":"C"}}"#),
                format!(r#"{{"op":"delete","keys":["{k}","A"],"ctx":"S"}}"#),
                format!(r#"{{"op":"deleteEdge","id":"{k}","ctx":"C"}}"#),
                format!(r#"{{"op":"addUsage","ctx":"{k}","type":"A"}}"#),
                format!(r#"{{"op":"addNode","kind":"{k}","phase":"x","newPackage":"N"}}"#),
                format!(r#"{{"op":"connect","rel":"flow","from":"{k}","to":"B","ctx":"C"}}"#),
                format!(r#"{{"op":"connect","rel":"verify","from":"{k}","to":"R"}}"#),
                format!(r#"{{"op":"addMessage","ctx":"{k}","from":"l:l","to":"l:{k}"}}"#),
                format!(r#"{{"op":"moveMessage","ctx":"S","id":"{k}","dir":1}}"#),
                format!(r#"{{"op":"setPhase","keys":["{k}","A"],"value":"{k}"}}"#),
                format!(r#"{{"op":"initPhases","newPackage":"{k}"}}"#),
                format!(
                    r#"{{"op":"makePort","key":"{k}","name":"p","dir":"in","flows":[{{"id":"{k}","from":true}}],"ctx":"C"}}"#
                ),
                format!(r#"{{"op":"setPortDir","key":"{k}","port":"x","dir":"out","ctx":"C"}}"#),
                format!(
                    r#"{{"op":"saveView","name":"{k}","kind":"general","targets":["A","{k}"]}}"#
                ),
                format!(r#"{{"op":"removeFromView","view":"{k}","key":"A"}}"#),
            ] {
                let intent: Intent =
                    serde_json::from_str(&op).unwrap_or_else(|e| panic!("{op}: {e}"));
                // Act・Assert（panic しない。編集は古いテキストの範囲に収まる）
                if let Ok(out) = edit(text, &intent) {
                    let len = text.encode_utf16().count();
                    assert!(
                        out.edits.iter().all(|e| e.start <= e.end && e.end <= len),
                        "{text} {op}"
                    );
                }
            }
        }
    }
}

// ---- メッセージ ----

const SEQ: &str = "package P { part def E; occurrence def S {\n    part a : E; part b : E;\n    message m1 from a to b;\n    then message m2 of Sig from b to a;\n} }";

#[test]
fn add_message_names_next_number_and_keeps_then() {
    // Act
    let (after, out) = run(
        SEQ,
        r#"{"op":"addMessage","ctx":"S","from":"l:b","to":"l:a"}"#,
    );
    // Assert（前のメッセージが then で始まるので then を付ける）
    assert!(
        after
            .contains("then message m2 of Sig from b to a;\n    then message msg3 from b to a;\n}"),
        "{after}"
    );
    assert_eq!(out.select.as_deref(), Some("msg3"));
}

#[test]
fn update_message_rewrites_name_and_type_keeping_then() {
    // Act（名前と型を変える・型を外す）
    let (typed, _) = run(
        SEQ,
        r#"{"op":"updateMessage","ctx":"S","id":"msg|1|m2","name":"go","type":"Cmd"}"#,
    );
    let (bare, _) = run(
        SEQ,
        r#"{"op":"updateMessage","ctx":"S","id":"msg|1|m2","name":"","type":""}"#,
    );
    // Assert
    assert!(
        typed.contains("then message go of Cmd from b to a;"),
        "{typed}"
    );
    assert!(bare.contains("then message from b to a;"), "{bare}");
    // 日本語の名前は引用名で書く。「'」は書けない（#244）
    let (jp, _) = run(
        SEQ,
        r#"{"op":"updateMessage","ctx":"S","id":"msg|1|m2","name":"沸かす","type":""}"#,
    );
    assert!(jp.contains("then message '沸かす' from b to a;"), "{jp}");
    assert_eq!(
        refused(
            SEQ,
            r#"{"op":"updateMessage","ctx":"S","id":"msg|1|m2","name":"it's","type":""}"#
        ),
        Message::new("edit.name-bad-character")
    );
}

#[test]
fn move_message_swaps_statements_but_keeps_then_in_place() {
    // Act
    let (after, _) = run(
        SEQ,
        r#"{"op":"moveMessage","ctx":"S","id":"msg|1|m2","dir":-1}"#,
    );
    // Assert
    assert!(
        after.contains("    message m2 of Sig from b to a;\n    then message m1 from a to b;\n"),
        "{after}"
    );
    // 境界値：先頭より上・末尾より下には動かせない
    assert_eq!(
        refused(
            SEQ,
            r#"{"op":"moveMessage","ctx":"S","id":"msg|0|m1","dir":-1}"#
        ),
        Message::new("edit.message-at-end")
    );
    assert_eq!(
        refused(
            SEQ,
            r#"{"op":"moveMessage","ctx":"S","id":"msg|1|m2","dir":1}"#
        ),
        Message::new("edit.message-at-end")
    );
}

#[test]
fn delete_edge_removes_a_succession_between_events_of_the_sequence() {
    // Arrange（シーケンス図のイベントの間の順序の線、8.2.3.9 の sq-succession）
    let text = "package P { occurrence def S {\n    part a { event occurrence e; }\n    part b { event occurrence r; }\n    first a.e then b.r;\n} }";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"deleteEdge","id":"succession|e:a.e|e:b.r|#1","ctx":"S"}"#,
    );
    // Assert
    assert!(!after.contains("first a.e then b.r;"), "{after}");
    assert!(
        after.contains("part b { event occurrence r; }\n} }"),
        "{after}"
    );
}

// ---- フェーズ ----

const PH: &str = "package P {\n    enum def K { enum a; enum b; }\n    metadata def Phase { attribute stage : K; }\n    part def A { @Phase { stage = K::a; } }\n    part def B;\n}\npackage Q { @Phase { stage = K::b; } part def C; }\n";

#[test]
fn set_phase_replaces_value_or_adds_block() {
    // Act
    let (replaced, _) = run(PH, r#"{"op":"setPhase","keys":["A"],"value":"b"}"#);
    let (added, _) = run(PH, r#"{"op":"setPhase","keys":["B"],"value":"a"}"#);
    // Assert
    assert!(
        replaced.contains("part def A { @Phase { stage = K::b; } }"),
        "{replaced}"
    );
    assert!(
        added.contains("part def B {\n        @Phase { stage = K::a; }\n    }"),
        "{added}"
    );
}

#[test]
fn set_phase_empty_removes_own_block_but_not_inherited_one() {
    // Act・Assert（自分に書いた指定は外せる。継承しているものは外せない・同じ値は書かない）
    let (removed, _) = run(PH, r#"{"op":"setPhase","keys":["A"],"value":""}"#);
    assert!(removed.contains("part def A { }"), "{removed}");
    assert_eq!(
        refused(PH, r#"{"op":"setPhase","keys":["C"],"value":""}"#),
        Message::new("edit.phase-inherited-cannot-clear")
    );
    assert_eq!(
        refused(PH, r#"{"op":"setPhase","keys":["C"],"value":"b"}"#),
        Message::new("edit.phase-already-inherited")
    );
}

#[test]
fn set_phase_many_sets_each_definition() {
    // Act
    let (after, _) = run(PH, r#"{"op":"setPhase","keys":["A","B"],"value":"b"}"#);
    // Assert
    assert!(
        after.contains("part def A { @Phase { stage = K::b; } }"),
        "{after}"
    );
    assert!(
        after.contains("part def B {\n        @Phase { stage = K::b; }\n    }"),
        "{after}"
    );
}

#[test]
fn set_phase_without_phase_definition_is_refused() {
    assert_eq!(
        refused(
            "package P { part def A; }",
            r#"{"op":"setPhase","keys":["A"],"value":"x"}"#
        ),
        Message::new("edit.phase-undefined")
    );
}

#[test]
fn init_phases_adds_definitions_to_first_package_or_new_one() {
    // Act
    let (after, _) = run(
        "package P {\n    part def A;\n}\n",
        r#"{"op":"initPhases"}"#,
    );
    let (fresh, _) = run("", r#"{"op":"initPhases","newPackage":"M"}"#);
    // Assert（足した定義でフェーズが使えるようになる）
    for t in [&after, &fresh] {
        assert_eq!(Doc::new(t).m.phases.map(|p| p.len()), Some(4), "{t}");
    }
    assert!(fresh.starts_with("package M {\n"), "{fresh}");
    assert_eq!(
        refused("package P;", r#"{"op":"initPhases"}"#),
        Message::new("edit.phase-package-without-body")
    );
}

// ---- ポート ----

const PORTS: &str = "package P {\n    part def E { out port o; }\n    part def C {\n        part a : E;\n        part b : E;\n        flow from a to b;\n    }\n}\n";

#[test]
fn make_port_adds_declaration_and_rewires_flows() {
    // Act（内部ブロック図の部品 b に、線の行き先の接続点からポートを作る。宣言は型の定義 E に書く）
    let (after, out) = run(
        PORTS,
        r#"{"op":"makePort","key":"u:b","ctx":"C","name":"i","dir":"in","type":"Sig","flows":[{"id":"flow|u:a|u:b|#1","to":true}]}"#,
    );
    // Assert
    assert!(
        after.contains("part def E { out port o; in port i : Sig; }"),
        "{after}"
    );
    assert!(after.contains("flow from a to b.i;"), "{after}");
    assert_eq!(flashed(&after, &out).trim(), "in port i : Sig;");
}

#[test]
fn make_port_on_a_nested_part_keeps_the_whole_path() {
    // Arrange（入れ子の部品 `u:a.x` に、線の行き先の接続点からポートを作る。端は a.x.i にし、a.i にしない）
    let text = "package P { part def X; part def A { part x : X; } part def B { port o; } \
                part def C { part a : A; part b : B; flow from b.o to a.x; } }";
    let id = ibd_ids(text, "C")
        .into_iter()
        .find(|i| i.starts_with("flow|"))
        .expect("流れの線");
    // Act
    let (after, _) = run(
        text,
        &format!(
            r#"{{"op":"makePort","key":"u:a.x","ctx":"C","name":"i","dir":"in","type":"","flows":[{{"id":"{id}","to":true}}]}}"#
        ),
    );
    // Assert
    assert!(after.contains("part def X {\n    in port i;\n}"), "{after}");
    assert!(after.contains("flow from b.o to a.x.i;"), "{after}");
}

#[test]
fn make_port_is_refused_for_used_or_bad_names() {
    assert_eq!(
        refused(
            PORTS,
            r#"{"op":"makePort","key":"E","name":"o","dir":"in"}"#
        ),
        Message::new("edit.port-name-taken")
            .arg("name", "o")
            .arg("owner", "E")
    );
    assert_eq!(
        refused(
            PORTS,
            r#"{"op":"makePort","key":"E","name":"x y","dir":"in"}"#
        ),
        Message::new("edit.port-name-invalid")
    );
    assert_eq!(
        refused(
            PORTS,
            r#"{"op":"makePort","key":"E","name":"x","dir":"up"}"#
        ),
        Message::new("edit.port-direction-unknown").arg("direction", "up")
    );
}

#[test]
fn set_port_dir_and_delete_port() {
    // Act
    let (dir, _) = run(
        PORTS,
        r#"{"op":"setPortDir","key":"E","port":"o","dir":"inout"}"#,
    );
    let (del, _) = run(
        PORTS,
        r#"{"op":"deletePort","key":"u:a","ctx":"C","port":"o"}"#,
    );
    // Assert
    assert!(dir.contains("part def E { inout port o; }"), "{dir}");
    assert!(del.contains("part def E { }"), "{del}");
}

// ---- 保存された図 ----

#[test]
fn sysml_name_quotes_non_basic_names_and_keywords() {
    // 同値分割：基本名・日本語・空白・予約語・引用符（境界値）
    assert_eq!(sysml_name("Kettle_1"), "Kettle_1");
    assert_eq!(
        ["全体図", "my view", "part"].map(sysml_name),
        ["'全体図'", "'my view'", "'part'"]
    );
    assert_eq!(sysml_name("it's"), "'it\\'s'");
}

#[test]
fn save_view_writes_view_with_one_expose_per_element() {
    // Arrange
    let text = "package P {\n    part def A;\n    part def '電気 ケトル';\n}\n";
    // Act
    let (after, out) = run(
        text,
        r#"{"op":"saveView","name":"全体","kind":"general","targets":["A","電気 ケトル"]}"#,
    );
    // Assert（書いた view を読むと、同じ要素を出す）
    assert!(after.contains("    view '全体' : GeneralView {\n        expose P::A;\n        expose P::'電気 ケトル';\n    }\n}"), "{after}");
    assert_eq!(out.select.as_deref(), Some("全体"));
    assert_eq!(Doc::new(&after).m.views[0].node_keys, ["A", "電気 ケトル"]);
}

#[test]
fn save_action_flow_writes_an_action_flow_view() {
    // Arrange（アクションの流れの図は、対象のアクション定義を expose する ActionFlowView）
    let text = "package P {\n    action def A {\n        action a;\n    }\n}\n";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"saveView","name":"流れ","kind":"actionFlow","targets":["A"]}"#,
    );
    // Assert
    assert!(
        after.contains("    view '流れ' : ActionFlowView {\n        expose P::A;\n    }\n}"),
        "{after}"
    );
    assert_eq!(Doc::new(&after).m.views[0].kind, "actionFlow");
}

#[test]
fn save_state_machine_writes_a_state_transition_view() {
    // Arrange（状態遷移の図は、対象の状態定義を expose する StateTransitionView）
    let text = "package P {\n    state def S {\n        state a;\n    }\n}\n";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"saveView","name":"遷移","kind":"stateTransition","targets":["S"]}"#,
    );
    // Assert
    assert!(
        after.contains("    view '遷移' : StateTransitionView {\n        expose P::S;\n    }\n}"),
        "{after}"
    );
    assert_eq!(Doc::new(&after).m.views[0].kind, "stateTransition");
}

#[test]
fn save_view_is_refused_without_name_targets_or_with_used_name() {
    let text = "package P { part def A; view v; }";
    // パッケージと同じ名前（P::A が図の中を探すようになる。#266）
    for pkg in ["P", "Q"] {
        let json =
            format!(r#"{{"op":"saveView","name":"{pkg}","kind":"general","targets":["A"]}}"#);
        assert_eq!(
            refused(&format!("{text}\npackage Q;"), &json),
            Message::new("edit.view-name-is-package").arg("name", pkg),
            "{pkg}"
        );
    }
    // 同じ package の直下の要素と同じ名前（#240）
    assert_eq!(
        refused(
            text,
            r#"{"op":"saveView","name":"A","kind":"general","targets":["A"]}"#
        ),
        Message::new("edit.view-name-is-element").arg("name", "A")
    );
    assert_eq!(
        refused(
            text,
            r#"{"op":"saveView","name":" ","kind":"general","targets":["A"]}"#
        ),
        Message::new("edit.view-name-empty")
    );
    assert_eq!(
        refused(
            text,
            r#"{"op":"saveView","name":"v","kind":"general","targets":["A"]}"#
        ),
        Message::new("edit.view-exists").arg("name", "v")
    );
    assert_eq!(
        refused(
            text,
            r#"{"op":"saveView","name":"w","kind":"actionFlow","targets":[]}"#
        ),
        Message::new("edit.view-target-empty")
    );
    assert_eq!(
        refused(
            "part def A;",
            r#"{"op":"saveView","name":"w","kind":"general","targets":[]}"#
        ),
        Message::new("edit.view-no-package")
    );
}

#[test]
fn save_view_makes_an_empty_general_view() {
    // Arrange：一般の図は、要素の無い空の図も作れる（F-VIEW-8）
    let text = "package P {\n    part def A;\n}\n";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"saveView","name":"新しい図","kind":"general","targets":[]}"#,
    );
    // Assert
    assert!(
        after.contains("    view '新しい図' : GeneralView {\n    }\n}"),
        "{after}"
    );
    let m = Doc::new(&after).m;
    assert_eq!(m.views[0].name, "新しい図");
    assert!(m.views[0].node_keys.is_empty());
}

#[test]
fn rename_view_rewrites_only_the_view_name() {
    // Arrange：基本名から引用名へ・引用名から基本名へ（同値分割）
    let text = "package P {\n    part def v;\n    view v : GeneralView {\n        expose P::v;\n    }\n    view 'その他' { }\n}\n";
    // Act
    let (to_quoted, _) = run(text, r#"{"op":"renameView","view":"v","name":"全体"}"#);
    let (to_basic, _) = run(
        text,
        r#"{"op":"renameView","view":"その他","name":" Other "}"#,
    );
    let (same, out) = run(text, r#"{"op":"renameView","view":"v","name":"v"}"#);
    // Assert：同じ名前の部品定義 v と expose の P::v は変えない
    assert!(
        to_quoted
            .contains("    part def v;\n    view '全体' : GeneralView {\n        expose P::v;"),
        "{to_quoted}"
    );
    assert!(to_basic.contains("    view Other { }"), "{to_basic}");
    assert_eq!(same, text);
    assert!(out.edits.is_empty());
    let names: Vec<String> = Doc::new(&to_quoted)
        .m
        .views
        .iter()
        .map(|v| v.name.clone())
        .collect();
    assert_eq!(names, ["全体", "その他"]);
}

#[test]
fn rename_view_is_refused_for_empty_used_or_missing_names() {
    let text = "package P { view v; view w; }";
    assert_eq!(
        refused(text, r#"{"op":"renameView","view":"v","name":"w"}"#),
        Message::new("edit.view-exists").arg("name", "w")
    );
    assert_eq!(
        refused(text, r#"{"op":"renameView","view":"v","name":" "}"#),
        Message::new("edit.view-name-empty")
    );
    assert_eq!(
        refused(text, r#"{"op":"renameView","view":"gone","name":"x"}"#),
        Message::new("edit.view-missing").arg("name", "gone")
    );
}

#[test]
fn view_names_follow_the_element_name_rule() {
    // 同値分割：「'」「\」・改行を含む名前は、要素の名前の変更と同じ文で断る。空白や日本語を含む名前は付けられる（#267）
    let text = "package P { part def A; view v; }";
    for bad in ["it's", "a\\\\b", "a\\nb"] {
        // Act
        let saved = refused(
            text,
            &format!(r#"{{"op":"saveView","name":"{bad}","kind":"general","targets":[]}}"#),
        );
        let renamed = refused(
            text,
            &format!(r#"{{"op":"renameView","view":"v","name":"{bad}"}}"#),
        );
        // Assert
        assert_eq!(saved, Message::new("edit.name-bad-character"), "{bad}");
        assert_eq!(renamed, Message::new("edit.name-bad-character"), "{bad}");
    }
    let (after, _) = run(
        text,
        r#"{"op":"saveView","name":"全体 図","kind":"general","targets":[]}"#,
    );
    assert!(after.contains("view '全体 図' : GeneralView"), "{after}");
}

#[test]
fn delete_view_keeps_the_exposed_elements() {
    // Arrange
    let text = "package P {\n    part def A;\n    view v {\n        expose P::A;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"deleteView","view":"v"}"#);
    // Assert
    assert_eq!(after, "package P {\n    part def A;\n}\n");
    assert_eq!(
        refused(text, r#"{"op":"deleteView","view":"gone"}"#),
        Message::new("edit.view-missing").arg("name", "gone")
    );
}

#[test]
fn add_to_and_remove_from_view() {
    // Arrange
    let text = "package P {\n    part def A;\n    part def B;\n    view v {\n        expose P::A;\n    }\n}\n";
    // Act
    let (added, _) = run(text, r#"{"op":"addToView","view":"v","key":"B"}"#);
    let (removed, _) = run(text, r#"{"op":"removeFromView","view":"v","key":"A"}"#);
    // Assert
    assert!(
        added.contains("        expose P::A;\n        expose P::B;\n    }"),
        "{added}"
    );
    assert!(removed.contains("    view v {\n    }"), "{removed}");
    assert_eq!(
        refused(text, r#"{"op":"addToView","view":"v","key":"A"}"#),
        Message::new("edit.view-already-shows").arg("name", "A")
    );
    assert_eq!(
        refused(text, r#"{"op":"removeFromView","view":"v","key":"B"}"#),
        Message::new("edit.view-shown-together").arg("name", "B")
    );
    assert_eq!(
        refused(text, r#"{"op":"addToView","view":"gone","key":"B"}"#),
        Message::new("edit.view-missing").arg("name", "gone")
    );
}

// ---- アクションの流れの図（ActionFlowView、8.2.3.17） ----

const FLOW: &str = "package P {\n    action def A {\n        first start;\n        then action a;\n        then decide d;\n        if x > 0 then b;\n        else c;\n        action b;\n        action c;\n        first b then done;\n    }\n}\n";

#[test]
fn delete_succession_line_removes_its_statement() {
    // Arrange（同値分割：ガード付きの継起の文・first … then の文）
    let guarded = r#"{"op":"deleteEdge","id":"succession|a:d|a:b|[x > 0]#1","ctx":"A"}"#;
    let to_done = r#"{"op":"deleteEdge","id":"succession|a:b|a:done|#1","ctx":"A"}"#;
    // Act
    let (after_guarded, _) = run(FLOW, guarded);
    let (after_done, _) = run(FLOW, to_done);
    // Assert
    assert!(!after_guarded.contains("if x > 0 then b;"));
    assert!(after_guarded.contains("        else c;\n        action b;"));
    assert!(!after_done.contains("first b then done;"));
}

#[test]
fn delete_succession_written_with_then_keeps_the_action() {
    // Arrange（then action a; の継起は then だけを消す）
    let id = r#"{"op":"deleteEdge","id":"succession|a:start|a:a|#1","ctx":"A"}"#;
    // Act
    let (after, _) = run(FLOW, id);
    // Assert
    assert!(
        after.contains("        first start;\n        action a;\n"),
        "{after}"
    );
}

#[test]
fn delete_and_rename_action_in_the_flow() {
    // Arrange（a: のキーの要素は、アクション定義の中の宣言）
    let del = r#"{"op":"delete","keys":["a:c"],"ctx":"A"}"#;
    let ren = r#"{"op":"rename","key":"a:d","name":"check","ctx":"A"}"#;
    // Act
    let (deleted, _) = run(FLOW, del);
    let (renamed, _) = run(FLOW, ren);
    // Assert
    assert!(!deleted.contains("action c;"));
    assert!(renamed.contains("then decide check;"), "{renamed}");
}

#[test]
fn start_and_done_cannot_be_deleted_on_their_own() {
    // Arrange（異常系：暗黙の開始は宣言を持たない）
    let del = r#"{"op":"delete","keys":["a:start"],"ctx":"A"}"#;
    // Act
    let why = refused(FLOW, del);
    // Assert
    assert_eq!(why, Message::new("edit.succession-marker-fixed"));
}

#[test]
fn unknown_flow_line_or_element_is_refused() {
    // Arrange（異常系：無い ID・無い要素）
    let line = r#"{"op":"deleteEdge","id":"succession|a:x|a:y|#1","ctx":"A"}"#;
    let node = r#"{"op":"delete","keys":["a:x"],"ctx":"A"}"#;
    // Act / Assert
    assert_eq!(refused(FLOW, line), Message::new("edit.relation-missing"));
    assert_eq!(
        refused(FLOW, node),
        Message::new("edit.element-missing").arg("key", "a:x")
    );
}

#[test]
fn connect_succession_writes_first_then_in_the_definition() {
    // Arrange（同値分割：アクションどうし・終了へ、8.2.2.14）
    let to_c = r#"{"op":"connect","rel":"succession","from":"a:a","to":"a:c","ctx":"A"}"#;
    let to_done = r#"{"op":"connect","rel":"succession","from":"a:c","to":"a:done","ctx":"A"}"#;
    // Act
    let (after, out) = run(FLOW, to_c);
    let (done, _) = run(FLOW, to_done);
    // Assert
    assert!(
        after.ends_with("        first b then done;\n        first a then c;\n    }\n}\n"),
        "{after}"
    );
    assert_eq!(flashed(&after, &out).trim(), "first a then c;");
    assert!(done.contains("        first c then done;\n    }"), "{done}");
}

#[test]
fn connect_succession_refuses_start_targets_and_unnamed_elements() {
    // Arrange（異常系：開始へ・終了から・名前の無い要素）
    let text =
        "package P {\n    action def A {\n        action a;\n        send x to y;\n    }\n}\n";
    let into_start = r#"{"op":"connect","rel":"succession","from":"a:b","to":"a:start","ctx":"A"}"#;
    let from_done = r#"{"op":"connect","rel":"succession","from":"a:done","to":"a:b","ctx":"A"}"#;
    let unnamed = r#"{"op":"connect","rel":"succession","from":"a:a","to":"a:#1","ctx":"A"}"#;
    // Act / Assert
    assert_eq!(
        refused(FLOW, into_start),
        Message::new("edit.succession-into-start")
    );
    assert_eq!(
        refused(FLOW, from_done),
        Message::new("edit.succession-from-done")
    );
    assert_eq!(
        refused(text, unnamed),
        Message::new("edit.succession-unnamed")
    );
}

#[test]
fn connect_succession_inside_a_nested_body_writes_into_that_body() {
    // Arrange（入れ子の本体の要素どうしは、その本体に書く。本体の違う要素どうしは断る）
    let text = "package P {\n    action def A {\n        action boil {\n            action heat;\n            action wait;\n        }\n        action c;\n    }\n}\n";
    let inside =
        r#"{"op":"connect","rel":"succession","from":"a:boil.heat","to":"a:boil.wait","ctx":"A"}"#;
    let across = r#"{"op":"connect","rel":"succession","from":"a:boil.heat","to":"a:c","ctx":"A"}"#;
    // Act
    let (after, _) = run(text, inside);
    // Assert
    assert!(
        after.contains("            action wait;\n            first heat then wait;\n        }"),
        "{after}"
    );
    assert_eq!(
        refused(text, across),
        Message::new("edit.succession-across-actions")
    );
}

#[test]
fn nested_flow_elements_and_lines_can_be_renamed_and_deleted() {
    // Arrange（入れ子の本体の要素のキー a:boil.heat と、その本体の線）
    let text = "package P { action def A { action boil { first start then heat; action heat; } } }";
    // Act
    let (renamed, _) = run(
        text,
        r#"{"op":"rename","key":"a:boil.heat","name":"warm","ctx":"A"}"#,
    );
    let (no_line, _) = run(
        text,
        r#"{"op":"deleteEdge","id":"succession|a:boil.start|a:boil.heat|#1","ctx":"A"}"#,
    );
    // Assert
    assert!(renamed.contains("action warm;"), "{renamed}");
    assert!(!no_line.contains("first start then heat;"), "{no_line}");
}

// ---- 状態遷移の図（StateTransitionView、8.2.3.18） ----

#[test]
fn connect_succession_twice_is_refused_instead_of_writing_the_same_line() {
    // Arrange（同値分割：既にある first … then の文と同じ線・ガード付きの線と同じ向き・逆向き。#326）
    let same = r#"{"op":"connect","rel":"succession","from":"a:b","to":"a:done","ctx":"A"}"#;
    let guarded = r#"{"op":"connect","rel":"succession","from":"a:d","to":"a:b","ctx":"A"}"#;
    let reverse = r#"{"op":"connect","rel":"succession","from":"a:b","to":"a:d","ctx":"A"}"#;
    // Act
    let reason = refused(FLOW, same);
    let (after_guarded, _) = run(FLOW, guarded);
    let (after_reverse, _) = run(FLOW, reverse);
    // Assert
    assert_eq!(reason, Message::new("edit.succession-exists"));
    assert!(after_guarded.contains("first d then b;"), "{after_guarded}");
    assert!(after_reverse.contains("first b then d;"), "{after_reverse}");
    // 足した線をもう一度足すと断る
    assert_eq!(
        refused(&after_reverse, reverse),
        Message::new("edit.succession-exists")
    );
}

const STATES: &str = "package P {\n    state def S {\n        entry; then off;\n        state off;\n        accept Go then on;\n        state on {\n            entry; then low;\n            state low;\n            state high;\n        }\n        transition t first on accept Stop if ready do beep then off;\n    }\n}\n";

#[test]
fn delete_transition_line_removes_its_statement() {
    // Arrange（同値分割：transition の文・状態の中の省略形の遷移・最初の遷移）
    let full =
        r#"{"op":"deleteEdge","id":"transition|s:on|s:off|Stop [ready] / beep#1","ctx":"S"}"#;
    let shorthand = r#"{"op":"deleteEdge","id":"transition|s:off|s:on|Go#1","ctx":"S"}"#;
    let initial = r#"{"op":"deleteEdge","id":"transition|s:on#start|s:on.low|#1","ctx":"S"}"#;
    // Act
    let (after_full, _) = run(STATES, full);
    let (after_shorthand, _) = run(STATES, shorthand);
    let (after_initial, _) = run(STATES, initial);
    // Assert
    assert!(!after_full.contains("transition t"), "{after_full}");
    assert!(
        after_shorthand.contains("        state off;\n        state on {"),
        "{after_shorthand}"
    );
    assert!(
        after_initial.contains("            entry; \n            state low;"),
        "{after_initial}"
    );
}

#[test]
fn delete_and_rename_nested_state() {
    // Arrange（s: のキーの要素は、状態定義の中の状態。入れ子は s:外.中）
    let del = r#"{"op":"delete","keys":["s:on.high"],"ctx":"S"}"#;
    let ren = r#"{"op":"rename","key":"s:off","name":"idle","ctx":"S"}"#;
    // Act
    let (deleted, _) = run(STATES, del);
    let (renamed, _) = run(STATES, ren);
    // Assert
    assert!(!deleted.contains("state high;"));
    assert!(renamed.contains("state idle;"), "{renamed}");
}

#[test]
fn start_symbol_of_a_state_machine_cannot_be_deleted() {
    // Arrange（異常系：開始の記号は宣言を持たない）
    let del = r#"{"op":"delete","keys":["s:#start"],"ctx":"S"}"#;
    // Act
    let why = refused(STATES, del);
    // Assert
    assert_eq!(why, Message::new("edit.state-marker-fixed"));
}

#[test]
fn unknown_transition_or_state_is_refused() {
    // Arrange（異常系：無い ID・無い状態）
    let line = r#"{"op":"deleteEdge","id":"transition|s:x|s:y|#1","ctx":"S"}"#;
    let node = r#"{"op":"delete","keys":["s:x"],"ctx":"S"}"#;
    // Act / Assert
    assert_eq!(refused(STATES, line), Message::new("edit.relation-missing"));
    assert_eq!(
        refused(STATES, node),
        Message::new("edit.element-missing").arg("key", "s:x")
    );
}

#[test]
fn connect_transition_twice_is_refused_instead_of_writing_the_same_line() {
    // Arrange（同値分割：足した遷移と同じ遷移・きっかけ付きの遷移と同じ向き・逆向き。#326）
    let same = r#"{"op":"connect","rel":"transition","from":"s:off","to":"s:on","ctx":"S"}"#;
    let reverse = r#"{"op":"connect","rel":"transition","from":"s:on","to":"s:off","ctx":"S"}"#;
    // Act（off から on へは、きっかけ付きの遷移（accept Go then on）が既にある）
    let (once, _) = run(STATES, same);
    let reason = refused(&once, same);
    let (with_reverse, _) = run(&once, reverse);
    // Assert
    assert_eq!(once.matches("transition first off then on;").count(), 1);
    assert_eq!(reason, Message::new("edit.transition-exists"));
    assert!(
        with_reverse.contains("transition first on then off;"),
        "{with_reverse}"
    );
}

#[test]
fn connect_transition_writes_it_in_the_body_of_both_states() {
    // Arrange（同値分割：状態定義の直下どうし・同じ状態の中どうし・終了へ、8.2.2.18）
    let top = r#"{"op":"connect","rel":"transition","from":"s:off","to":"s:on","ctx":"S"}"#;
    let inner =
        r#"{"op":"connect","rel":"transition","from":"s:on.low","to":"s:on.high","ctx":"S"}"#;
    // Act
    let (after_top, out) = run(STATES, top);
    let (after_inner, _) = run(STATES, inner);
    // Assert
    assert!(
        after_top.ends_with("then off;\n        transition first off then on;\n    }\n}\n"),
        "{after_top}"
    );
    assert_eq!(
        flashed(&after_top, &out).trim(),
        "transition first off then on;"
    );
    assert!(
        after_inner.contains(
            "            state high;\n            transition first low then high;\n        }"
        ),
        "{after_inner}"
    );
}

#[test]
fn connect_transition_between_bodies_uses_the_path_from_the_definition() {
    // Arrange（境界値：入れ子の状態から外の状態へ。名前の道のりで書く）
    let id = r#"{"op":"connect","rel":"transition","from":"s:on.high","to":"s:off","ctx":"S"}"#;
    // Act
    let (after, _) = run(STATES, id);
    // Assert
    assert!(
        after.contains("        transition first on.high then off;\n    }\n}\n"),
        "{after}"
    );
}

#[test]
fn connect_transition_refuses_start_and_done_misuse_and_unnamed_states() {
    // Arrange（異常系：開始へ・開始から・別の本体の終了へ・名前の無い状態）
    let text = "package P {\n    state def S {\n        state a;\n        state;\n        state b { state x; transition first x then done; }\n    }\n}\n";
    let into_start =
        r#"{"op":"connect","rel":"transition","from":"s:off","to":"s:#start","ctx":"S"}"#;
    let from_start =
        r#"{"op":"connect","rel":"transition","from":"s:#start","to":"s:on","ctx":"S"}"#;
    let other_done =
        r#"{"op":"connect","rel":"transition","from":"s:a","to":"s:b#done","ctx":"S"}"#;
    let unnamed = r#"{"op":"connect","rel":"transition","from":"s:a","to":"s:#1","ctx":"S"}"#;
    // Act / Assert
    assert_eq!(
        refused(STATES, into_start),
        Message::new("edit.transition-into-start")
    );
    assert_eq!(
        refused(STATES, from_start),
        Message::new("edit.transition-second-entry")
    );
    assert_eq!(
        refused(text, other_done),
        Message::new("edit.transition-done-outside")
    );
    assert_eq!(
        refused(text, unnamed),
        Message::new("edit.transition-unnamed-state")
    );
}

// ---- 説明（doc）の編集（F-EDIT-12） ----

#[test]
fn set_doc_replaces_the_first_doc_of_the_element_only() {
    // Arrange（入れ子の要素の説明は変えない）
    let text = "package P {\n    requirement def R {\n        doc /* 古い文 */\n        requirement def S { doc /* 中 */ }\n    }\n}\n";
    // Act
    let (after, out) = run(
        text,
        r#"{"op":"setDoc","key":"R","text":" 3 分以内に沸かす "}"#,
    );
    // Assert
    assert_eq!(
        after,
        "package P {\n    requirement def R {\n        doc /* 3 分以内に沸かす */\n        requirement def S { doc /* 中 */ }\n    }\n}\n"
    );
    assert_eq!(flashed(&after, &out), "doc /* 3 分以内に沸かす */");
    assert_eq!(
        Doc::new(&after)
            .p
            .entries
            .iter()
            .find(|e| e.name == "R")
            .and_then(|e| e.doc.clone())
            .as_deref(),
        Some("3 分以内に沸かす")
    );
}

#[test]
fn set_doc_adds_a_doc_when_missing_and_keeps_line_breaks() {
    // Arrange（同値分割：; で終わる宣言・本体のある宣言。2 行の文は字下げを揃える）
    let semi = "package P {\n    requirement def R;\n}\n";
    let body = "package P {\n    part def A {\n        attribute m : Real;\n    }\n}\n";
    // Act
    let (a, _) = run(semi, r#"{"op":"setDoc","key":"R","text":"沸かす"}"#);
    let (b, _) = run(
        body,
        r#"{"op":"setDoc","key":"A","text":"1 行目\n2 行目 */ の後"}"#,
    );
    // Assert
    assert_eq!(
        a,
        "package P {\n    requirement def R {\n        doc /* 沸かす */\n    }\n}\n"
    );
    assert_eq!(
        b,
        "package P {\n    part def A {\n        attribute m : Real;\n        doc /* 1 行目\n           2 行目 * / の後 */\n    }\n}\n"
    );
}

#[test]
fn set_doc_writes_a_blank_line_as_an_empty_line() {
    // Arrange（段落の間の空の行は、字下げを付けずに空の行のまま書く。#244）
    let text = "package P {\n    part def A;\n}\n";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"setDoc","key":"A","text":"段落 1\n\n段落 2"}"#,
    );
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def A {\n        doc /* 段落 1\n\n           段落 2 */\n    }\n}\n"
    );
}

#[test]
fn set_doc_with_empty_text_removes_the_doc() {
    // Arrange（境界値：空の文。説明が無ければ何も変えない）
    let text = "package P {\n    requirement def R {\n        doc /* 古い */\n    }\n    requirement def S;\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"setDoc","key":"R","text":"  "}"#);
    let (same, out) = run(text, r#"{"op":"setDoc","key":"S","text":""}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    requirement def R {\n    }\n    requirement def S;\n}\n"
    );
    assert_eq!(same, text);
    assert!(out.edits.is_empty());
}

// ---- 属性の編集（F-EDIT-12） ----

#[test]
fn set_attribute_adds_a_new_attribute() {
    // Arrange（同値分割：型と値あり・日本語の名前で型と値なし・; で終わる定義）
    let text =
        "package P {\n    part def A {\n        attribute m : Real;\n    }\n    part def B;\n}\n";
    // Act
    let (full, out) = run(
        text,
        r#"{"op":"setAttribute","key":"A","name":"mass","type":"Real","value":"1500 [kg]"}"#,
    );
    let (bare, _) = run(text, r#"{"op":"setAttribute","key":"B","name":"重さ"}"#);
    // Assert
    assert!(
        full.contains(
            "        attribute m : Real;\n        attribute mass : Real = 1500 [kg];\n    }"
        ),
        "{full}"
    );
    assert_eq!(
        flashed(&full, &out).trim(),
        "attribute mass : Real = 1500 [kg];"
    );
    assert!(
        bare.contains("    part def B {\n        attribute '重さ';\n    }"),
        "{bare}"
    );
}

#[test]
fn set_attribute_rewrites_name_type_and_value_keeping_modifiers() {
    // Arrange（constant と := を保つ。値を空にすると値を書かない）
    let text = "package P {\n    part def A {\n        constant attribute m : Real := 1;\n        attribute n : Integer = 3;\n    }\n}\n";
    // Act
    let (renamed, _) = run(
        text,
        r#"{"op":"setAttribute","key":"A","attr":"m","name":"mass","type":"Real","value":"2"}"#,
    );
    let (cleared, _) = run(
        text,
        r#"{"op":"setAttribute","key":"A","attr":"n","name":"n","type":"","value":""}"#,
    );
    // Assert
    assert!(
        renamed.contains(
            "        constant attribute mass : Real := 2;\n        attribute n : Integer = 3;"
        ),
        "{renamed}"
    );
    assert!(cleared.contains("        attribute n;\n    }"), "{cleared}");
}

#[test]
fn set_attribute_keeps_multiplicity_and_specializations() {
    // Arrange（インスペクタに出さない多重度と特殊化も書き戻す。#223）
    let text = "package P {\n    part def A {\n        attribute a : Real;\n        attribute g[2] : Real;\n        attribute f :> a;\n        attribute h[0..*] ordered :>> k;\n    }\n}\n";
    let cases = [
        (
            r#"{"op":"setAttribute","key":"A","attr":"g","name":"g","type":"Real","value":"7"}"#,
            "attribute g[2] : Real = 7;",
        ),
        (
            r#"{"op":"setAttribute","key":"A","attr":"g","name":"gg","type":"Real","value":""}"#,
            "attribute gg[2] : Real;",
        ),
        (
            r#"{"op":"setAttribute","key":"A","attr":"f","name":"f","type":"","value":"3"}"#,
            "attribute f :> a = 3;",
        ),
        (
            r#"{"op":"setAttribute","key":"A","attr":"f","name":"f","type":"Real","value":""}"#,
            "attribute f : Real :> a;",
        ),
        (
            r#"{"op":"setAttribute","key":"A","attr":"h","name":"h","type":"","value":"1"}"#,
            "attribute h[0..*] ordered :>> k = 1;",
        ),
    ];
    for (json, want) in cases {
        // Act
        let (after, _) = run(text, json);
        // Assert
        assert!(after.contains(want), "{json}\n{after}");
    }
}

#[test]
fn set_attribute_renames_the_references_to_the_attribute() {
    // Arrange（値の式・`:>`・持ち主の中の参照も変える。`k.a` は k の型 D の a を指すので変える。#231・#267）
    let text = "package P { part def D { attribute a : Real; attribute u : Real = a * 2; attribute f :> a; part k : D; attribute w = k.a; } }";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"setAttribute","key":"D","attr":"a","name":"z","type":"Real","value":"3"}"#,
    );
    // Assert
    assert_eq!(
        after,
        "package P { part def D { attribute z : Real = 3; attribute u : Real = z * 2; attribute f :> z; part k : D; attribute w = k.z; } }"
    );
}

#[test]
fn set_attribute_rename_follows_redefinitions_chains_and_qualified_names() {
    // Arrange（型を W にした使用・W を特殊化した定義の `:>> n`、型が W の f の `f.n`、`W::n` は W の n を指す。#267）
    let text = "package P {\n    part def W { attribute n : Integer = 32; }\n    part def B {\n        part f : W { attribute :>> n = 36; }\n        attribute t : Integer = f.n;\n        attribute s : Integer = W::n;\n    }\n    part def W2 :> W { attribute :>> n = 28; }\n}\n";
    // Act
    let (after, _) = run(
        text,
        r#"{"op":"setAttribute","key":"W","attr":"n","name":"m","type":"Integer","value":"32"}"#,
    );
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def W { attribute m : Integer = 32; }\n    part def B {\n        part f : W { attribute :>> m = 36; }\n        attribute t : Integer = f.m;\n        attribute s : Integer = W::m;\n    }\n    part def W2 :> W { attribute :>> m = 28; }\n}\n"
    );
}

#[test]
fn rename_feature_leaves_the_same_name_of_unrelated_elements() {
    // Arrange（同値分割：別の定義 Z の n・その参照 `Z::n`・型が Z の g の `g.n`・Z の中の `n` は、W の n を指さない。#267）
    let text = "package P { part def W { attribute n; } part def Z { attribute n; attribute q = n; } part def B { part g : Z { attribute :>> n; } attribute t = g.n; attribute s = Z::n; } part def Z2 :> Z { attribute :>> n; } }";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"u:n","ctx":"W","name":"m"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { part def W { attribute m; } part def Z { attribute n; attribute q = n; } part def B { part g : Z { attribute :>> n; } attribute t = g.n; attribute s = Z::n; } part def Z2 :> Z { attribute :>> n; } }"
    );
}

#[test]
fn rename_feature_follows_inherited_references_through_specializations() {
    // Arrange（境界値：2 段の特殊化 W3 :> W2 :> W の中の `:>> n`、引き継いだ n を使う式、型が W3 の h の `h.n`）
    let text = "package P { part def W { attribute n; } part def W2 :> W; part def W3 :> W2 { attribute :>> n; attribute k = n * 2; } part def B { part h : W3; attribute t = h.n; } }";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"u:n","ctx":"W","name":"m"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { part def W { attribute m; } part def W2 :> W; part def W3 :> W2 { attribute :>> m; attribute k = m * 2; } part def B { part h : W3; attribute t = h.m; } }"
    );
}

#[test]
fn rename_feature_stops_on_a_usage_that_redefines_its_own_general() {
    // Arrange（異常系：p の一般の側が自分の中の q で、q が q を再定義する輪。たどり続けずに終わる）
    let text = "package P { part def W { attribute n; } part p :> p.q { part q :>> q; attribute k = n; } }";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"u:n","ctx":"W","name":"m"}"#);
    // Assert
    assert_eq!(
        after,
        "package P { part def W { attribute m; } part p :> p.q { part q :>> q; attribute k = n; } }"
    );
}

#[test]
fn set_attribute_is_refused_for_bad_or_used_names_and_stray_characters() {
    // 同値分割：空の名前・既にある名前・型や値に ; { } 改行・見つからない属性・本体のある属性
    let text = "package P { part def A { attribute m; attribute n; attribute b { } } }";
    assert_eq!(
        refused(text, r#"{"op":"setAttribute","key":"A","name":" "}"#),
        Message::new("edit.attribute-name-empty")
    );
    assert_eq!(
        refused(
            text,
            r#"{"op":"setAttribute","key":"A","attr":"m","name":"n"}"#
        ),
        Message::new("edit.attribute-exists").arg("name", "n")
    );
    assert_eq!(
        refused(
            text,
            r#"{"op":"setAttribute","key":"A","name":"x","value":"1; part q"}"#
        ),
        Message::new("edit.attribute-text-invalid")
    );
    assert_eq!(
        refused(
            text,
            r#"{"op":"setAttribute","key":"A","name":"x","type":"T = 1"}"#
        ),
        Message::new("edit.attribute-text-invalid")
    );
    assert_eq!(
        refused(
            text,
            r#"{"op":"setAttribute","key":"A","attr":"gone","name":"x"}"#
        ),
        Message::new("edit.attribute-missing").arg("name", "gone")
    );
    assert_eq!(
        refused(
            text,
            r#"{"op":"setAttribute","key":"A","attr":"b","name":"b2"}"#
        ),
        Message::new("edit.attribute-has-body")
    );
}

#[test]
fn remove_attribute_removes_the_line() {
    // Arrange
    let text = "package P {\n    part def A {\n        attribute m : Real;\n        attribute n;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"removeAttribute","key":"A","attr":"m"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def A {\n        attribute n;\n    }\n}\n"
    );
    assert_eq!(
        refused(text, r#"{"op":"removeAttribute","key":"A","attr":"gone"}"#),
        Message::new("edit.attribute-missing").arg("name", "gone")
    );
}

// ---- 複数のファイル（ADR-0021 §5） ----

const FLEET: &str = "package Fleet {\n    part def Car;\n    requirement def Safe;\n}\n";

/// ほかのファイル `FLEET` とつないで意図を当てる。
fn run_in(text: &str, json: &str) -> Result<String, Refused> {
    let intent: Intent = serde_json::from_str(json).unwrap_or_else(|e| panic!("{json}: {e}"));
    let others = vec![project::merge::parse_file(FLEET).expect("短いファイル")];
    edit_in(text, others, &intent).map(|out| apply(text, &out.edits))
}

#[test]
fn element_of_another_file_is_not_rewritten() {
    // Arrange（異常系：ほかのファイルの要素の名前の変更・削除）
    let text = "package App {\n    import Fleet::*;\n    part c : Car;\n}\n";
    for json in [
        r#"{"op":"rename","key":"Car","name":"Bus"}"#,
        r#"{"op":"delete","keys":["Car"]}"#,
    ] {
        // Act
        let got = run_in(text, json);
        // Assert
        assert_eq!(
            got,
            Err(Refused {
                reason: Message::new("edit.in-other-file"),
                file: Some(1),
                shown_in: None
            }),
            "{json}"
        );
    }
}

#[test]
fn element_of_the_open_file_is_rewritten_with_other_files() {
    // Arrange
    let text = "package App {\n    import Fleet::*;\n    part c : Car;\n}\n";
    // Act
    let got = run_in(text, r#"{"op":"rename","key":"c","name":"d"}"#);
    // Assert
    assert_eq!(
        got.as_deref(),
        Ok("package App {\n    import Fleet::*;\n    part d : Car;\n}\n")
    );
}

#[test]
fn relation_to_another_file_without_import_uses_the_qualified_name() {
    // Arrange（import が無いと名前だけでは見えないので、修飾名で書く（ADR-0021。#232））
    let text = "package App {\n    part def Fleet2 { part b : Fleet::Car; }\n    satisfy Fleet::Safe by Fleet2;\n    part def Other;\n}\n";
    // Act
    let comp = run_in(
        text,
        r#"{"op":"connect","rel":"comp","from":"Other","to":"Car"}"#,
    );
    let sat = run_in(
        text,
        r#"{"op":"connect","rel":"satisfy","from":"Other","to":"Safe"}"#,
    );
    // Assert
    let comp = comp.expect("書ける");
    assert!(comp.contains("part car : Fleet::Car;"), "{comp}");
    let sat = sat.expect("書ける");
    assert!(sat.contains("satisfy Fleet::Safe by Other;"), "{sat}");
}

#[test]
fn relation_to_another_file_is_written_in_the_open_file() {
    // Arrange（ほかのファイルの要求を満たす関係は、表示中のファイルに書く。Safe は既にある関係で図に出ている）
    let added = "package App {\n    import Fleet::*;\n    part def Brake;\n    part def Horn;\n    part c : Car;\n    satisfy Safe by Brake;\n}\n";
    // Act
    let got = run_in(
        added,
        r#"{"op":"connect","rel":"satisfy","from":"Horn","to":"Safe"}"#,
    );
    // Assert
    let after = got.expect("書ける");
    assert!(after.contains("satisfy Safe by Horn;"), "{after}");
    assert!(
        after.starts_with("package App {") && after.ends_with("}\n"),
        "{after}"
    );
}

/// ほかのファイル 1 つ（`other`）とつないで意図を当てる。
fn run_with(text: &str, other: &str, json: &str) -> Result<String, Refused> {
    let intent: Intent = serde_json::from_str(json).unwrap_or_else(|e| panic!("{json}: {e}"));
    let others = vec![project::merge::parse_file(other).expect("短いファイル")];
    edit_in(text, others, &intent).map(|out| apply(text, &out.edits))
}

// 表示中のファイルの要素への操作が、ほかのファイルの中身によって断られないこと（探すだけの走査で、ほかのファイルの位置に触れない）

const OWN: &str = "package A {\n    part def X;\n}\n";

#[test]
fn definition_of_the_open_file_is_renamed_whatever_other_files_hold() {
    // Arrange（同値分割：ほかのファイルが、別の定義を持つ・X を参照する・定義の中に同じ名前を持つ。境界：`package B;` だけ・空）
    for other in [
        "package B {\n    part def Y;\n}\n",
        "package B {\n    part y : A::X;\n}\n",
        "package B {\n    part def M {\n        part def X;\n    }\n}\n",
        "package B;\n",
        "",
    ] {
        // Act
        let got = run_with(OWN, other, r#"{"op":"rename","key":"X","name":"Z"}"#);
        // Assert（変えるのは表示中のファイルだけ。F-EDIT-3）
        assert_eq!(
            got.as_deref(),
            Ok("package A {\n    part def Z;\n}\n"),
            "{other:?}"
        );
    }
}

#[test]
fn usage_of_the_open_file_is_renamed_when_another_file_declares_the_same_name() {
    // Arrange（ほかのファイルの定義の中の同じ名前は、表示中のファイルの名前を隠さない）
    let text = "package A {\n    part def K {\n        part x;\n    }\n}\n";
    let other = "package B {\n    part def M {\n        part x;\n    }\n}\n";
    // Act
    let got = run_with(
        text,
        other,
        r#"{"op":"rename","key":"u:x","ctx":"K","name":"z"}"#,
    );
    // Assert
    assert_eq!(
        got.as_deref(),
        Ok("package A {\n    part def K {\n        part z;\n    }\n}\n")
    );
}

#[test]
fn definition_is_added_to_the_open_file_whatever_other_files_hold() {
    // Arrange（同値分割：ほかのファイルに同じ種類の定義がある・無い。境界：`package B;` だけ・コメントだけ・空）
    for (kind, name, other) in [
        ("part def", "NewPart", "package B {\n    part def Y;\n}\n"),
        (
            "requirement def",
            "NewRequirement",
            "package B {\n    requirement def R;\n}\n",
        ),
        (
            "action def",
            "NewAction",
            "package B {\n    action def Act;\n}\n",
        ),
        (
            "state def",
            "NewStates",
            "package B {\n    state def St;\n}\n",
        ),
        (
            "part def",
            "NewPart",
            "package B {\n    requirement def R;\n}\n",
        ),
        ("part def", "NewPart", "package B;\n"),
        ("part def", "NewPart", "// メモ\n"),
        ("part def", "NewPart", ""),
    ] {
        // Act
        let got = run_with(
            OWN,
            other,
            &format!(r#"{{"op":"addNode","kind":"{kind}"}}"#),
        );
        // Assert（表示中のファイルの package に置く）
        let after = got.unwrap_or_else(|r| panic!("{kind} {other:?}: {r:?}"));
        assert!(
            after.starts_with("package A {\n    part def X;\n") && after.ends_with("    }\n}\n"),
            "{kind} {other:?}: {after}"
        );
        assert!(after.contains(&format!("    {kind} {name} {{")), "{after}");
    }
}

#[test]
fn package_of_another_file_is_not_chosen_when_the_open_file_has_none() {
    // Arrange（境界：表示中のファイルに package が無く、ほかのファイルにだけある）
    let (text, other) = ("part def X;\n", "package B;\n");
    // Act
    let made = run_with(
        text,
        other,
        r#"{"op":"addNode","kind":"part def","newPackage":"M"}"#,
    );
    let none = run_with(text, other, r#"{"op":"addNode","kind":"part def"}"#);
    let view = run_with(
        text,
        other,
        r#"{"op":"saveView","name":"v","kind":"general","targets":[]}"#,
    );
    // Assert（作る名前があれば表示中のファイルに package を作る。無ければ、package が無いという理由で断る）
    assert_eq!(
        made.as_deref(),
        Ok("part def X;\n\npackage M {\n    part def NewPart {\n    }\n}\n")
    );
    assert_eq!(
        none,
        Err(Refused {
            reason: Message::new("edit.element-no-package"),
            file: None,
            shown_in: None
        })
    );
    assert_eq!(
        view,
        Err(Refused {
            reason: Message::new("edit.view-no-package"),
            file: None,
            shown_in: None
        })
    );
}

#[test]
fn element_of_the_open_file_is_deleted_when_another_file_has_a_dependency() {
    // Arrange（ほかのファイルの依存の文は、消す相手を探すだけでも調べない）
    let other = "package B {\n    part def P;\n    part def Q;\n    dependency from P to Q;\n}\n";
    // Act
    let got = run_with(OWN, other, r#"{"op":"delete","keys":["X"]}"#);
    // Assert
    assert_eq!(got.as_deref(), Ok("package A {\n}\n"));
}

#[test]
fn relation_is_written_in_the_open_file_when_another_file_has_the_same_kind() {
    // Arrange（ほかのファイルに同じ種類の関係があっても、その隣（ほかのファイル）には書かない）
    let text = "package A {\n    part def X;\n    requirement def R;\n    requirement def S;\n}\n";
    let other = "package B {\n    part def P;\n    requirement def Q;\n    requirement def T;\n    satisfy Q by P;\n    #derivation dependency from Q to T;\n}\n";
    for (json, line) in [
        (
            r#"{"op":"connect","rel":"satisfy","from":"X","to":"R"}"#,
            "    satisfy R by X;\n}\n",
        ),
        (
            r#"{"op":"connect","rel":"derive","from":"R","to":"S"}"#,
            "    #derivation dependency from R to S;\n}\n",
        ),
    ] {
        // Act
        let got = run_with(text, other, json);
        // Assert
        let after = got.unwrap_or_else(|r| panic!("{json}: {r:?}"));
        assert!(after.ends_with(line), "{json}: {after}");
    }
}

#[test]
fn element_of_another_file_is_still_not_rewritten_when_the_open_file_has_the_same_kind() {
    // Arrange（異常系：ほかのファイルで宣言された定義の名前の変更・削除は、今までどおり、そのファイルを添えて断る）
    let text = "package A {\n    import B::*;\n    part def X;\n    part y : Y;\n}\n";
    let other = "package B {\n    part def Y;\n}\n";
    for json in [
        r#"{"op":"rename","key":"Y","name":"Z"}"#,
        r#"{"op":"delete","keys":["Y"]}"#,
    ] {
        // Act
        let got = run_with(text, other, json);
        // Assert
        assert_eq!(
            got,
            Err(Refused {
                reason: Message::new("edit.in-other-file"),
                file: Some(1),
                shown_in: None
            }),
            "{json}"
        );
    }
}

// ---- 状態・アクションを削除すると、それを指す遷移・順序の文も消える（#297 B-2） ----

#[test]
fn delete_state_removes_the_transitions_that_point_to_it() {
    // Arrange（同値分割：先が消す状態の遷移・元が消す状態の遷移。関わらない遷移と最初の遷移は残す）
    let text = "package P {\n    state def Mode {\n        entry; then idle;\n        state idle;\n        state run;\n        state stop;\n        transition t1 first idle accept Go then run;\n        transition first run then stop;\n        transition first idle then stop;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["s:run"],"ctx":"Mode"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    state def Mode {\n        entry; then idle;\n        state idle;\n        state stop;\n        transition first idle then stop;\n    }\n}\n"
    );
}

#[test]
fn delete_state_removes_the_first_transition_but_keeps_the_entry_action() {
    // Arrange（境界値：最初の遷移の先を消す。`entry;` は状態の振る舞いなので残す）
    let text = "package P {\n    state def Mode {\n        entry action init; then idle;\n        state idle;\n        state run;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["s:idle"],"ctx":"Mode"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    state def Mode {\n        entry action init; \n        state run;\n    }\n}\n"
    );
}

#[test]
fn delete_state_removes_the_shorthand_transitions_that_follow_it() {
    // Arrange（境界値：直前の状態から引く短い書き方。消す状態 b の後ろの `then c;`・`accept E then a;` は b からの遷移なので消す。
    // 残すと、前の状態 a からの遷移に変わってしまう。b の前の `then b;` は a から b への遷移なので消す）
    let text = "package P {\n    state def S {\n        state a;\n        then b;\n        state b;\n        then c;\n        accept E then a;\n        state c;\n        then a;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["s:b"],"ctx":"S"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    state def S {\n        state a;\n        state c;\n        then a;\n    }\n}\n"
    );
}

#[test]
fn delete_state_removes_a_following_shorthand_transition_to_a_missing_state() {
    // Arrange（異常系：相手が見つからない短い書き方の遷移。線にはなっていないが、残すと前の状態からの遷移に変わる）
    let text = "package P {\n    state def S {\n        state a;\n        state b;\n        then nope;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["s:b"],"ctx":"S"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    state def S {\n        state a;\n    }\n}\n"
    );
}

#[test]
fn delete_state_keeps_the_transitions_of_other_states() {
    // Arrange（境界値：消す状態の前の状態の遷移、同じ名前の別の状態定義の遷移は残す）
    let text = "package P {\n    state def S {\n        state a;\n        then c;\n        state b;\n        state c;\n    }\n    state def T {\n        state b;\n        state c;\n        transition first b then c;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["s:b"],"ctx":"S"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    state def S {\n        state a;\n        then c;\n        state c;\n    }\n    state def T {\n        state b;\n        state c;\n        transition first b then c;\n    }\n}\n"
    );
}

#[test]
fn delete_state_removes_the_transitions_to_the_states_inside_it() {
    // Arrange（入れ子：消す状態の中の状態を指す、外に書いた遷移も消す）
    let text = "package P {\n    state def S {\n        state off;\n        state on {\n            state low;\n        }\n        transition first off then on.low;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["s:on"],"ctx":"S"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    state def S {\n        state off;\n    }\n}\n"
    );
}

#[test]
fn delete_action_removes_the_successions_that_point_to_it() {
    // Arrange（同値分割：`first a1 then a3;` の文・消す要素から引く `then done;`。a2 までの流れは残す）
    let text = "package P {\n    action def Do {\n        first start;\n        then action a1;\n        then action a2;\n        then action a3;\n        then done;\n        first a1 then a3;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["a:a3"],"ctx":"Do"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    action def Do {\n        first start;\n        then action a1;\n        then action a2;\n    }\n}\n"
    );
}

#[test]
fn delete_action_in_the_middle_keeps_the_next_action_without_its_succession() {
    // Arrange（境界値：`then action a3;` は a2 から a3 への順序と a3 の宣言。a2 を消すと順序（then）だけが消え、a3 は残る）
    let text = "package P {\n    action def Do {\n        first start;\n        then action a1;\n        then action a2;\n        then action a3;\n        then done;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["a:a2"],"ctx":"Do"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    action def Do {\n        first start;\n        then action a1;\n        action a3;\n        then done;\n    }\n}\n"
    );
}

#[test]
fn delete_action_removes_guarded_successions_to_it() {
    // Arrange（ガード付きの順序 `if … then b;`・`else c;` の先を消す）
    let (after, _) = run(FLOW, r#"{"op":"delete","keys":["a:c"],"ctx":"A"}"#);
    // Assert
    assert!(
        !after.contains("else c;") && !after.contains("action c;"),
        "{after}"
    );
    assert!(
        after.contains("        if x > 0 then b;\n        action b;\n        first b then done;"),
        "{after}"
    );
}

#[test]
fn delete_action_removes_the_flows_between_its_parameters() {
    // Arrange（アクティビティ図の流れの線。消すアクションのパラメータを端にする flow の文も消す）
    let text = "package P {\n    action def Do {\n        action a { out x; }\n        action b { in y; }\n        action c { in z; }\n        flow from a.x to b.y;\n        flow from a.x to c.z;\n    }\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"delete","keys":["a:b"],"ctx":"Do"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    action def Do {\n        action a { out x; }\n        action c { in z; }\n        flow from a.x to c.z;\n    }\n}\n"
    );
}

// ---- 名前の「::」は断る（#297 B-3） ----

#[test]
fn names_with_double_colon_are_refused_with_the_reason() {
    // Arrange（異常系：「::」を含む名前。引用名に書けるが、名前の区切りと区別できず、その要素への線が消えるので断る。
    // 同値分割：要素の名前・図の名前（作成・変更）・属性の名前・メッセージの名前。境界値：「::」だけ・先頭・末尾）
    let text = "package P {\n    part def A;\n    part a : A;\n    view v;\n    occurrence def S { part x : A; message m1 from x to x; }\n}\n";
    for bad in ["Sub::Part", "::", "::a", "a::"] {
        for json in [
            format!(r#"{{"op":"rename","key":"A","name":"{bad}"}}"#),
            format!(r#"{{"op":"saveView","name":"{bad}","kind":"general","targets":[]}}"#),
            format!(r#"{{"op":"renameView","view":"v","name":"{bad}"}}"#),
            format!(r#"{{"op":"setAttribute","key":"A","name":"{bad}","type":"","value":""}}"#),
            format!(
                r#"{{"op":"updateMessage","ctx":"S","id":"msg|0|m1","name":"{bad}","type":""}}"#
            ),
        ] {
            // Act
            let why = refused(text, &json);
            // Assert
            assert_eq!(why, Message::new("edit.name-has-separator"), "{json}");
        }
    }
}

#[test]
fn names_with_a_single_colon_are_still_written_as_quoted_names() {
    // Arrange（境界値：「:」1 つは名前の区切りではないので、これまでどおり引用名で書く）
    let text = "package P {\n    part def A;\n    part a : A;\n}\n";
    // Act
    let (after, _) = run(text, r#"{"op":"rename","key":"A","name":"a:b"}"#);
    // Assert
    assert_eq!(
        after,
        "package P {\n    part def 'a:b';\n    part a : 'a:b';\n}\n"
    );
}

// ---- ほかのファイルが使っている要素の削除は、正しい理由で断る（#297 B-5） ----

#[test]
fn deleting_an_element_that_a_view_of_another_file_shows_is_refused_with_the_real_reason() {
    // Arrange（異常系：ほかのファイルの図がその要素だけを出している（修飾名・import した名前）。消す要素は表示中のファイルにあるので、
    // 「ほかのファイルの要素」（file）ではなく、図に出しているファイル（shown_in）を添えて断る）
    let text = "package A {\n    part def X;\n}\n";
    for other in [
        "package V {\n    view v {\n        expose A::X;\n    }\n}\n",
        "package V {\n    import A::*;\n    view v {\n        expose X;\n    }\n}\n",
    ] {
        // Act
        let got = run_with(text, other, r#"{"op":"delete","keys":["X"]}"#);
        // Assert
        assert_eq!(
            got,
            Err(Refused {
                reason: Message::new("edit.shown-in-other-file"),
                file: None,
                shown_in: Some(1)
            }),
            "{other}"
        );
    }
}

#[test]
fn deleting_an_element_of_another_file_is_still_refused_as_an_element_of_that_file() {
    // Arrange（境界値：消す要素そのものがほかのファイルにあり、そのファイルの図にも出ている。要素のあるファイル（file）を優先して断る）
    let text = "package A {\n    import V::*;\n    part y : Y;\n}\n";
    let other = "package V {\n    part def Y;\n    view v {\n        expose V::Y;\n    }\n}\n";
    // Act
    let got = run_with(text, other, r#"{"op":"delete","keys":["Y"]}"#);
    // Assert
    assert_eq!(
        got,
        Err(Refused {
            reason: Message::new("edit.in-other-file"),
            file: Some(1),
            shown_in: None
        })
    );
}

#[test]
fn deleting_an_element_that_another_file_only_types_or_exposes_with_its_package_is_not_refused() {
    // Arrange（境界値：型で使うだけ・関係の文で指すだけ・package の中身をまとめて出す expose（その要素だけを出してはいない）・
    // 別の要素を出す expose は、削除を止めない。ファイルをまたぐ書き換えはしない（ADR-0021 §5））
    let text = "package A {\n    part def X;\n    part def Y;\n}\n";
    for other in [
        "package B {\n    part y : A::X;\n}\n",
        "package B {\n    requirement def R;\n    satisfy R by A::X;\n}\n",
        "package V {\n    view v {\n        expose A::*;\n    }\n}\n",
        "package V {\n    view v {\n        expose A::Y;\n    }\n}\n",
    ] {
        // Act
        let got = run_with(text, other, r#"{"op":"delete","keys":["X"]}"#);
        // Assert
        assert_eq!(
            got.as_deref(),
            Ok("package A {\n    part def Y;\n}\n"),
            "{other}"
        );
    }
}

// ---- 修飾名で要素を指す（`q:`。ADR-0024 の 1、F-AI-2） ----

const QUALIFIED: &str = "package Shop {\n    requirement def Fast;\n    part def Cart {\n        attribute n : Integer;\n    }\n    part def '電気 ケトル';\n    package Inner {\n        part def Cart;\n    }\n}\n";

#[test]
fn qualified_name_key_renames_the_element_it_names() {
    // Arrange（同じ名前の Cart が 2 つある。修飾名で外側と内側を指し分ける）
    let outer = r#"{"op":"rename","key":"q:Shop::Cart","name":"Basket"}"#;
    let inner = r#"{"op":"rename","key":"q:Shop::Inner::Cart","name":"Basket"}"#;
    // Act
    let (a, _) = run(QUALIFIED, outer);
    let (b, _) = run(QUALIFIED, inner);
    // Assert
    assert!(
        a.contains("    part def Basket {\n") && a.contains("        part def Cart;\n"),
        "{a}"
    );
    assert!(
        b.contains("    part def Cart {\n") && b.contains("        part def Basket;\n"),
        "{b}"
    );
}

#[test]
fn qualified_name_key_reaches_nested_members_and_quoted_names() {
    // Arrange（図に描かない入れ子の属性と、引用名）
    let member = r#"{"op":"rename","key":"q:Shop::Cart::n","name":"count"}"#;
    let quoted = r#"{"op":"rename","key":"q:Shop::'電気 ケトル'","name":"Kettle"}"#;
    // Act
    let (a, _) = run(QUALIFIED, member);
    let (b, _) = run(QUALIFIED, quoted);
    // Assert
    assert!(a.contains("        attribute count : Integer;\n"), "{a}");
    assert!(b.contains("    part def Kettle;\n"), "{b}");
}

#[test]
fn qualified_name_key_works_for_doc_delete_and_relations() {
    // Arrange
    let doc = r#"{"op":"setDoc","key":"q:Shop::Cart","text":"かご"}"#;
    let delete = r#"{"op":"delete","keys":["q:Shop::Inner::Cart"]}"#;
    let connect = r#"{"op":"connect","rel":"satisfy","from":"q:Shop::Cart","to":"q:Shop::Fast"}"#;
    // Act
    let (a, _) = run(QUALIFIED, doc);
    let (b, _) = run(QUALIFIED, delete);
    let (c, _) = run(QUALIFIED, connect);
    // Assert
    assert!(a.contains("doc /* かご */"), "{a}");
    assert!(
        !b.contains("        part def Cart;") && b.contains("    part def Cart {"),
        "{b}"
    );
    assert!(c.contains("satisfy Fast by Cart;"), "{c}");
}

#[test]
fn qualified_name_key_that_names_nothing_is_refused_with_the_name() {
    // Arrange（異常系：無い要素・修飾の足りない名前・空）
    let cases = ["q:Shop::Nope", "q:Cart", "q:"];
    // Act
    let got = cases.map(|key| {
        refused(
            QUALIFIED,
            &format!(r#"{{"op":"rename","key":"{key}","name":"X"}}"#),
        )
    });
    // Assert
    assert_eq!(
        got,
        [
            Message::new("edit.element-missing").arg("key", "Shop::Nope"),
            Message::new("edit.element-missing").arg("key", "Cart"),
            Message::new("edit.element-missing").arg("key", ""),
        ]
    );
}

#[test]
fn qualified_name_key_of_another_file_is_not_rewritten() {
    // Arrange（異常系：ほかのファイルの要素。画面のキーと同じく、そのファイルを開くよう断る）
    let text = "package App {\n    part def Local;\n}\n";
    let json = r#"{"op":"rename","key":"q:Fleet::Car","name":"Bus"}"#;
    // Act
    let got = run_in(text, json).expect_err(json);
    // Assert
    assert_eq!(
        (got.reason, got.file),
        (Message::new("edit.in-other-file"), Some(1))
    );
}

// ---- 名前と入れる先を決めて要素を足す（`addElement`。ADR-0024 の 1、F-AI-2） ----

#[test]
fn add_element_writes_the_named_element_at_the_end_of_the_parent() {
    // Arrange
    let text = "package P {\n    part def A;\n}\n";
    // Act
    let (in_package, out) = run(
        text,
        r#"{"op":"addElement","kind":"part def","name":"B","parent":"q:P"}"#,
    );
    let (in_definition, _) = run(
        text,
        r#"{"op":"addElement","kind":"attribute","name":"mass","parent":"q:P::A"}"#,
    );
    // Assert
    assert_eq!(
        in_package,
        "package P {\n    part def A;\n    part def B;\n}\n"
    );
    assert_eq!(out.select.as_deref(), Some("B"));
    assert_eq!(flashed(&in_package, &out), "    part def B;\n");
    assert_eq!(
        in_definition,
        "package P {\n    part def A {\n        attribute mass;\n    }\n}\n"
    );
}

#[test]
fn add_element_quotes_the_name_when_needed_and_trims_it() {
    // Arrange（境界値：空白を含む名前、予約語、前後の空白）
    let text = "package P {\n}\n";
    // Act
    let (spaced, _) = run(
        text,
        r#"{"op":"addElement","kind":"part def","name":"電気 ケトル","parent":"q:P"}"#,
    );
    let (keyword, _) = run(
        text,
        r#"{"op":"addElement","kind":"part def","name":" part ","parent":"q:P"}"#,
    );
    // Assert
    assert!(spaced.contains("    part def '電気 ケトル';\n"), "{spaced}");
    assert!(keyword.contains("    part def 'part';\n"), "{keyword}");
}

#[test]
fn add_element_refuses_bad_names_kinds_parents_and_duplicates() {
    // Arrange（異常系）
    let text = "package P {\n    part def A;\n}\n";
    let cases = [
        r#"{"op":"addElement","kind":"part def","name":"  ","parent":"q:P"}"#,
        r#"{"op":"addElement","kind":"part def","name":"a::b","parent":"q:P"}"#,
        r#"{"op":"addElement","kind":"widget","name":"B","parent":"q:P"}"#,
        r#"{"op":"addElement","kind":"part def","name":"A","parent":"q:P"}"#,
        r#"{"op":"addElement","kind":"part def","name":"B","parent":"q:Nope"}"#,
    ];
    // Act
    let got = cases.map(|json| refused(text, json));
    // Assert
    assert_eq!(
        got,
        [
            Message::new("edit.name-empty"),
            Message::new("edit.name-has-separator"),
            Message::new("edit.kind-not-addable").arg("kind", "widget"),
            Message::new("edit.name-taken").arg("name", "A"),
            Message::new("edit.element-missing").arg("key", "Nope"),
        ]
    );
}

#[test]
fn add_element_into_an_element_of_another_file_is_refused() {
    // Arrange（異常系：入れる先がほかのファイルにある）
    let text = "package App {\n}\n";
    let json = r#"{"op":"addElement","kind":"part def","name":"Bus","parent":"q:Fleet"}"#;
    // Act
    let got = run_in(text, json).expect_err(json);
    // Assert
    assert_eq!(
        (got.reason, got.file),
        (Message::new("edit.in-other-file"), Some(1))
    );
}
