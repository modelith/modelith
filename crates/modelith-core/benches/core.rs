//! コアの速さを測る性能テスト（criterion）。`cargo bench -p modelith-core` で動かす。
//!
//! 要求 F-EDIT-1（入力が止まってから図に反映するまでの目安は 1 秒以内）の土台になる、
//! 字句解析・構文解析・解析結果への投影・モデル構築・図からの操作（名前の変更）の時間を、モデルの大きさを変えて測る。
//! 入力は、ここで組み立てる合成のモデル（部品・ポート・接続・要求・状態を、決まった数だけ並べたもの）。
//!
//! 測った結果は `target/criterion/` に残り、同じ手元で前回と比べた変化が表示される。
//! CI では定期的に動かして結果を成果物に残す（.github/workflows/quality.yml）。速さで失敗させることはしない（実行環境で揺れるため）。

use std::hint::black_box;

use criterion::{BenchmarkId, Criterion, Throughput, criterion_group, criterion_main};
use modelith_core::edit::{Intent, edit};
use modelith_core::model::build;
use modelith_core::project::project;
use modelith_core::syntax::{parse, tokenize};

/// 測るモデルの大きさ（package の数）。1 つの package はおよそ 20 行。
const SIZES: [usize; 3] = [10, 100, 500];

/// 合成のモデルのテキストを作る。package ごとに、部品定義・ポート・接続・要求・満たす関係・状態定義を 1 組ずつ持つ。
///
/// # 引数
///
/// - `packages`：package の数
///
/// # 戻り値
///
/// SysML v2 のテキスト。どの package も、前の package の部品定義を部品として使う（名前の解決をまたがせる）。
///
/// # 例
///
/// ```text
/// model(1) → "package P0 {\n  part def A0 {\n    port p : Pt0;\n …"
/// model(0) → ""
/// ```
fn model(packages: usize) -> String {
    (0..packages)
        .map(|i| {
            let prev = i.saturating_sub(1);
            format!(
                "package P{i} {{
  part def A{i} {{
    port p : Pt{i};
    part b : B{i};
    part c : B{i};
    connect b.q to c.q;
  }}
  part def B{i} {{ port q : Pt{i}; attribute mass : Real; }}
  part def S{i} {{ part a : P{prev}::A{prev}; }}
  port def Pt{i} {{ in item x; }}
  requirement def <'R{i}'> Req{i} {{ doc /* 要求 {i} */ }}
  satisfy Req{i} by A{i};
  state def St{i} {{
    entry; then idle;
    state idle;
    state busy;
    transition idle_busy first idle then busy;
    transition busy_idle first busy then idle;
  }}
}}
"
            )
        })
        .collect()
}

/// 解析の各段（字句・構文・投影・モデル構築）の時間を、大きさごとに測る。
///
/// # 引数
///
/// - `c`：criterion の測定器
fn analysis(c: &mut Criterion) {
    let mut group = c.benchmark_group("analysis");
    for n in SIZES {
        let text = model(n);
        group.throughput(Throughput::Bytes(text.len() as u64));
        group.bench_with_input(BenchmarkId::new("tokenize", n), &text, |b, t| {
            b.iter(|| tokenize(black_box(t)));
        });
        group.bench_with_input(BenchmarkId::new("parse", n), &text, |b, t| {
            b.iter(|| parse(black_box(t)));
        });
        let tree = parse(&text);
        group.bench_with_input(BenchmarkId::new("project", n), &text, |b, t| {
            b.iter(|| project(black_box(t), black_box(&tree)));
        });
        let result = project(&text, &tree);
        // 合成のモデルが壊れていると、測るものが変わる（誤りの多い入力の速さになる）。測る前に確かめる
        let problems = build(&result).problems;
        assert!(
            problems.is_empty(),
            "合成のモデルに問題があります: {problems:?}"
        );
        group.bench_with_input(BenchmarkId::new("build", n), &result, |b, r| {
            b.iter(|| build(black_box(r)));
        });
        // 利用者が待つのはこの合計（テキストを変えてから図ができるまで）
        group.bench_with_input(BenchmarkId::new("parse_to_model", n), &text, |b, t| {
            b.iter(|| build(&project(black_box(t), &parse(black_box(t)))));
        });
    }
    group.finish();
}

/// 図からの操作（真ん中の package の部品定義の名前の変更）の時間を、大きさごとに測る。
///
/// # 引数
///
/// - `c`：criterion の測定器
fn editing(c: &mut Criterion) {
    let mut group = c.benchmark_group("edit");
    for n in SIZES {
        let text = model(n);
        let key = format!("A{}", n / 2);
        let intent: Intent = serde_json::from_str(&format!(
            r#"{{"op":"rename","key":"{key}","name":"Renamed"}}"#
        ))
        .unwrap_or_else(|e| panic!("操作の JSON が読めません: {e}"));
        assert!(
            edit(&text, &intent).is_ok(),
            "名前の変更を断られました: {key}"
        );
        group.throughput(Throughput::Bytes(text.len() as u64));
        group.bench_with_input(BenchmarkId::new("rename", n), &text, |b, t| {
            b.iter(|| edit(black_box(t), black_box(&intent)));
        });
    }
    group.finish();
}

criterion_group!(benches, analysis, editing);
criterion_main!(benches);
