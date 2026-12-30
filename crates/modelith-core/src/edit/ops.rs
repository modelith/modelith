//! 操作ごとのテキストの書き換え（暫定コアの `web/src/app/ops.ts` と同じ書き方）。

use std::collections::HashSet;

use super::more::sysml_name;
use super::text::{Target, indent_at, insert_into, lower_first, remove_range};
use super::{Change, Doc, Intent, Refusal, more};
use crate::Message;
use crate::project::{RelKind, Span, text::is_basic_name};
use crate::syntax::{SyntaxKind, is_keyword, tokenize};

/// 名前に、名前を変えるときに使えない文字（`'`・`\`・改行などの制御文字）があるか（`bad_name_reason` が `edit.name-bad-character` で断る）。
///
/// # 引数
///
/// - `name`：付けようとする名前
///
/// # 戻り値
///
/// 使えない文字があれば true。
///
/// # 例
///
/// ```text
/// has_bad_name_char("it's")   → true
/// has_bad_name_char("a\nb")   → true
/// has_bad_name_char("電気 ケトル") → false
/// ```
fn has_bad_name_char(name: &str) -> bool {
    name.chars()
        .any(|c| c == '\'' || c == '\\' || c.is_control())
}

/// 付けようとする名前が使えないなら、断る理由の文を返す。使えない文字（`has_bad_name_char`）と、名前の区切りの「::」を確かめる。
///
/// # 引数
///
/// - `name`：付けようとする名前
///
/// # 戻り値
///
/// 使えなければ理由の文（`edit.name-bad-character`・`edit.name-has-separator`）、使えれば None。
///
/// # 例
///
/// ```text
/// bad_name_reason("it's")      → Some(edit.name-bad-character{})
/// bad_name_reason("Sub::Part") → Some(edit.name-has-separator{})
/// bad_name_reason("a:b")       → None   // 「:」1 つは区切りではない
/// bad_name_reason("電気 ケトル") → None
/// ```
pub(super) fn bad_name_reason(name: &str) -> Option<Message> {
    if has_bad_name_char(name) {
        return Some(Message::new("edit.name-bad-character"));
    }
    name.contains("::")
        .then(|| Message::new("edit.name-has-separator"))
}

/// 名前が、テキストの書き方で使う言葉（SysML v2 の予約語）なら、断る理由の文を返す（予約語の名前はテキストを壊すため。#266）。
///
/// # 引数
///
/// - `name`：付けようとする名前（基本名）
///
/// # 戻り値
///
/// 予約語なら理由の文、そうでなければ None。
///
/// # 例
///
/// ```text
/// keyword_problem("def")   → Some(edit.name-is-keyword{name=def})
/// keyword_problem("Lamp")  → None
/// keyword_problem("Part")  → None   // 大文字の違う語は予約語でない
/// ```
pub(super) fn keyword_problem(name: &str) -> Option<Message> {
    is_keyword(name).then(|| Message::new("edit.name-is-keyword").arg("name", name))
}

/// 追加する定義の名前（種類ごと）。
const NEW_NAME: &[(&str, &str)] = &[
    ("part def", "NewPart"),
    ("requirement def", "NewRequirement"),
    ("constraint def", "NewConstraint"),
    ("concern def", "NewConcern"),
    ("verification def", "NewVerification"),
    ("analysis def", "NewAnalysis"),
    ("state def", "NewStates"),
    ("action def", "NewAction"),
    ("attribute def", "NewParams"),
    ("occurrence def", "NewScenario"),
];

/// 定義を持つときのキーワード（「部品として持つ」の書き方）。
const KW_FOR: &[(&str, &str)] = &[
    ("part def", "part"),
    ("requirement def", "requirement"),
    ("constraint def", "constraint"),
    ("state def", "exhibit state"),
    ("action def", "perform action"),
    ("analysis def", "analysis"),
    ("verification def", "verification"),
    ("port def", "port"),
    ("item def", "item"),
    ("attribute def", "attribute"),
    ("concern def", "concern"),
    ("calc def", "calc"),
    ("interface def", "interface"),
];

/// 2 列の表（`NEW_NAME`・`KW_FOR` など）から、キーに当たる値を引く。
///
/// # 引数
///
/// - `table`：（キー, 値）の表
/// - `k`：引くキー（`part def` など、宣言の種類）
///
/// # 戻り値
///
/// 最初に当たった値。無ければ None。
///
/// # 例
///
/// ```text
/// lookup(NEW_NAME, "part def")  → Some("NewPart")
/// lookup(KW_FOR, "state def")   → Some("exhibit state")
/// lookup(NEW_NAME, "item def")  → None   // 表に無い
/// ```
fn lookup(table: &[(&str, &'static str)], k: &str) -> Option<&'static str> {
    table.iter().find(|(x, _)| *x == k).map(|(_, v)| *v)
}

/// 意図を、操作ごとの書き換えに振り分ける。キーで指す要素は、操作の前にすべて `find` で探す。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト（解析結果・モデルつき）
/// - `intent`：図の操作の意図（ADR-0016）
///
/// # 戻り値
///
/// 操作でできたテキスト（位置はバイト）と、選ぶ要素・光らせる範囲。要素が見つからないときや操作できないときは、画面にそのまま出す理由の文（`Err`）。
///
/// # 例
///
/// ```text
/// // d.text = "package P { part def NewPart; part def NewPart2; }" のとき
/// run(d, AddNode { kind: "part def" })        → Ok(select = Some("NewPart3"))
/// run(d, Rename { key: "Gone", name: "X" })   → Err(edit.element-missing{key=Gone})
/// ```
pub(super) fn run(d: &Doc<'_>, intent: &Intent) -> Result<Change, Refusal> {
    match intent {
        Intent::AddNode {
            kind,
            phase,
            new_package,
        } => add_node(d, kind, phase.as_deref(), new_package.as_deref()),
        Intent::AddElement { kind, name, parent } => {
            add_element(d, kind, name, &d.find(parent, None)?)
        }
        Intent::AddUsage { ctx, ty } => add_usage(d, ctx, ty),
        Intent::Rename { key, name, ctx } => rename(d, &d.find(key, ctx.as_deref())?, name),
        Intent::Delete { keys, ctx } => delete(d, keys, ctx.as_deref()),
        Intent::DeleteEdge { id, ctx } => delete_edge(d, id, ctx.as_deref()),
        Intent::AddMessage { ctx, from, to } => more::add_message(d, ctx, from, to),
        Intent::UpdateMessage { ctx, id, name, ty } => more::update_message(d, ctx, id, name, ty),
        Intent::MoveMessage { ctx, id, dir } => more::move_message(d, ctx, id, *dir),
        Intent::SetPhase { keys, value, ctx } => {
            let found = keys
                .iter()
                .map(|k| d.find(k, ctx.as_deref()))
                .collect::<Result<Vec<_>, _>>()?;
            more::set_phase(d, &found, value)
        }
        Intent::InitPhases { new_package } => more::init_phases(d, new_package.as_deref()),
        Intent::MakePort {
            key,
            name,
            dir,
            ty,
            flows,
            ctx,
        } => more::make_port(
            d,
            &d.find(key, ctx.as_deref())?,
            name,
            dir,
            ty,
            flows,
            ctx.as_deref(),
        ),
        Intent::SetPortDir {
            key,
            port,
            dir,
            ctx,
        } => more::set_port_dir(d, &d.find(key, ctx.as_deref())?, port, dir),
        Intent::DeletePort { key, port, ctx } => {
            more::delete_port(d, &d.find(key, ctx.as_deref())?, port)
        }
        Intent::SaveView {
            name,
            kind,
            targets,
        } => {
            let found = targets
                .iter()
                .map(|k| d.find(k, None))
                .collect::<Result<Vec<_>, _>>()?;
            more::save_view(d, name, kind, &found)
        }
        Intent::AddToView { view, key } => more::add_to_view(d, view, &d.find(key, None)?),
        Intent::RemoveFromView { view, key } => {
            more::remove_from_view(d, view, &d.find(key, None)?)
        }
        Intent::RenameView { view, name } => more::rename_view(d, view, name),
        Intent::DeleteView { view } => more::delete_view(d, view),
        Intent::SetAttribute {
            key,
            attr,
            name,
            ty,
            value,
            ctx,
        } => more::set_attribute(
            d,
            &d.find(key, ctx.as_deref())?,
            attr.as_deref(),
            name,
            ty,
            value,
        ),
        Intent::RemoveAttribute { key, attr, ctx } => {
            more::remove_attribute(d, &d.find(key, ctx.as_deref())?, attr)
        }
        Intent::SetDoc { key, text, ctx } => more::set_doc(d, &d.find(key, ctx.as_deref())?, text),
        // 遷移は、状態遷移の図の要素のキー（終了の記号を含む）でつなぐ
        Intent::Connect {
            rel, from, to, ctx, ..
        } if rel == "transition" => super::states::add_transition(d, from, to, ctx.as_deref()),
        // 順序の線（継起）は、アクションの流れの図の要素のキー（開始・終了を含む）でつなぐ
        Intent::Connect {
            rel, from, to, ctx, ..
        } if rel == "succession" => super::flow::add_succession(d, from, to, ctx.as_deref()),
        Intent::Connect {
            rel,
            from,
            to,
            from_port,
            to_port,
            ctx,
        } => {
            let a = d.find(from, ctx.as_deref())?;
            let b = d.find(to, ctx.as_deref())?;
            connect(
                d,
                rel,
                &a,
                &b,
                from_port.as_deref(),
                to_port.as_deref(),
                ctx.as_deref(),
            )
        }
    }
}

/// キーで指した要素（宣言の番号）。
#[derive(Debug, Clone)]
pub(super) struct Found {
    pub entry: usize,
}

/// キーの要素が見つからないときの理由の文を作る（画面にそのまま出す。ADR-0014）。
///
/// # 引数
///
/// - `key`：見つからなかったキー（図の要素のキー、または `u:名前`・`l:名前`、図の対象のキー）
///
/// # 戻り値
///
/// 理由の文。
///
/// # 例
///
/// ```text
/// missing("Gone") → edit.element-missing{key=Gone}
/// missing("")     → edit.element-missing{key=}
/// ```
pub(crate) fn missing(key: &str) -> Refusal {
    Message::new("edit.element-missing").arg("key", key)
}

impl Doc<'_> {
    /// キーの要素。`u:名前`・`l:名前` は、ctx（部品定義・シナリオ）の中の部品・ライフライン。
    /// `u:部品.部品`（入れ子の部品）と `j:…`（n 項の接続の点。接続の使用を指す）は、内部ブロック図の要素として探す。
    /// `note:…` はメモ（コメントの宣言）として探す。`a:…` は、ctx（アクション定義）のアクションの流れの図の要素として、
    /// `s:…` は、ctx（状態定義）の状態遷移の図の要素として探す。
    /// それ以外のキーは、図の要素のキー（同じ名前が 2 つ目なら `名前@持ち主`）として探す。
    ///
    /// # 引数
    ///
    /// - `key`：要素のキー（`A`・`A@Q`・`u:e`・`l:x`・`note:#1`・修飾名の `q:P::A` など）
    /// - `ctx`：`u:`・`l:` のキーのときの図の対象のキー（部品定義・シナリオ）。None なら空のキーとして探す
    ///
    /// # 戻り値
    ///
    /// 見つかった宣言の番号。要素や図の対象が無ければ、理由の文（`Err`）。
    ///
    /// # 例
    ///
    /// ```text
    /// // d.text = "package P { part def E; part def C { part e : E; } }" のとき
    /// find("C", None)         → Ok(Found { entry: C の番号 })
    /// find("u:e", Some("C"))  → Ok(Found { entry: C の中の e の番号 })
    /// find("u:e.x", Some("C")) → Ok(Found { entry: E の中の x の番号 })   // E に part x があるとき
    /// find("note:#1", None)   → Ok(Found { entry: 名前の無い 1 つ目のメモの番号 })   // メモが E を注釈するとき
    /// find("a:x", Some("A"))  → Ok(Found { entry: A の中のアクション x の番号 })   // action def A { action x; } のとき
    /// find("a:start", Some("A")) → Err(edit.succession-marker-fixed{})
    /// find("s:on.low", Some("S")) → Ok(Found { entry: S の中の on の中の low の番号 })   // state def S { state on { state low; } } のとき
    /// find("u:e", None)       → Err(edit.element-missing{key=})   // 対象が無い
    /// find("q:P::C::e", None) → Ok(Found { entry: C の中の e の番号 })   // 修飾名（図の対象は要らない）
    /// find("q:P::Gone", None) → Err(edit.element-missing{key=P::Gone})
    /// find("Gone", None)      → Err(edit.element-missing{key=Gone})
    /// ```
    pub(super) fn find(&self, key: &str, ctx: Option<&str>) -> Result<Found, Refusal> {
        // 修飾名（`q:P::A`）は、画面の外から要素を指す形（ADR-0024 の 1）。表示中のファイルの宣言を先に探す（つないだ宣言の並びは、表示中のファイルが先）
        if let Some(name) = key.strip_prefix("q:") {
            return (0..self.p.entries.len())
                .find(|&i| {
                    !self.e(i).name.is_empty() && super::qualified_name(&self.p.entries, i) == name
                })
                .map(|entry| Found { entry })
                .ok_or_else(|| missing(name));
        }
        // 入れ子の部品（`u:a.b`）と n 項の接続の点（`j:…`）は、内部ブロック図と同じ決め方で探す
        if key.starts_with("j:") || key.strip_prefix("u:").is_some_and(|k| k.contains('.')) {
            let c = self.context(ctx.unwrap_or_default())?;
            return super::ibd::entry_of(self, c, key)
                .map(|entry| Found { entry })
                .ok_or_else(|| missing(key));
        }
        if let Some(name) = key.strip_prefix("u:").or_else(|| key.strip_prefix("l:")) {
            let c = self.context(ctx.unwrap_or_default())?;
            let child = self
                .e(c)
                .children
                .iter()
                .copied()
                .find(|&i| self.e(i).name == name);
            return child
                .map(|entry| Found { entry })
                .ok_or_else(|| missing(key));
        }
        // アクションの流れの図の要素（`a:…`）は、モデルのアクションの流れから探す（8.2.3.17）
        if key.starts_with("a:") {
            let c = self.context(ctx.unwrap_or_default())?;
            return super::flow::entry_of(self, c, key)?
                .map(|entry| Found { entry })
                .ok_or_else(|| missing(key));
        }
        // 状態遷移の図の要素（`s:…`）は、モデルの状態遷移の図から探す（8.2.3.18）
        if key.starts_with("s:") {
            let c = self.context(ctx.unwrap_or_default())?;
            return super::states::entry_of(self, c, key)?
                .map(|entry| Found { entry })
                .ok_or_else(|| missing(key));
        }
        // メモ（`note:…`）は、コメントの宣言を指す（8.2.3.4）
        if key.starts_with("note:") {
            return self
                .m
                .notes
                .iter()
                .find(|n| n.key == key)
                .map(|n| Found { entry: n.entry })
                .ok_or_else(|| missing(key));
        }
        self.m
            .nodes
            .iter()
            .find(|n| n.key == key)
            .map(|n| Found { entry: n.entry })
            .ok_or_else(|| missing(key))
    }

    /// 内部ブロック図・シーケンス図の対象（宣言の番号）。
    ///
    /// # 引数
    ///
    /// - `key`：図の対象の、図の要素のキー（部品定義・シナリオのキー）
    ///
    /// # 戻り値
    ///
    /// 対象の宣言の番号。キーの要素が無ければ、理由の文（`Err`）。
    ///
    /// # 例
    ///
    /// ```text
    /// // d.text = "package P { part def C; }" のとき
    /// context("C")    → Ok(C の番号)
    /// context("Gone") → Err(edit.element-missing{key=Gone})
    /// ```
    pub(super) fn context(&self, key: &str) -> Result<usize, Refusal> {
        self.m
            .nodes
            .iter()
            .find(|n| n.key == key)
            .map(|n| n.entry)
            .ok_or_else(|| missing(key))
    }

    /// テキストに出てくる、名前のある宣言の名前すべて（新しい名前が使われていないかを調べるのに使う）。
    ///
    /// # 戻り値
    ///
    /// 名前の集まり（空の名前は含めない）。
    ///
    /// # 例
    ///
    /// ```text
    /// // d.text = "package P { part def A; part a : A; }" のとき
    /// names() → {"P", "A", "a"}
    /// // d.text = "" のとき
    /// names() → {}
    /// ```
    pub(super) fn names(&self) -> HashSet<&str> {
        self.p
            .entries
            .iter()
            .map(|e| e.name.as_str())
            .filter(|n| !n.is_empty())
            .collect()
    }

    /// 表示中のファイルの、書いた順で最初の package（ほかのファイルの package は選ばない。ADR-0021 §5）。暫定コアの `firstPackage`（`web/src/app/ops.ts`）と同じ。
    ///
    /// # 戻り値
    ///
    /// package の宣言の番号。表示中のファイルに package が無ければ None。
    ///
    /// # 例
    ///
    /// ```text
    /// // d.text = "part def A; package P { } package Q { }" のとき
    /// first_package() → Some(P の番号)
    /// // d.text = "part def A;" のとき
    /// first_package() → None
    /// // d.text = "part def A;" で、ほかのファイルが "package B;" のとき
    /// first_package() → None
    /// ```
    pub(super) fn first_package(&self) -> Option<usize> {
        // ほかのファイルの package には書けない（ADR-0021 §5）
        (0..self.p.entries.len()).find(|&i| self.e(i).kind == "package" && self.in_open_file(i))
    }

    /// e から上へたどった、最初の @Phase の値（自分か、外側の宣言から受け継ぐ）。値が空の指定は飛ばす。
    ///
    /// # 引数
    ///
    /// - `i`：宣言の番号
    ///
    /// # 戻り値
    ///
    /// フェーズの値（`stage = K::a` なら `a`）。自分にも外側にも無ければ None。
    ///
    /// # 例
    ///
    /// ```text
    /// // d.text = "package Q { @Phase { stage = K::a; } part def X; }" のとき
    /// phase_of(X の番号) → Some("a")   // Q から受け継ぐ
    /// // d.text = "package P { part def A; }" のとき
    /// phase_of(A の番号) → None
    /// ```
    pub(super) fn phase_of(&self, i: usize) -> Option<&str> {
        let mut a = Some(i);
        while let Some(x) = a {
            let e = self.e(x);
            let stage = e
                .meta
                .as_ref()
                .and_then(|m| m.0.iter().find(|(k, _)| k == "Phase"))
                .and_then(|(_, v)| v.0.iter().find(|(k, _)| k == "stage"));
            if let Some((_, v)) = stage.filter(|(_, v)| !v.is_empty()) {
                return Some(v);
            }
            a = e.pe;
        }
        None
    }

    /// 子の名前と重ならない名前（base、base2、base3 …）。暫定コアの `uniqueChild` と同じ。直下の子の名前だけと比べる。
    ///
    /// # 引数
    ///
    /// - `i`：子を持つ宣言の番号
    /// - `base`：もとにする名前
    ///
    /// # 戻り値
    ///
    /// 直下の子に無い名前。
    ///
    /// # 例
    ///
    /// ```text
    /// // d.text = "part def C { part e : E; }" のとき
    /// unique_child(C の番号, "e") → "e2"
    /// unique_child(C の番号, "f") → "f"   // 重ならなければそのまま
    /// ```
    pub(super) fn unique_child(&self, i: usize, base: &str) -> String {
        let taken: HashSet<&str> = self
            .e(i)
            .children
            .iter()
            .map(|&c| self.e(c).name.as_str())
            .collect();
        unique(base, |n| taken.contains(n))
    }
}

/// 使われていない名前（base、base2、base3 …）を、使われているかを調べる関数で探す。
///
/// # 引数
///
/// - `base`：もとにする名前
/// - `taken`：名前が使われていれば true を返す関数
///
/// # 戻り値
///
/// 使われていない最初の名前。
///
/// # 例
///
/// ```text
/// unique("NewPart", |n| ["NewPart", "NewPart2"].contains(&n)) → "NewPart3"
/// unique("NewPart", |_| false)                                → "NewPart"
/// ```
pub(super) fn unique(base: &str, taken: impl Fn(&str) -> bool) -> String {
    let mut n = base.to_owned();
    let mut k = 2;
    while taken(&n) {
        n = format!("{base}{k}");
        k += 1;
    }
    n
}

/// 定義を追加する。置く package は、表示中のファイルで同じ種類の要素が最後に置かれた package（無ければ最初の package）。
/// package が無く `new_package` があれば、テキストの末尾（`@layout` コメントの前）に作ってそこに置く。
/// 名前は種類ごとの `NewPart` などで、使われていれば番号を付ける。フェーズの指定は、置く package から受け継ぐ値と違うときだけ書く。
/// 暫定コアの `OPS.addNode`（`web/src/app/ops.ts`）と同じ書き方。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `kind`：追加する定義の種類（`part def`・`requirement def` など）
/// - `phase`：絞り込み中のフェーズの値（`detail` など）。None なら書かない
/// - `new_package`：package が無いときに作る package の名前
///
/// # 戻り値
///
/// 追加後のテキストと、選ぶ名前・光らせる範囲（足した定義）。package が無く作る名前も無いとき、作る名前が使えないときは理由の文（`Err`）。
///
/// # 例
///
/// ```text
/// add_node(Doc("package P { part def NewPart; part def NewPart2; }"), "part def", None, None)
///   → Ok(select = Some("NewPart3"))
/// add_node(Doc("// メモ\n/* @layout {} */\n"), "part def", None, Some("Model"))
///   → Ok(text = "// メモ\n\npackage Model {\n    part def NewPart {\n    }\n}\n\n/* @layout {} */\n")
/// add_node(Doc("part def A;"), "part def", None, None)
///   → Err(edit.element-no-package{})
/// ```
fn add_node(
    d: &Doc<'_>,
    kind: &str,
    phase: Option<&str>,
    new_package: Option<&str>,
) -> Result<Change, Refusal> {
    // 置くのは表示中のファイルなので、ほかのファイルの同じ種類の要素は見ない（ADR-0021 §5）
    let pkg = (0..d.p.entries.len())
        .rev()
        .filter(|&i| d.in_open_file(i))
        .map(|i| d.e(i))
        .find(|e| e.kind == kind && e.pe.is_some_and(|p| d.e(p).kind == "package"))
        .and_then(|e| e.pe)
        .or_else(|| d.first_package());
    let (text, target, inherited) = match (pkg, new_package) {
        (Some(p), _) => (d.text.to_owned(), d.target(p), d.phase_of(p)),
        (None, Some(name)) => {
            let (text, target) = append_package(d.text, name)?;
            (text, target, None)
        }
        (None, None) => return Err(Message::new("edit.element-no-package")),
    };
    let names = d.names();
    let name = unique(lookup(NEW_NAME, kind).unwrap_or("NewElement"), |n| {
        names.contains(n)
    });
    let mut lines = Vec::new();
    if let (Some(ph), Some(_), Some(en)) = (phase, &d.m.phases, &d.m.phase_enum)
        && inherited != Some(ph)
    {
        lines.push(format!("@Phase {{ stage = {en}::{ph}; }}"));
    }
    match kind {
        // l10n-ignore: モデルに書くテキスト（文言の辞書ではなく、足す要素のひな形）
        "requirement def" => lines.push("doc /* ここに要求文を書く */".to_owned()),
        "constraint def" => {
            lines.extend(["in x : Real; in y : Real;".to_owned(), "y == x".to_owned()])
        }
        // l10n-ignore: モデルに書くテキスト（足す要素のひな形）
        "occurrence def" => lines.push("doc /* シナリオの説明 */".to_owned()),
        _ => {}
    }
    let i1 = format!("{}    ", indent_at(&text, target.start));
    let i2 = format!("{i1}    ");
    let body: String = lines.iter().map(|l| format!("\n{i2}{l}")).collect();
    let (text, a, b) = insert_into(&text, target, &format!("{kind} {name} {{{body}\n{i1}}}"));
    Ok(Change {
        text,
        select: Some(name),
        flash: Some((a, b)),
    })
}

/// 名前と入れる先を決めて、要素を追加する（画面の外からの追加。ADR-0024 の 1、F-AI-2）。入れる先の中身の最後に `種類 名前;` を足す。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `kind`：追加する要素の種類（`part def`・`attribute`・`package` など、テキストに書ける宣言の種類）
/// - `name`：付ける名前（前後の空白は除く。必要なら引用名にして書く）
/// - `parent`：入れる先の要素
///
/// # 戻り値
///
/// 追加後のテキストと、選ぶ名前・光らせる範囲（足した宣言）。名前が空・使えない文字を含む・入れる先に同じ名前がある、
/// 種類が宣言の種類でないときは理由の文（`Err`）。
///
/// # 例
///
/// ```text
/// // d.text = "package P {\n    part def A;\n}\n" のとき
/// add_element(d, "part def", "B", P)      → Ok(text = "package P {\n    part def A;\n    part def B;\n}\n")
/// add_element(d, "attribute", "mass", A)  → Ok(text = "package P {\n    part def A {\n        attribute mass;\n    }\n}\n")
/// add_element(d, "part def", "A", P)      → Err(edit.name-taken{name=A})
/// add_element(d, "widget", "B", P)        → Err(edit.kind-not-addable{kind=widget})
/// ```
fn add_element(d: &Doc<'_>, kind: &str, name: &str, parent: &Found) -> Result<Change, Refusal> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Message::new("edit.name-empty"));
    }
    if let Some(why) = bad_name_reason(name) {
        return Err(why);
    }
    if !crate::project::DECL_KINDS.contains(&kind) {
        return Err(Message::new("edit.kind-not-addable").arg("kind", kind));
    }
    let taken = d
        .e(parent.entry)
        .children
        .iter()
        .any(|&c| d.e(c).name == name);
    if taken {
        return Err(Message::new("edit.name-taken").arg("name", name));
    }
    let snippet = format!("{kind} {};", super::sysml_name(name));
    let (text, a, b) = insert_into(d.text, d.target(parent.entry), &snippet);
    Ok(Change {
        text,
        select: Some(name.to_owned()),
        flash: Some((a, b)),
    })
}

/// テキストの末尾（配置の `@layout` コメントがあればその前）に、空の package を足す（F-EDIT-7）。
/// 前のテキストとの間は空行 1 つにし、`@layout` コメントがあれば、その前にも空行を入れる。
///
/// # 引数
///
/// - `text`：元のテキスト
/// - `name`：作る package の名前（基本名。英字か `_` で始め、英字・数字・`_` だけ）
///
/// # 戻り値
///
/// 足した後のテキストと、足した package の位置（バイトオフセット。子を挿入できる形）。名前が使えなければ理由の文（`Err`）。
///
/// # 例
///
/// ```text
/// append_package("", "M")
///   → Ok(("package M {\n}\n", Target { start: 0, head_end: 10, close: Some(12) }))
/// append_package("part def A;", "M")
///   → Ok(("part def A;\n\npackage M {\n}\n", Target { start: 13, head_end: 23, close: Some(25) }))
/// append_package("", "1x")
///   → Err(edit.package-name-invalid{})
/// ```
pub(super) fn append_package(text: &str, name: &str) -> Result<(String, Target), Refusal> {
    if !is_basic_name(name) {
        return Err(Message::new("edit.package-name-invalid"));
    }
    if let Some(why) = keyword_problem(name) {
        return Err(why);
    }
    let cut = layout_comment_start(text).unwrap_or(text.len());
    let before = text[..cut].trim_end();
    let after = &text[cut..];
    let head = if before.is_empty() {
        String::new()
    } else {
        format!("{before}\n\n")
    };
    let block = format!("package {name} {{\n}}\n");
    let sep = if after.is_empty() { "" } else { "\n" };
    let next = format!("{head}{block}{sep}{after}");
    let close = head.len() + block.len() - 2;
    Ok((
        next,
        Target {
            start: head.len(),
            head_end: head.len() + format!("package {name} ").len(),
            close: Some(close),
        },
    ))
}

/// 移行期の `/* @layout … */` コメントの位置（暫定コアの LAYOUT_RE と同じく、閉じているものの最初の 1 つ）。
/// `/*` の後ろの空白は飛ばして `@layout` かを見る。
///
/// # 引数
///
/// - `text`：テキスト
///
/// # 戻り値
///
/// コメントの始まり（`/*` のバイトオフセット）。閉じた `@layout` コメントが無ければ None。
///
/// # 例
///
/// ```text
/// layout_comment_start("a /* @layout {} */") → Some(2)
/// layout_comment_start("/* x */")            → None
/// layout_comment_start("/* @layout {")       → None   // 閉じていない
/// ```
fn layout_comment_start(text: &str) -> Option<usize> {
    let mut from = 0;
    while let Some(i) = text[from..].find("/*") {
        let start = from + i;
        let rest = text[start + 2..].trim_start();
        if rest.starts_with("@layout") && rest.contains("*/") {
            return Some(start);
        }
        from = start + 2;
    }
    None
}

/// 内部ブロック図の部品・シーケンス図のライフラインを追加する（`part 名前 : 型;`）。
/// 名前は型の名前の先頭を小文字にしたもので、対象の中で重なれば番号を付ける。暫定コアの `OPS.addUsage` と同じ書き方。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `ctx`：図の対象（部品定義・シナリオ）のキー
/// - `ty`：部品の型の名前
///
/// # 戻り値
///
/// 追加後のテキストと、選ぶ名前・光らせる範囲（足した宣言）。図の対象が無ければ理由の文（`Err`）。
///
/// # 例
///
/// ```text
/// add_usage(Doc("package P { part def E; part def C { part e : E; } }"), "C", "E")
///   → Ok(text = "package P { part def E; part def C { part e : E; part e2 : E; } }", select = Some("e2"))
/// add_usage(Doc("package P { }"), "Gone", "E")
///   → Err(edit.element-missing{key=Gone})
/// ```
fn add_usage(d: &Doc<'_>, ctx: &str, ty: &str) -> Result<Change, Refusal> {
    let c = d.context(ctx)?;
    let name = d.unique_child(c, &lower_first(ty));
    let (text, a, b) = insert_into(d.text, d.target(c), &format!("part {name} : {ty};"));
    Ok(Change {
        text,
        select: Some(name),
        flash: Some((a, b)),
    })
}

/// テキストを字句に分け、トークンとその位置（バイト）を返す。空白・コメントのトークンも含める。
///
/// # 引数
///
/// - `text`：テキスト
///
/// # 戻り値
///
/// （トークンの種類, 始まりのバイトオフセット, トークンの文字列）の列（書いた順）。
///
/// # 例
///
/// ```text
/// tokens("part a;") → [(KEYWORD, 0, "part"), (WHITESPACE, 4, " "), (IDENT, 5, "a"), (SEMI, 6, ";")]
/// tokens("")        → []
/// ```
pub(super) fn tokens(text: &str) -> Vec<(SyntaxKind, usize, &str)> {
    let mut at = 0;
    tokenize(text)
        .0
        .into_iter()
        .map(|t| {
            let r = (t.kind, at, &text[at..at + t.len]);
            at += t.len;
            r
        })
        .collect()
}

/// 名前を変え、参照もまとめて書き換える。定義なら見える範囲の名前すべて、使用なら持ち主の中の宣言と参照
/// （`then a`・`first a`・`= a * 2`・`:> a`・`a.b` の `a` など。#221）。同じ名前の別の宣言に隠されたところ（`def_reach`）は変えない。
/// コメントの中・長い名前の一部・使用の `x.e` の `.` の後ろの名前・短い名前（`<'R1'>`）は変えない。引用名（`'名前'`）で書いた参照も変える。
/// 基本名（英字か `_` で始まり、英数字と `_` だけ）でない名前（日本語・空白を含む名前など）は、引用名で書く（8.2.2.3）。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `f`：名前を変える宣言
/// - `nn`：新しい名前（前後の空白は除く）
///
/// # 戻り値
///
/// 書き換えた後のテキストと、選ぶ名前・光らせる範囲（名前を変えた宣言の頭）。同じ名前なら、テキストを変えずに返す。
/// 名前が空・使えない文字（`'`・`\`・改行などの制御文字）を含む・既に使われているときは理由の文（`Err`）。
///
/// # 例
///
/// ```text
/// rename(Doc("package P { part def E { port e; } part def C { part e : E; part f : E; flow from e.e to f.e; } }"), C の中の e, "g")
///   → Ok(text = "package P { part def E { port e; } part def C { part g : E; part f : E; flow from g.e to f.e; } }")
/// rename(Doc("package P { part def Kettle; part def C { part k : Kettle; } }"), Kettle, "電気 ケトル")
///   → Ok(text = "package P { part def '電気 ケトル'; part def C { part k : '電気 ケトル'; } }")
/// rename(Doc("package P { part def A; part def B; }"), A, "B")  → Err(edit.name-taken{name=B})
/// rename(Doc("package P { part def A; }"), A, "it's")           → Err(edit.name-bad-character{})
/// ```
fn rename(d: &Doc<'_>, f: &Found, nn: &str) -> Result<Change, Refusal> {
    let nn = nn.trim();
    if nn.is_empty() {
        return Err(Message::new("edit.name-empty"));
    }
    if let Some(why) = bad_name_reason(nn) {
        return Err(why);
    }
    let e = d.e(f.entry);
    let old = e.name.as_str();
    if nn == old {
        return Ok(Change {
            text: d.text.to_owned(),
            select: Some(nn.to_owned()),
            flash: None,
        });
    }
    // 同じ名前空間（同じ持ち主の直下）に同じ名前があるときだけ断る。別の定義の中の同じ名前は重ならない（#244）
    let pe = d.e(f.entry).pe;
    let taken =
        d.p.entries
            .iter()
            .enumerate()
            .any(|(i, x)| i != f.entry && x.pe == pe && x.name == nn);
    if taken {
        return Err(Message::new("edit.name-taken").arg("name", nn));
    }
    Ok(rename_refs(d, f, nn))
}

/// 名前を変え、参照もまとめて書き換える（`rename` の、名前を確かめた後の部分）。名前が使えるかは呼ぶ側が確かめる。
/// インスペクタでの属性の名前の変更（持ち主の中で重ならないかだけを確かめる）でも使う（#231）。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `f`：名前を変える宣言
/// - `nn`：新しい名前（前後の空白は除いたもの。今の名前と違う）
///
/// # 戻り値
///
/// 書き換えた後のテキストと、選ぶ名前・光らせる範囲（名前を変えた宣言の頭）。
///
/// # 例
///
/// ```text
/// rename_refs(Doc("package P { part def D { attribute a; attribute u = a * 2; } }"), a, "z")
///   → text = "package P { part def D { attribute z; attribute u = z * 2; } }"
/// ```
pub(super) fn rename_refs(d: &Doc<'_>, f: &Found, nn: &str) -> Change {
    let e = d.e(f.entry);
    let old = e.name.as_str();
    let ts = tokens(d.text);
    let is_name = |i: usize| is_name_token(&ts, i, old);
    // 使用の名前は、持ち主（部品定義など）の中でだけ参照される。`a.e` の `.` の後ろは、別の要素の特性なので変えない
    let owner =
        e.pe.map_or(0..d.text.len(), |p| d.b(d.e(p).start)..d.b(d.e(p).end));
    // 見える範囲の中で、同じ名前の別の宣言に隠されていないところだけを変える（#220）
    let seen = def_reach(d, f.entry, old);
    let refers = |i: usize, at: usize| {
        let after_dot = i > 0 && ts[i - 1].0 == SyntaxKind::DOT;
        if e.is_def && !after_dot {
            // 定義は、名前を書いた場所から解決して、その定義を指すものだけを変える（ほかの package の同じ名前を変えない。#266）
            return names_entry(d, &ts, i) == Some(f.entry);
        }
        seen(&ts, i) && (e.is_def || (owner.contains(&at) && !after_dot))
    };
    let mut hits: Vec<usize> = Vec::new(); // 字句の番号
    for (i, &(_, at, _)) in ts.iter().enumerate() {
        if !is_name(i) {
            continue;
        }
        let hit = refers(i, at);
        if hit {
            hits.push(i);
        }
    }
    if !e.is_def {
        // 特性は、持ち主の外からも `W::n`・`f.n`・引き継いだ先の `:>> n` で指される。書いた場所から解決して、この特性を指すものを足す（F-EDIT-3）
        let rest: Vec<usize> = (0..ts.len())
            .filter(|&i| is_name(i) && !hits.contains(&i))
            .collect();
        hits.extend(feature_refs(d, &ts, &rest, f.entry));
    }
    let (hs, he) = (d.b(e.start), d.b(e.head_end));
    let head = (0..ts.len()).find(|&i| is_name(i) && (hs..he).contains(&ts[i].1));
    if let Some(i) = head
        && !hits.contains(&i)
    {
        hits.push(i);
    }
    hits.sort_unstable();
    // 宣言も参照も、新しい名前を必要なときだけ引用名で書く（基本名に戻すときは引用符も外す。#244）
    let edits: Vec<(usize, usize, String)> = hits
        .iter()
        .map(|&i| {
            let (_, at, s) = ts[i];
            (at, s.len(), sysml_name(nn))
        })
        .collect();
    let mut out = d.text.to_owned();
    for (at, len, by) in edits.iter().rev() {
        out.replace_range(*at..*at + *len, by);
    }
    let shift = |p: usize| {
        let grow: isize = edits
            .iter()
            .filter(|x| x.0 < p)
            .map(|x| x.2.len() as isize - x.1 as isize)
            .sum();
        (p as isize + grow) as usize
    };
    let flash = (shift(d.b(e.start)), shift(d.b(e.head_end)));
    Change {
        text: out,
        select: Some(nn.to_owned()),
        flash: Some(flash),
    }
}

/// トークンが、名前 `old` を書いたものか。基本名の IDENT か、短い名前（`<'…'>`）でない引用名。
///
/// # 引数
///
/// - `ts`：テキストのトークンの列（`tokens`）
/// - `i`：調べるトークンの番号
/// - `old`：名前（引用符を外したもの）
///
/// # 戻り値
///
/// その名前を書いたトークンなら true。
///
/// # 例
///
/// ```text
/// // "part def A; part x : 'A'; part def <'A'> B;" のとき
/// is_name_token(ts, 「A」の番号, "A")        → true
/// is_name_token(ts, 「'A'」の番号, "A")      → true
/// is_name_token(ts, 「<'A'>」の 'A' の番号, "A") → false   // 短い名前
/// ```
fn is_name_token(ts: &[(SyntaxKind, usize, &str)], i: usize, old: &str) -> bool {
    let (kind, _, s) = ts[i];
    match kind {
        SyntaxKind::IDENT => s == old,
        SyntaxKind::QUOTED_NAME => {
            let before = ts[..i]
                .iter()
                .rev()
                .find(|t| !t.0.is_trivia() && t.0 != SyntaxKind::REGULAR_COMMENT);
            s.len() >= 2 && &s[1..s.len() - 1] == old && !before.is_some_and(|t| t.2 == "<")
        }
        _ => false,
    }
}

/// ほかのファイルの要素の名前を変えたときに、このファイルに書いた、その要素を指す名前を新しい名前に書き換える（ADR-0021）。
/// 名前を書いた場所から解決して、その要素を指すものだけを変える（同じ名前の別の要素は変えない）。
///
/// # 引数
///
/// - `d`：参照を直すファイルのテキスト（名前を変える要素のあるファイルを、ほかのファイルとしてつないだもの）
/// - `target`：名前を変える要素の宣言の番号（ほかのファイルの宣言）
/// - `nn`：新しい名前
///
/// # 戻り値
///
/// 書き換えた後のテキスト。その要素を指す名前が無ければ None。
///
/// # 例
///
/// ```text
/// // d.text = "package Q { import P::*; part x : A; part def A2; }"、ほかのファイルに "package P { part def A; }"
/// rename_elsewhere(d, P の A, "B") → Some("package Q { import P::*; part x : B; part def A2; }")
/// // d.text = "package Q { part def A; part x : A; }"（この A は Q の A を指す）
/// rename_elsewhere(d, P の A, "B") → None
/// ```
pub(super) fn rename_elsewhere(d: &Doc<'_>, target: usize, nn: &str) -> Option<String> {
    let e = d.e(target);
    let old = e.name.as_str();
    let ts = tokens(d.text);
    let cands: Vec<usize> = (0..ts.len())
        .filter(|&i| is_name_token(&ts, i, old))
        .collect();
    let mut hits = if e.is_def || e.kind == "package" {
        cands
            .into_iter()
            .filter(|&i| !(i > 0 && ts[i - 1].0 == SyntaxKind::DOT))
            .filter(|&i| names_entry(d, &ts, i) == Some(target))
            .collect()
    } else {
        feature_refs(d, &ts, &cands, target)
    };
    if hits.is_empty() {
        return None;
    }
    hits.sort_unstable();
    let mut out = d.text.to_owned();
    for &i in hits.iter().rev() {
        let (_, at, s) = ts[i];
        out.replace_range(at..at + s.len(), &sysml_name(nn));
    }
    Some(out)
}

/// 名前のトークンが指す宣言を、書いた場所から解決する（SysML 8.2.2.5 の名前の解決。`model::resolve_refs`）。
/// 前に `X::` が続けば修飾名として解決する。探し始める場所は、トークンを囲む一番内側の宣言。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `ts`：テキストのトークンの列（`tokens`）
/// - `k`：名前のトークンの番号
///
/// # 戻り値
///
/// 指す宣言の番号。見つからなければ None。
///
/// # 例
///
/// ```text
/// // "package P { part def S; package Q { part def S; part x : S; } part y : S; part z : Q::S; }" のとき
/// names_entry(d, ts, x の型の S)    → Some(Q の中の S)
/// names_entry(d, ts, y の型の S)    → Some(P の中の S)
/// names_entry(d, ts, "Q::S" の S)   → Some(Q の中の S)
/// ```
fn names_entry(d: &Doc<'_>, ts: &[(SyntaxKind, usize, &str)], k: usize) -> Option<usize> {
    let significant = |j: usize| !ts[j].0.is_trivia() && ts[j].0 != SyntaxKind::REGULAR_COMMENT;
    let mut segs = vec![ts[k].2];
    let mut j = k;
    while let Some(c) = (0..j).rev().find(|&x| significant(x)) {
        if ts[c].0 != SyntaxKind::COLON2 {
            break;
        }
        let Some(q) = (0..c).rev().find(|&x| significant(x)) else {
            break;
        };
        if !matches!(ts[q].0, SyntaxKind::IDENT | SyntaxKind::QUOTED_NAME) {
            break;
        }
        segs.push(ts[q].2);
        j = q;
    }
    segs.reverse();
    let at = ts[k].1;
    // ほかのファイルの宣言は、表示中のファイルのトークンを囲まない（位置に触れると操作を断る印が付く）
    let ctx = (0..d.p.entries.len())
        .filter(|&x| d.in_open_file(x))
        .filter(|&x| (d.b(d.e(x).start)..d.b(d.e(x).end)).contains(&at))
        .max_by_key(|&x| d.b(d.e(x).start));
    crate::model::resolve_refs(&d.p, &[(segs.join("::"), ctx)])
        .into_iter()
        .next()
        .flatten()
}

/// 名前のトークンのうち、特性 `target` を指すもの（再定義をたどって行き着くものも含む）を選ぶ（F-EDIT-3）。
/// 前に `f.`・`W::` が続くトークンは、その連鎖・修飾名ごと、トークンを囲む一番内側の宣言から解決する。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `ts`：テキストのトークンの列（`tokens`）
/// - `cands`：調べる名前のトークンの番号
/// - `target`：名前を変える特性の宣言の番号
///
/// # 戻り値
///
/// `target` を指すトークンの番号。
///
/// # 例
///
/// ```text
/// // "part def W { attribute n; } part def B { part f : W { attribute :>> n; } attribute t = f.n; attribute s = W::n; }" のとき
/// feature_refs(d, ts, [":>> n" の n, "f.n" の n, "W::n" の n], W の n) → 3 つとも
/// // "part def Z { attribute n; attribute q = n; }" の q の値の n は、Z の n を指すので選ばない
/// ```
fn feature_refs(
    d: &Doc<'_>,
    ts: &[(SyntaxKind, usize, &str)],
    cands: &[usize],
    target: usize,
) -> Vec<usize> {
    let significant = |j: usize| !ts[j].0.is_trivia() && ts[j].0 != SyntaxKind::REGULAR_COMMENT;
    let reference = |k: usize| -> Option<String> {
        let mut parts = vec![ts[k].2];
        let mut j = k;
        while let Some(sep) = (0..j).rev().find(|&x| significant(x)) {
            if !matches!(ts[sep].0, SyntaxKind::DOT | SyntaxKind::COLON2) {
                break;
            }
            let q = (0..sep).rev().find(|&x| significant(x))?;
            // `(a).n` のように、名前でないものの特性は解決しない
            if !matches!(ts[q].0, SyntaxKind::IDENT | SyntaxKind::QUOTED_NAME) {
                return None;
            }
            parts.push(ts[sep].2);
            parts.push(ts[q].2);
            j = q;
        }
        parts.reverse();
        Some(parts.concat())
    };
    // ほかのファイルの宣言は、表示中のファイルのトークンを囲まない（位置に触れると操作を断る印が付く）
    let innermost = |at: usize| {
        (0..d.p.entries.len())
            .filter(|&x| crate::project::merge::file_of(d.e(x).start) == 0)
            .filter(|&x| (d.b(d.e(x).start)..d.b(d.e(x).end)).contains(&at))
            .max_by_key(|&x| d.b(d.e(x).start))
    };
    let picked: Vec<(usize, (String, Option<usize>))> = cands
        .iter()
        .filter_map(|&k| Some((k, (reference(k)?, innermost(ts[k].1)))))
        .collect();
    let refs: Vec<(String, Option<usize>)> = picked.iter().map(|(_, r)| r.clone()).collect();
    crate::model::refers_to_feature(&d.p, &refs, target)
        .into_iter()
        .zip(&picked)
        .filter_map(|(yes, (k, _))| yes.then_some(*k))
        .collect()
}

/// 名前の変更で、名前のトークンがその宣言を指すかを確かめる関数を作る（#220）。
/// 宣言が見える範囲は、package（か一番上）に置いた宣言ならテキスト全体、定義の中に置いた宣言ならその持ち主の中。
/// その中でも、同じ名前を宣言する別の要素が、もっと内側に見える範囲を持つなら、そこはその要素を指す（隠される）。
/// `X::名前` の形は、修飾 `X` が定義の持ち主の名前のときだけ指す。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `i`：名前を変える宣言の番号
/// - `old`：今の名前
///
/// # 戻り値
///
/// （トークンの列, 名前のトークンの番号）を受け取り、その宣言を指すなら true を返す関数。
///
/// # 例
///
/// ```text
/// // "package P { part def B; part def K { part def B; part b : B; } part z : B; }" の外側の B のとき
/// def_reach(d, 外側の B, "B")(ts, z の型の B)   → true
/// def_reach(d, 外側の B, "B")(ts, K の中の B)   → false（K の中の B に隠される）
/// def_reach(d, 外側の B, "B")(ts, "K::B" の B)  → false（修飾が持ち主の名前でない）
/// ```
fn def_reach<'a>(
    d: &'a Doc<'_>,
    i: usize,
    old: &'a str,
) -> impl Fn(&[(SyntaxKind, usize, &str)], usize) -> bool + 'a {
    let reach = |j: usize| match d.e(j).pe {
        Some(p) if d.e(p).kind != "package" => d.b(d.e(p).start)..d.b(d.e(p).end),
        _ => 0..d.text.len(),
    };
    let mine = reach(i);
    let hidden: Vec<std::ops::Range<usize>> = (0..d.p.entries.len())
        // ほかのファイルの同じ名前の宣言は、表示中のファイルの名前を隠さない
        .filter(|&j| j != i && d.in_open_file(j) && d.e(j).name == old)
        .map(reach)
        .filter(|r| r != &mine && mine.start <= r.start && r.end <= mine.end)
        .collect();
    let owner = d.e(i).pe.map(|p| d.e(p).name.as_str());
    move |ts, k| {
        let prev = (0..k)
            .rev()
            .map(|j| &ts[j])
            .find(|t| !t.0.is_trivia() && t.0 != SyntaxKind::REGULAR_COMMENT);
        if prev.is_some_and(|t| t.0 == SyntaxKind::COLON2) {
            let qual = (0..k)
                .rev()
                .map(|j| &ts[j])
                .filter(|t| !t.0.is_trivia() && t.0 != SyntaxKind::REGULAR_COMMENT)
                .nth(1);
            let name = qual.map(|t| t.2.trim_matches('\''));
            return owner.is_none_or(|o| name == Some(o));
        }
        let at = ts[k].1;
        mine.contains(&at) && !hidden.iter().any(|r| r.contains(&at))
    }
}

/// テキストの範囲（バイトの始まりと終わり）。
type Range = (usize, usize);

/// 要素を削除する。行全体を占めるなら行ごと消す。選んだ要素の中に選んだ要素があれば、外側だけを消す。
/// 消す要素を指す関係の文と、作成した図の `expose` も一緒に消す（`dangling_spans`。#239）。
/// 光らせる範囲は、最後に消した位置（テキストの前のほう）の 1 バイト。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `keys`：消す要素のキー（1 つ以上。同じものが重なってもよい）
/// - `ctx`：`u:`・`l:` のキーのときの図の対象のキー
///
/// # 戻り値
///
/// 消した後のテキスト。キーの要素が 1 つでも見つからなければ理由の文（`Err`）。
///
/// # 例
///
/// ```text
/// delete(Doc("package P {\n    part def A;\n    part def C {\n        part def D;\n    }\n    part def B;\n}\n"), ["D", "C", "A"], None)
///   → Ok(text = "package P {\n    part def B;\n}\n")   // D は C と一緒に消える
/// delete(Doc("package P { part def A; }"), ["u:x"], Some("Gone"))
///   → Err(edit.element-missing{key=Gone})
/// ```
fn delete(d: &Doc<'_>, keys: &[String], ctx: Option<&str>) -> Result<Change, Refusal> {
    let mut spans: Vec<(usize, usize)> = Vec::new();
    let mut gone: Vec<usize> = Vec::new();
    for k in keys {
        let i = d.find(k, ctx)?.entry;
        let e = d.e(i);
        spans.push((d.b(e.start), d.b(e.end)));
        gone.push(i);
    }
    let (dangling, exact) = dangling_spans(d, &gone);
    spans.extend(dangling);
    spans.sort_unstable();
    spans.dedup();
    let outer: Vec<(usize, usize)> = spans
        .iter()
        .copied()
        .filter(|&(a, b)| {
            !spans
                .iter()
                .any(|&(x, y)| (x, y) != (a, b) && x <= a && b <= y)
        })
        .collect();
    let mut text = d.text.to_owned();
    let mut at = 0;
    for &(a, b) in outer.iter().rev() {
        if exact.contains(&(a, b)) {
            // 文の途中の相手だけを外す範囲は、前後の空白を詰めずにそのまま外す
            text.replace_range(a..b, "");
            at = a;
        } else {
            (text, at) = remove_range(&text, a, b);
        }
    }
    Ok(Change {
        text,
        select: None,
        flash: Some((at, at + 1)),
    })
}

/// 消す要素を指して残ってしまう文の範囲（バイト）。図の線になる関係の文（`satisfy`・`connect` など、
/// `ParseResult.rels` の文そのもの）と、作成した図がその要素だけを出している `expose`（#239）、
/// 状態遷移図・アクティビティ図の要素を端にする遷移・順序・流れの文（`behavior_spans`。#297）。
/// 宣言の中に書いた関係（`part def Car :> Vehicle` の `:>` など）は、宣言ごと消してしまうので含めない。
/// ほかのファイルの作成した図がその要素だけを出しているときは、範囲に含めず、削除を断る印を付ける（`Doc::mark_shown_in`）。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `gone`：消す宣言の番号
///
/// # 戻り値
///
/// `(一緒に消す範囲（バイト。重なってよい）, そのうち前後の空白を詰めずにそのまま外す範囲)`。
/// 相手が複数ある依存の文から、消す要素の相手だけを外す範囲は、後ろにも入れる（#266）。
///
/// # 例
///
/// ```text
/// // "package P { part def K; requirement def R; satisfy R by K; view v { expose P::K; } }" で K を消すとき
/// dangling_spans(d, [K]) → (["satisfy R by K;" の範囲, "expose P::K;" の範囲], {})
/// // "dependency from A to B, K;" で K を消すとき
/// dangling_spans(d, [K]) → ([", K" の範囲], {", K" の範囲})
/// ```
fn dangling_spans(d: &Doc<'_>, gone: &[usize]) -> (Vec<Range>, HashSet<Range>) {
    let keys: HashSet<&str> =
        d.m.nodes
            .iter()
            .filter(|n| gone.contains(&n.entry))
            .map(|n| n.key.as_str())
            .collect();
    // 線の範囲は文の `;` までを含み、関係の文は含まないので、始まりで突き合わせる
    let rel_starts: HashSet<usize> = d.p.rels.iter().map(|r| r.start).collect();
    // 相手が複数ある依存の文で、残る相手があるものは、消す相手だけを文から外す
    let (partial, kept) = dependency_parts(d, gone);
    let mut out: Vec<(usize, usize)> =
        d.m.edges
            .iter()
            .filter(|e| keys.contains(e.from.as_str()) || keys.contains(e.to.as_str()))
            .filter(|e| rel_starts.contains(&e.src.start) && !kept.contains(&e.src.start))
            .map(|e| (d.b(e.src.start), d.b(e.src.end)))
            .collect();
    let exact: HashSet<Range> = partial.iter().copied().collect();
    out.extend(partial);
    out.extend(behavior_spans(d, gone));
    for (v, _) in
        d.p.entries
            .iter()
            .enumerate()
            .filter(|(_, e)| e.exposes.is_some())
    {
        for &i in gone {
            let exposes = d.exposes_only_for(v, i);
            if !d.in_open_file(v) {
                // ほかのファイルの図の expose は書き換えられない。残すと図が壊れるので、理由を示して削除を断る（#297）
                if !exposes.is_empty() {
                    d.mark_shown_in(v);
                }
                continue;
            }
            out.extend(
                exposes
                    .iter()
                    .map(|x| (d.b(x.start), with_semicolon(d.text, d.b(x.end)))),
            );
        }
    }
    (out, exact)
}

/// 状態遷移図・アクティビティ図で、消す要素（とその中の要素）を端にする遷移・順序・流れの文の範囲（バイト。#297）。
/// 図の線（端が見つかった文）に加えて、消す要素の直後に書いた短い書き方の文（`then b;`・`accept E then b;`）も、
/// 相手が見つからなくても含める。残すと、その前の要素から引いた文に変わってしまうため。
/// `then action b;` のように順序と宣言を 1 つの文に書いたものは、順序（`then`）だけの範囲にする（宣言は残す）。
/// 消す要素の中に書いた文は、宣言ごと消えるので、呼び出し側が外側の範囲だけを使う。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `gone`：消す宣言の番号
///
/// # 戻り値
///
/// 一緒に消す範囲（重なってよい）。消す要素が状態遷移図・アクティビティ図の要素でなければ空。
///
/// # 例
///
/// ```text
/// // "state def S { entry; then a; state a; state b; then a; transition first a then b; }" で b を消すとき
/// behavior_spans(d, [b]) → ["then a;"（b の後ろ）の範囲, "transition first a then b;" の範囲]   // "entry; then a;" は含めない
/// // "action def A { action a; then action b; then action c; }" で b を消すとき
/// behavior_spans(d, [b]) → ["then "（b の前）の範囲, "then "（c の前）の範囲]
/// // "part def K;" の K を消すとき
/// behavior_spans(d, [K]) → []
/// ```
fn behavior_spans(d: &Doc<'_>, gone: &[usize]) -> Vec<Range> {
    let is_gone = |entry: usize| {
        std::iter::successors(Some(entry), |&i| d.e(i).pe).any(|i| gone.contains(&i))
    };
    // 図の要素のキー（状態定義・アクション定義ごとに別）のうち、消すものと、その宣言
    let mut keys: Vec<HashSet<&str>> = Vec::new();
    let mut entries: HashSet<usize> = HashSet::new();
    let mut edges: Vec<&[crate::model::Edge]> = Vec::new();
    let states = d.m.state_machines.iter().map(|s| {
        let nodes = s.nodes.iter().map(|n| (n.key.as_str(), n.entry));
        (nodes.collect::<Vec<_>>(), s.edges.as_slice())
    });
    let flows = d.m.action_flows.iter().map(|f| {
        let nodes = f.nodes.iter().map(|n| (n.key.as_str(), n.entry));
        (nodes.collect::<Vec<_>>(), f.edges.as_slice())
    });
    for (nodes, diagram_edges) in states.chain(flows) {
        let mine = nodes.iter().filter_map(|&(key, entry)| {
            let entry = entry.filter(|&i| is_gone(i))?;
            entries.insert(entry);
            Some(key)
        });
        keys.push(mine.collect());
        edges.push(diagram_edges);
    }
    let in_open_file = |start: usize| crate::project::merge::file_of(start) == 0;
    let mut out: Vec<Range> = keys
        .iter()
        .zip(&edges)
        .flat_map(|(keys, edges)| {
            edges
                .iter()
                .filter(move |e| keys.contains(e.from.as_str()) || keys.contains(e.to.as_str()))
        })
        .filter(|e| in_open_file(e.src.start))
        .map(|e| (d.b(e.src.start), d.b(e.src.end)))
        .collect();
    // 直前の要素から引く短い書き方の文は、線になっていなくても（相手が見つからなくても）消す
    out.extend(
        d.p.rels
            .iter()
            .filter(|r| in_open_file(r.start))
            .filter(|r| {
                let source = match &r.kind {
                    RelKind::Transition { from_entry, .. } => *from_entry,
                    RelKind::Succession { a_entry, .. } => *a_entry,
                    _ => None,
                };
                source.is_some_and(|i| entries.contains(&i))
            })
            .map(|r| (d.b(r.start), d.b(r.end + 1))),
    );
    out
}

/// 相手が複数ある依存の文（`dependency from A to B, C;`・`#derivation dependency …`）のうち、
/// 消す要素を指す相手を外しても関係が残る文について、外す相手の範囲（並びの「,」を含む）を返す（#266）。
/// どちらかの側の相手がすべて消えるなら、文ごと消すので、ここでは扱わない。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `gone`：消す宣言の番号
///
/// # 戻り値
///
/// `(外す範囲（バイト）, 残す文の始まり（関係の位置）)`。
///
/// # 例
///
/// ```text
/// // "dependency from A to B, C;" で C を消すとき
/// dependency_parts(d, [C]) → ([", C" の範囲], {文の始まり})
/// // "dependency from A to C;" で C を消すとき
/// dependency_parts(d, [C]) → ([], {})   // 文ごと消す
/// ```
fn dependency_parts(d: &Doc<'_>, gone: &[usize]) -> (Vec<Range>, HashSet<usize>) {
    let mut starts: Vec<usize> =
        d.p.rels
            .iter()
            .filter(|r| matches!(r.kind, RelKind::Dependency { .. } | RelKind::Derive { .. }))
            .map(|r| r.start)
            // ほかのファイルの依存の文は書き換えないので、調べない（ADR-0021 §5）
            .filter(|&start| crate::project::merge::file_of(start) == 0)
            .collect();
    starts.sort_unstable();
    starts.dedup();
    let (mut out, mut kept) = (Vec::new(), HashSet::new());
    for start in starts {
        let Some(r) = d.p.rels.iter().find(|r| r.start == start) else {
            continue;
        };
        let (a, b) = (d.b(r.start), with_semicolon(d.text, d.b(r.end)));
        let Some(sides) = crate::project::dependency_ends(&d.text[a..b]) else {
            continue;
        };
        let refs: Vec<(String, Option<usize>)> = sides
            .iter()
            .flatten()
            .map(|(_, _, name)| (name.clone(), r.pe))
            .collect();
        let found = crate::model::resolve_refs(&d.p, &refs);
        let mut found = found.into_iter();
        let drops: Vec<Vec<bool>> = sides
            .iter()
            .map(|side| {
                side.iter()
                    .map(|_| found.next().flatten().is_some_and(|i| gone.contains(&i)))
                    .collect()
            })
            .collect();
        let any = drops.iter().flatten().any(|&x| x);
        let side_emptied = drops.iter().any(|v| !v.is_empty() && v.iter().all(|&x| x));
        if !any || side_emptied {
            continue;
        }
        kept.insert(start);
        for (side, drop) in sides.iter().zip(&drops) {
            out.extend(
                list_item_spans(side, drop)
                    .into_iter()
                    .map(|(x, y)| (a + x, a + y)),
            );
        }
    }
    (out, kept)
}

/// 「,」で区切った並びから、外す項目の範囲を、区切りの「,」と空白を含めて返す。
/// 後ろに残す項目があれば次の項目の始まりまで、無ければ前の残す項目の終わりから外す（範囲は重なることがあり、呼び出し側が外側だけを使う）。
///
/// # 引数
///
/// - `items`：並びの項目の `(始まり, 終わり, 名前)`（書いた順）
/// - `drop`：項目ごとに外すか
///
/// # 戻り値
///
/// 外す範囲（`items` と同じ位置の基準）。全部を外すときは使わない（呼び出し側が文ごと消す）。
///
/// # 例
///
/// ```text
/// // "B, C" の B（0..1）と C（3..4）
/// list_item_spans([B, C], [false, true]) → [(1, 4)]   // ", C"
/// list_item_spans([B, C], [true, false]) → [(0, 3)]   // "B, "
/// // "B, C, D"（0..1・3..4・6..7）で C と D を外す
/// list_item_spans([B, C, D], [false, true, true]) → [(1, 4), (1, 7)]   // 外側の ", C, D" を使う
/// ```
fn list_item_spans(items: &[(usize, usize, String)], drop: &[bool]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    for (i, it) in items.iter().enumerate() {
        if !drop.get(i).copied().unwrap_or(false) {
            continue;
        }
        let kept_after = (i + 1..items.len()).any(|j| !drop.get(j).copied().unwrap_or(false));
        let kept_before = (0..i)
            .rev()
            .find(|&j| !drop.get(j).copied().unwrap_or(false));
        match (items.get(i + 1), kept_before) {
            (Some(next), _) if kept_after => out.push((it.0, next.0)),
            (_, Some(j)) => out.push((items[j].1, it.1)),
            _ => {}
        }
    }
    out
}

/// 文の終わりの位置を、すぐ後ろ（空白を挟んでよい）の `;` の後ろまで延ばす。
///
/// # 引数
///
/// - `text`：テキスト
/// - `end`：文の終わり（バイト）
///
/// # 戻り値
///
/// `;` が続けばその後ろ、続かなければ `end` のまま。
///
/// # 例
///
/// ```text
/// with_semicolon("expose P::K; x", 11) → 12
/// with_semicolon("expose P::K x", 11)  → 11
/// ```
fn with_semicolon(text: &str, end: usize) -> usize {
    let rest = &text[end..];
    let ws = rest.len() - rest.trim_start().len();
    if rest[ws..].starts_with(';') {
        end + ws + 1
    } else {
        end
    }
}

/// 図の関係の範囲と、関係を書いた文（`ParseResult.rels` の番号）。
#[derive(Debug, Clone, Copy)]
pub(super) struct EdgeAt {
    pub src: Span,
    pub rel: Option<usize>,
}

/// 内部ブロック図・シーケンス図・アクションの流れの図の関係の ID（UI の `web/src/render/view-content.ts` と同じ ID）。
/// アクション定義（`action def`）なら、アクションの流れの線（`flow::edges`。`succession|a:a|a:b|#1` など）。
/// 状態定義（`state def`）なら、遷移の線（`states::edges`。`transition|s:a|s:b|Go#1` など）。
/// シナリオ（`occurrence def`）なら、メッセージを書いた順に `msg|順番|名前`。
/// それ以外なら、内部ブロック図の線（`ibd::edges`。`flow|u:部品|u:部品|ラベル#番号`・`bind|…`・`connect|j:…|…`）。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `c`：図の対象（部品定義・シナリオ）の宣言の番号
///
/// # 戻り値
///
/// （ID, 関係の範囲と関係の番号）の列。関係が無ければ空。
///
/// # 例
///
/// ```text
/// // d.text = "package P { part def E; part def C { part a : E; part b : E; flow from a to b; } occurrence def S { part x : E; message m1 from x to x; } }" のとき
/// context_edges(d, C の番号) → [("flow|u:a|u:b|#1", …)]
/// context_edges(d, S の番号) → [("msg|0|m1", …)]（イベントの間の順序があれば、続けて "succession|e:a.e|e:b.r|#1" など）
/// context_edges(d, E の番号) → []
/// ```
pub(super) fn context_edges(d: &Doc<'_>, c: usize) -> Vec<(String, EdgeAt)> {
    let ctx = d.e(c);
    let line = |r: &crate::project::Rel| Span {
        start: r.start,
        end: r.end + 1,
    };
    if ctx.kind == "action def" {
        return super::flow::edges(d, c);
    }
    if ctx.kind == "state def" {
        return super::states::edges(d, c);
    }
    if ctx.kind == "occurrence def" {
        let mut out: Vec<(String, EdgeAt)> = messages(d, c)
            .into_iter()
            .enumerate()
            .filter_map(|(i, ri)| match &d.p.rels[ri].kind {
                RelKind::Message { name, .. } => Some((
                    format!("msg|{i}|{name}"),
                    EdgeAt {
                        src: line(&d.p.rels[ri]),
                        rel: Some(ri),
                    },
                )),
                _ => None,
            })
            .collect();
        // イベントの間の順序の線（ID はモデルのシーケンス図が決めたもの）
        let lines = d.m.sequences.iter().filter(|s| s.entry == c);
        out.extend(lines.flat_map(|s| &s.successions).map(|e| {
            let at = EdgeAt {
                src: e.src,
                rel: None,
            };
            (e.id.clone(), at)
        }));
        return out;
    }
    super::ibd::edges(d, c)
}

/// シナリオのメッセージ（書いた順。`ParseResult.rels` の番号）。対象の直下に書いたものだけを集める。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `c`：シナリオの宣言の番号
///
/// # 戻り値
///
/// メッセージの関係の番号（書いた位置の順）。無ければ空。
///
/// # 例
///
/// ```text
/// // d.text = "occurrence def S { part x : E; message m1 from x to x; message m2 from x to x; }" のとき
/// messages(d, S の番号) → [m1 の関係の番号, m2 の関係の番号]
/// // d.text = "part def C;" のとき
/// messages(d, C の番号) → []
/// ```
pub(super) fn messages(d: &Doc<'_>, c: usize) -> Vec<usize> {
    let mut ms: Vec<usize> = (0..d.p.rels.len())
        .filter(|&i| {
            d.p.rels[i].pe == Some(c) && matches!(d.p.rels[i].kind, RelKind::Message { .. })
        })
        .collect();
    ms.sort_by_key(|&i| d.p.rels[i].start);
    ms
}

impl Doc<'_> {
    /// ID の関係。ctx があれば、その図の関係から先に探し、無ければモデルの線から探す。
    ///
    /// # 引数
    ///
    /// - `id`：関係の ID（モデルの線の ID、または `context_edges` の ID）
    /// - `ctx`：内部ブロック図・シーケンス図の対象のキー。None ならモデルの線だけから探す
    ///
    /// # 戻り値
    ///
    /// 関係の範囲（UTF-16）と関係の番号。図の対象や関係が見つからなければ理由の文（`Err`）。
    ///
    /// # 例
    ///
    /// ```text
    /// // d.text = "package P { part def E; part def C { part a : E; part b : E; flow from a to b; } }" のとき
    /// edge("flow|u:a|u:b|#1", Some("C")) → Ok(EdgeAt { src: flow の文の範囲, rel: Some(…) })
    /// edge("x", None)                    → Err(edit.relation-missing{})
    /// ```
    pub(super) fn edge(&self, id: &str, ctx: Option<&str>) -> Result<EdgeAt, Refusal> {
        let in_ctx = match ctx {
            Some(c) => context_edges(self, self.context(c)?)
                .into_iter()
                .find(|(x, _)| x == id)
                .map(|(_, e)| e),
            None => None,
        };
        in_ctx
            .or_else(|| {
                self.m.edges.iter().find(|e| e.id == id).map(|e| EdgeAt {
                    src: e.src,
                    rel: e.rel,
                })
            })
            .ok_or_else(|| Message::new("edit.relation-missing"))
    }
}

/// 関係を削除する（関係を書いた文を消す。行全体を占めるなら行ごと消す）。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `id`：関係の ID
/// - `ctx`：内部ブロック図・シーケンス図の対象のキー
///
/// # 戻り値
///
/// 消した後のテキストと、光らせる範囲（消した位置の 1 バイト）。関係が見つからなければ理由の文（`Err`）。
///
/// # 例
///
/// ```text
/// delete_edge(Doc("package P {\n    part def A;\n    requirement def R;\n    satisfy R by A;\n}\n"), satisfy の線の ID, None)
///   → Ok(text = "package P {\n    part def A;\n    requirement def R;\n}\n")
/// delete_edge(Doc("package P { }"), "x", None) → Err(edit.relation-missing{})
/// ```
fn delete_edge(d: &Doc<'_>, id: &str, ctx: Option<&str>) -> Result<Change, Refusal> {
    let src = d.edge(id, ctx)?.src;
    // 持ち主から入れ子の要求への線は、要求の宣言そのものを指す。要素の削除と同じく、その要求を指す関係も一緒に消す（#463）
    let nested =
        d.m.edges
            .iter()
            .find(|e| e.id == id && e.kind == "comp")
            .and_then(|e| {
                d.m.nodes
                    .iter()
                    .find(|n| n.key == e.to && d.e(n.entry).start == src.start)
            });
    if let Some(n) = nested.filter(|_| ctx.is_none()) {
        return delete(d, std::slice::from_ref(&n.key), None);
    }
    let (text, at) = remove_range(d.text, d.b(src.start), d.b(src.end));
    Ok(Change {
        text,
        select: None,
        flash: Some((at, at + 1)),
    })
}

/// a から b への関係を書く。暫定コアの `OPS.connect` と同じ書き方。
/// `comp` は a の中に部品、`satisfy`・`derive` は同じ関係を最後に書いた場所（無ければ最初の package）に文、
/// `verify` は a の `objective` の中（無ければ `objective { … }` を作る）、`frame` は a の中に関心事、
/// `flow` は 2 つの部品を持つ定義（内部ブロック図なら対象）の中に流れを書く。
/// 名前は `sysml_name` で書き、空白や日本語を含む名前は引用名（`'R one'`）にする（8.2.2.3）。
/// 書く場所と別の package（ほかのファイルを含む）の要素は、修飾名（`Parts::Bus`）で書く（`ref_text`。#232）。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `rel`：関係の種類（`comp`・`satisfy`・`verify`・`frame`・`derive`・`flow`）
/// - `a`・`b`：関係の始まりと終わりの宣言
/// - `fp`・`tp`：流れの始まり・終わりのポートの名前（`flow` だけで使う。None ならポートを書かない）
/// - `ctx`：内部ブロック図の対象のキー。`flow` で a が使用のときに使う
///
/// # 戻り値
///
/// 書いた後のテキストと、光らせる範囲（足した文）。書く場所が無いとき・知らない種類のときは理由の文（`Err`）。
///
/// # 例
///
/// ```text
/// // d.text = "package P {\n    part def A;\n    part def B;\n    requirement def R;\n}\n" のとき
/// connect(d, "comp", A, B, None, None, None)     → Ok(text に "part def A {\n        part b : B;\n    }")
/// connect(d, "satisfy", A, R, None, None, None)  → Ok(text に "    satisfy R by A;\n}")
/// // R・A の名前が 'R one'・'A 1' のとき
/// connect(d, "satisfy", A, R, None, None, None)  → Ok(text に "    satisfy 'R one' by 'A 1';\n}")
/// // d.text = "package P { part def E; part def F; }" のとき
/// connect(d, "flow", E, F, None, None, None)     → Err(edit.flow-no-common-owner{})
/// connect(d, "bogus", E, F, None, None, None)    → Err(edit.relation-kind-unknown{kind=bogus})
/// ```
fn connect(
    d: &Doc<'_>,
    rel: &str,
    a: &Found,
    b: &Found,
    fp: Option<&str>,
    tp: Option<&str>,
    ctx: Option<&str>,
) -> Result<Change, Refusal> {
    let (ea, eb) = (d.e(a.entry), d.e(b.entry));
    // 関係は表示中のファイルに書くので、ほかのファイルの関係の隣には置かない（ADR-0021 §5）
    let last_rel = |want: fn(&RelKind) -> bool| {
        d.p.rels
            .iter()
            .rev()
            .filter(|r| crate::project::merge::file_of(r.start) == 0)
            .find(|r| want(&r.kind))
    };
    let (host, snippet): (Target, String) = match rel {
        "comp" => {
            let kw = lookup(KW_FOR, &eb.kind).unwrap_or("part");
            let nm = d.unique_child(a.entry, &lower_first(&eb.name));
            (
                d.target(a.entry),
                format!(
                    "{kw} {} : {};",
                    sysml_name(&nm),
                    d.ref_text(b.entry, a.entry)
                ),
            )
        }
        "satisfy" => {
            let host = last_rel(|k| matches!(k, RelKind::Satisfy { .. }))
                .and_then(|r| r.pe)
                .or_else(|| d.first_package());
            let host = host.ok_or_else(no_package)?;
            (
                d.target(host),
                format!(
                    "satisfy {} by {};",
                    d.ref_text(b.entry, host),
                    d.ref_text(a.entry, host)
                ),
            )
        }
        "verify" => {
            if verifies(d, a.entry, b.entry) {
                return Err(Message::new("edit.relation-exists"));
            }
            let has_objective =
                d.p.rels
                    .iter()
                    .any(|r| r.pe == Some(a.entry) && matches!(r.kind, RelKind::Verify { .. }));
            let objective = ea
                .open
                .filter(|_| has_objective)
                .and_then(|o| objective_block(d.text, d.b(o)));
            match objective {
                Some(t) => (t, format!("verify {};", d.ref_text(b.entry, a.entry))),
                None => (
                    d.target(a.entry),
                    format!("objective {{ verify {}; }}", d.ref_text(b.entry, a.entry)),
                ),
            }
        }
        "frame" => {
            let nm = d.unique_child(a.entry, &lower_first(&eb.name));
            (
                d.target(a.entry),
                format!(
                    "frame concern {} : {};",
                    sysml_name(&nm),
                    d.ref_text(b.entry, a.entry)
                ),
            )
        }
        "derive" => {
            let host = last_rel(|k| matches!(k, RelKind::Derive { .. }))
                .and_then(|r| r.pe)
                .or(ea.pe)
                .or_else(|| d.first_package());
            let host = host.ok_or_else(no_package)?;
            (
                d.target(host),
                format!(
                    "#derivation dependency from {} to {};",
                    d.ref_text(a.entry, host),
                    d.ref_text(b.entry, host)
                ),
            )
        }
        "flow" => {
            let (parent, ua, ub) = match ctx {
                Some(c) if !ea.is_def => (d.context(c)?, a.entry, b.entry),
                _ => common_parent(d, &ea.name, &eb.name)
                    .ok_or_else(|| Message::new("edit.flow-no-common-owner"))?,
            };
            // 内部ブロック図の入れ子の部品は、対象の中から `a.b` で指す
            let end = |u: usize, p: Option<&str>| {
                let path = super::ibd::path_of(d, parent, u);
                p.map_or_else(|| path.clone(), |p| format!("{path}.{}", sysml_name(p)))
            };
            (
                d.target(parent),
                format!("flow from {} to {};", end(ua, fp), end(ub, tp)),
            )
        }
        _ => {
            return Err(Message::new("edit.relation-kind-unknown").arg("kind", rel));
        }
    };
    // package の直下に書く関係（満たす・導出）は、同じ文が既にあれば足さない（同じ関係が 2 行になるため。#244）
    if matches!(rel, "satisfy" | "derive") && has_statement(d.text, &snippet) {
        return Err(Message::new("edit.relation-exists"));
    }
    let (text, a, b) = insert_into(d.text, host, &snippet);
    Ok(Change {
        text,
        select: None,
        flash: Some((a, b)),
    })
}

/// 検証 `v` の中に、要求 `r` を検証する文（`verify R;`）が既にあるか。参照は書いた場所から解決して比べる（`verify P::R;` も同じ関係）。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `v`：検証（verification def など）の宣言の番号
/// - `r`：要求の宣言の番号
///
/// # 戻り値
///
/// 既にあれば true。
///
/// # 例
///
/// ```text
/// // "package P { requirement def R; requirement def S; verification def V { objective { verify R; } } }" のとき
/// verifies(d, V, R) → true
/// verifies(d, V, S) → false
/// ```
fn verifies(d: &Doc<'_>, v: usize, r: usize) -> bool {
    let refs: Vec<(String, Option<usize>)> =
        d.p.rels
            .iter()
            .filter(|x| x.pe == Some(v))
            .filter_map(|x| match &x.kind {
                RelKind::Verify { req } if !req.is_empty() => Some((req.clone(), x.pe)),
                _ => None,
            })
            .collect();
    crate::model::resolve_refs(&d.p, &refs)
        .into_iter()
        .any(|x| x == Some(r))
}

/// テキストに、空白の違いを除いて同じ文があるか。コメントの中も数えるが、関係の重複を断るのに使うだけなので問題にならない。
///
/// # 引数
///
/// - `text`：テキスト
/// - `stmt`：探す文（`satisfy R by A;` など）
///
/// # 戻り値
///
/// 空白をまとめた形で `stmt` が現れれば true。
///
/// # 例
///
/// ```text
/// has_statement("package P {\n    satisfy  R by A;\n}", "satisfy R by A;") → true
/// has_statement("package P { satisfy R by B; }", "satisfy R by A;")         → false
/// ```
fn has_statement(text: &str, stmt: &str) -> bool {
    let squash = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
    squash(text).contains(&squash(stmt))
}

/// 関係を書く package が無いときの理由の文を作る（画面にそのまま出す。ADR-0014）。
///
/// # 戻り値
///
/// 理由の文。
///
/// # 例
///
/// ```text
/// no_package() → edit.relation-no-package{}
/// ```
fn no_package() -> Refusal {
    Message::new("edit.relation-no-package")
}

/// a と b を部品として持つ最初の定義（flow を書く場所）と、その部品。部品は型の名前で探す（直下の `part` だけ）。
///
/// # 引数
///
/// - `d`：操作の対象のテキスト
/// - `a`・`b`：部品の型の名前（定義の名前）
///
/// # 戻り値
///
/// （定義の番号, a を型にした部品の番号, b を型にした部品の番号）。両方を持つ定義が無ければ None。
///
/// # 例
///
/// ```text
/// // d.text = "package P { part def E; part def F; part def C { part e : E; part f : F; } }" のとき
/// common_parent(d, "E", "F") → Some((C の番号, e の番号, f の番号))
/// common_parent(d, "E", "X") → None
/// ```
fn common_parent(d: &Doc<'_>, a: &str, b: &str) -> Option<(usize, usize, usize)> {
    d.p.entries
        .iter()
        .enumerate()
        .filter(|(_, e)| e.is_def)
        .find_map(|(i, e)| {
            let part = |t: &str| {
                e.children
                    .iter()
                    .copied()
                    .find(|&c| d.e(c).kind == "part" && d.e(c).ty == t)
            };
            Some((i, part(a)?, part(b)?))
        })
}

/// 宣言の本体（open の後ろ）にある `objective { … }` の位置（コメント・文字列の中は見ない）。
///
/// # 引数
///
/// - `text`：テキスト
/// - `open`：宣言の本体の開き括弧の位置（バイトオフセット）
///
/// # 戻り値
///
/// `objective` の始まりと、その閉じ括弧（`head_end`・`close` とも閉じ括弧のバイトオフセット）。`objective` が無いか、閉じていなければ None。
///
/// # 例
///
/// ```text
/// objective_block("verification def V { objective { verify R; } }", 19)
///   → Some(Target { start: 21, head_end: 43, close: Some(43) })
/// objective_block("verification def V { }", 19) → None
/// ```
fn objective_block(text: &str, open: usize) -> Option<Target> {
    let ts = tokens(text);
    let oi = ts
        .iter()
        .position(|t| t.1 >= open && t.0 == SyntaxKind::KEYWORD && t.2 == "objective")?;
    let ob = oi + ts[oi..].iter().position(|t| t.0 == SyntaxKind::L_BRACE)?;
    let mut depth = 0;
    for t in &ts[ob..] {
        match t.0 {
            SyntaxKind::L_BRACE => depth += 1,
            SyntaxKind::R_BRACE => {
                depth -= 1;
                if depth == 0 {
                    return Some(Target {
                        start: ts[oi].1,
                        head_end: t.1,
                        close: Some(t.1),
                    });
                }
            }
            _ => {}
        }
    }
    None
}
