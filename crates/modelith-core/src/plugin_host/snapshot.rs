//! プラグインに渡すモデル（`ModelSnapshot`、ADR-0018 §3 の `didChange`）を、解析結果とモデルから作る。

use modelith_plugin_protocol::{
    ModelAttribute, ModelElement, ModelPort, ModelRelation, ModelSnapshot, PortDirection, Range,
    RelationKind,
};

use super::position::Positions;
use crate::model::{Model, Node, Port};
use crate::project::{Entry, ParseResult};

/// 解析結果とモデルから、プラグインに渡すモデルを作る。要素は図に描く要素、関係は契約にある種類（満たす・検証する・扱う・導出・流れ・依存）だけを入れる。
///
/// # 引数
///
/// - `text`：解析したテキスト全体（位置を行・列にするのに使う）
/// - `parse`：`text` の解析結果
/// - `model`：`parse` から作ったモデル
///
/// # 戻り値
///
/// 要素（キー・名前・種類・工程・ポート・型と特殊化の相手・値を書いた属性・テキスト上の範囲）と関係（ID・種類・元と先のキー・依存の印）。要素が無ければどちらも空。
///
/// # 例
///
/// ```text
/// snapshot("package P {\n  requirement def R;\n  part def A;\n  satisfy R by A;\n}", …)
///   → elements: [R（requirement def、range 1:2–1:20）, A（part def）]、relations: [satisfy A → R]
/// snapshot("", …) → elements: []、relations: []
/// ```
pub fn snapshot(text: &str, parse: &ParseResult, model: &Model) -> ModelSnapshot {
    let positions = Positions::new(text);
    let elements = model
        .nodes
        .iter()
        .map(|n| element(n, parse, &positions))
        .collect();
    let relations = model
        .edges
        .iter()
        .filter_map(|e| {
            relation_kind(e.kind).map(|kind| ModelRelation {
                id: e.id.clone(),
                kind,
                from: e.from.clone(),
                to: e.to.clone(),
                metadata: e.meta.clone(),
            })
        })
        .collect();
    ModelSnapshot {
        elements,
        relations,
    }
}

/// 図に描く要素 1 つを、プラグインに渡す形にする。
///
/// # 引数
///
/// - `n`：モデルの要素
/// - `parse`：解析結果（宣言の範囲を引く）
/// - `positions`：テキストの位置の変換表
///
/// # 戻り値
///
/// 要素。宣言が見つからなければ、範囲はテキストの先頭（0:0–0:0）。
///
/// # 例
///
/// ```text
/// element(part def A（ポート p : Power、in）, …) → { key: "A", name: "A", kind: "part def", ports: [{ name: "p", type: "Power", direction: "in" }], range: … }
/// ```
fn element(n: &Node, parse: &ParseResult, positions: &Positions) -> ModelElement {
    let entry = parse.entries.get(n.entry);
    let (start, end) = entry.map_or((0, 0), |e| (e.start, e.end));
    ModelElement {
        key: n.key.clone(),
        name: n.name.clone(),
        kind: n.kind.clone(),
        phase: n.phase.clone(),
        ports: n.ports.iter().map(port).collect(),
        supertypes: entry.map(supertypes).unwrap_or_default(),
        attributes: entry
            .map(|e| attributes(e, &parse.entries))
            .unwrap_or_default(),
        range: Range {
            start: positions.position(start),
            end: positions.position(end),
        },
    }
}

/// 宣言の型と特殊化の相手の名前を、書いたとおり・書いた順に並べる（`:` の型、続けて `:>`・`specializes`・`subsets` の相手）。
///
/// # 引数
///
/// - `e`：要素の宣言
///
/// # 戻り値
///
/// 名前の並び（同じ名前は 1 回）。どちらも書いていなければ空。再定義（`:>>`）と参照（`::>`）は含めない。
///
/// # 例
///
/// ```text
/// supertypes(「occurrence def M :> FMEA::FailureMode;」) → ["FMEA::FailureMode"]
/// supertypes(「part p : Pump :> pumps;」)                → ["Pump", "pumps"]
/// supertypes(「part def A;」)                            → []
/// ```
fn supertypes(e: &Entry) -> Vec<String> {
    let written = (!e.ty.is_empty()).then_some(&e.ty).into_iter().chain(
        e.specs
            .iter()
            .filter(|s| matches!(s.op, "specializes" | "subsets"))
            .map(|s| &s.target),
    );
    let mut names: Vec<String> = Vec::new();
    for name in written {
        if !names.contains(name) {
            names.push(name.clone());
        }
    }
    names
}

/// 宣言の中の、値を書いた属性を、書いた順に並べる。値は計算せず、テキストのとおりに渡す。
///
/// # 引数
///
/// - `e`：要素の宣言
/// - `entries`：解析結果の宣言すべて（`e.children` の番号で引く）
///
/// # 戻り値
///
/// 属性の名前と値。名前の無い属性・値の無い属性は含めない。
///
/// # 例
///
/// ```text
/// attributes(「occurrence def M { attribute :>> severityRating = 6; attribute note; }」, …)
///   → [{ name: "severityRating", value: "6" }]
/// attributes(「part def A;」, …) → []
/// ```
fn attributes(e: &Entry, entries: &[Entry]) -> Vec<ModelAttribute> {
    e.children
        .iter()
        .filter_map(|&i| entries.get(i))
        .filter(|c| c.kind == "attribute" && !c.name.is_empty())
        .filter_map(|c| {
            c.value.as_ref().map(|v| ModelAttribute {
                name: c.name.clone(),
                value: v.clone(),
            })
        })
        .collect()
}

/// ポート 1 つを、プラグインに渡す形にする。
///
/// # 引数
///
/// - `p`：モデルのポート
///
/// # 戻り値
///
/// 名前・型（書いていなければ省く）・向き（in・out・inout 以外なら省く）。
///
/// # 例
///
/// ```text
/// port(Port { name: "p", ty: "Power", dir: "out", … }) → { name: "p", type: Some("Power"), direction: Some(Out) }
/// port(Port { name: "q", ty: "", dir: "?", … })        → { name: "q", type: None, direction: None }
/// ```
pub(crate) fn port(p: &Port) -> ModelPort {
    ModelPort {
        name: p.name.clone(),
        port_type: (!p.ty.is_empty()).then(|| p.ty.clone()),
        direction: match p.dir {
            "in" => Some(PortDirection::In),
            "out" => Some(PortDirection::Out),
            "inout" => Some(PortDirection::Inout),
            _ => None,
        },
    }
}

/// モデルの線の種類（`Edge.kind`）を、契約の関係の種類にする（検査ルールの `RELATIONS` と同じ対応）。
///
/// # 引数
///
/// - `kind`：線の種類
///
/// # 戻り値
///
/// 関係の種類。契約に無い線（型・部品の持ち方など）は `None`。
///
/// # 例
///
/// ```text
/// relation_kind("derive")  → Some(Derivation)
/// relation_kind("satisfy") → Some(Satisfy)
/// relation_kind("dependency") → Some(Dependency)
/// relation_kind("comp")    → None
/// ```
fn relation_kind(kind: &str) -> Option<RelationKind> {
    match kind {
        "satisfy" => Some(RelationKind::Satisfy),
        "verify" => Some(RelationKind::Verify),
        "frame" => Some(RelationKind::Frame),
        "derive" => Some(RelationKind::Derivation),
        "flow" => Some(RelationKind::Flow),
        "dependency" => Some(RelationKind::Dependency),
        _ => None,
    }
}
