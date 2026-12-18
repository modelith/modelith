# ADR-0031: FMEA のプラグイン（書き方・契約に足すもの・段階）

- 状態: 採用（2026-12-10）
- 日付: 2026-12-10
- 関連する ADR: ADR-0001（テキストが唯一の正本）、ADR-0004（プラグインの構成）、ADR-0018（プラグインのホスト。§7 に FMEA の見通し）、ADR-0019（プロジェクト）

## 背景

FMEA（故障モード影響解析）をモデルと結び付けるプラグインは、ADR-0018 §7 で見通しを立て、メンテナが次のことを決めている（2026-10-16）。

- 評価の方式（重大度だけ・RPN・対策優先度（AP）など）は、利用者がプラグインの設定で選ぶ。AP の判定表と評点の基準は著作物なので同梱せず、設定に書く
- 書き出しは表計算（CSV・Excel）から始める
- プラグインは `modelith/plugins`（MIT）に置く
- 手で書いた FMEA の項目を設計に結び付け、表で示して書き出すところから始める。伝播から自動で作る方式は後にする
- 設計の FMEA（dFMEA）から始める

その後、[0.3.0 から先のリリース計画](../development/release-plan-0.3.0.md) で、FMEA は「ほかのツールとの連携」の 1 番目として 0.6.0 に置いた（表とマトリックス A-1 は 0.4.0）。
ADR-0018 §7 に挙げた要るもののうち、どれが今あり、どれが無いかを、0.3.0-alpha.3 の CLI（`modelith mcp`）で確かめた（2026-12-10）。

| 要るもの | 今 |
| --- | --- |
| 故障モードを要素として書き、評点を属性に書く | 書ける。`occurrence def` と属性の再定義（`attribute :>> severityRating = 6;`）は、問題なく読める |
| 故障モードと設計の要素の結び付き | 書ける。`#failureOf dependency from A to B;` は依存として記録される |
| プラグインが、属性の値を読む | **読めない**。`ModelSnapshot` にも MCP の `get_element` にも、属性の値が無い |
| プラグインが、依存の種類（`#failureOf` などの印）を読む | **読めない**。`ModelSnapshot` の関係は `satisfy`・`verify`・`frame`・`derivation`・`flow` だけで、依存が無い。`get_element` は `dependency` とだけ返し、印が落ちる |
| プラグインが、要素の型（特殊化の相手）を読む | `ModelSnapshot` には無い（`get_element` には `type` がある） |
| 語彙のライブラリ（FMEA の定義の SysML ファイル）を、プラグインが配る | 無い（`contributes` に項目が無い） |
| 表のビュー | 無い（A-1、0.4.0） |
| 値を比べる検査ルール（「重大度が 9 以上なのに対策が無い」） | 無い（`require` は関係・名前・工程・ポートの数だけ） |

また、`occurrence` は SysML v2 のキーワードなので、属性の名前に使えない（引用符が要る）。評点の属性の名前は、これを避けて決める必要がある。

## 決定

### 1. 書き方（プラグインが配るライブラリ `FMEA`）

故障モードを、**1 つの要素（`occurrence def`）として書く**。1 つの故障モードが、FMEA の表の 1 行になる。

```sysml
package FMEA {
    metadata def failureOf;   // 故障モード → 故障する設計の要素（部品・ポート・機能など）
    metadata def controls;    // 対策 → 故障モード
    occurrence def FailureMode {
        attribute effect : ScalarValues::String;
        attribute cause : ScalarValues::String;
        attribute severityRating : ScalarValues::Natural;
        attribute occurrenceRating : ScalarValues::Natural;
        attribute detectionRating : ScalarValues::Natural;
    }
}
```

```sysml
occurrence def HeaterOpenCircuit :> FMEA::FailureMode {
    doc /* 発熱体が断線する */
    attribute :>> effect = "湯が沸かない";
    attribute :>> cause = "発熱線の疲労";
    attribute :>> severityRating = 6;
    attribute :>> occurrenceRating = 3;
    attribute :>> detectionRating = 4;
}
#failureOf dependency from HeaterOpenCircuit to Heater;
```

- 要素にするのは、名前で指せて、対策・別の故障（後の伝播）・要求から関係を引けるようにするため。設計の要素にメタデータとして付ける形（`@FailureMode { … }`）は、1 つの部品に故障モードがいくつもあると、それぞれを指せないので採らない。
- 結び付きは、ライブラリの印を付けた依存（`#failureOf`）にする。SysML v2 の書き方の範囲で、何の結び付きかがテキストから読める。ADR-0018 §7 の参考（MBSE Solutions）の `#trace` は、要求の追跡と区別が付かないので使わない。
- 評点の属性の名前は `severityRating`・`occurrenceRating`・`detectionRating` とする（`occurrence` がキーワードのため、3 つの名前をそろえる）。
- 評点の意味（1〜10 の基準）と評価の方式は、ライブラリに書かず、プラグインの設定に書く（2026-10-16 の判断）。
- 対策（予防・検出）は、要素（例：`action def` や `verification def`）を置き、`#controls dependency` で故障モードに結ぶ。どの種類の要素で書くかは決めない（会社ごとに違う）。

### 2. 契約に足すもの（plugin-sdk。互換を保つ追加）

`apiVersion` `"0"` の間は互換を約束しないが、既存のプラグインを壊さないよう、**任意の項目として足す**。

| 型 | 足すもの |
| --- | --- |
| `ModelElement` | `supertypes`：特殊化・型の相手の修飾名の並び。`attributes`：名前 → 値の、テキストのとおりの文字列（リテラルだけ。式の計算は B-1 まで行わない） |
| `RelationKind` | `dependency` |
| `ModelRelation` | `metadata`：依存に付いた印の名前（`#failureOf` なら `failureOf`）。印が無い依存では省く |

MCP の `get_element` の `relations` にも、同じ印を足す（AI も同じものを読めるように）。
コアは既に、依存の印（`#X dependency` の `X`）と、特性の値のテキスト（`= 6` の `6`）を記録している（`crates/modelith-core/src/project/mod.rs`）。足すのは、それをプラグインと MCP に渡す口だけになる。
これは plugin-sdk に先に PR を出し、本体はその版に依存する（ADR-0018 §6）。

検査ルールで値を比べる語彙（`require.attribute`）と、プラグインがライブラリを配る口（`contributes.libraries`）は、**この ADR では足さない**。表（A-1）の作りが決まってから、使い道に合わせて決める。

### 3. 段階

| 段階 | 版の目安 | 入れるもの | 前提 |
| --- | --- | --- | --- |
| 1 | 0.4.0 の横 | 契約に足すもの（2.）。`plugins/fmea`（`org.modelith-studio.fmea`）：ライブラリ `FMEA.sysml` を README から写して使う形で配り、TypeScript のプラグインで、故障モードの表を CSV で書き出す（評価の方式は設定）。評点が無い・範囲外の故障モードを問題一覧に出す | 2. |
| 2 | 0.6.0（計画どおり） | 表のビューで見て、表から直す（`TextEdit` として。ADR-0001）。列は設定で決める。プラグインがライブラリを配る口 | A-1（表とマトリックス） |
| 3 | 0.6.0 より後 | 伝播から故障モードの表を作る（入れ子のポート・接続の定義の中の `connect`。ADR-0018 §7 の 2 つ目の参考） | 段階 2、接続の定義の読み取り |

段階 1 は表のビューを待たない。書き出しだけで、表計算で見て直す人には使える。表で直すのは段階 2 に回す。

### 4. 置き場所と名前

- プラグインは `modelith/plugins` の `plugins/fmea`、ID は `org.modelith-studio.fmea`（公式のプラグインの ID の頭。メンテナの判断、2026-11-29）。
- 使い方の FMEA（uFMEA）と工程の FMEA（pFMEA）は、アクティビティ図の列（スイムレーン）を扱えるようになってから（ADR-0018 §7 のまま）。

## 検討した案

| 案 | 採らなかった理由 |
| --- | --- |
| 故障モードを設計の要素のメタデータにする（`part def Heater { @FailureMode { … } }`） | 1 つの要素に故障モードがいくつもあると、それぞれを名前で指せない。対策や伝播から関係を引けない |
| 結び付きを `#trace` にする | 要求の追跡と区別が付かず、検査ルールでも分けられない |
| SysML v2 の標準ライブラリの `RiskMetadata` を使う | 発生の確からしさと影響の 2 軸の危険度で、故障モード・影響・原因・検出度の行にならない |
| 表のビュー（A-1）を待ってから始める | 書き方と契約は表と関係なく決められ、書き出しだけでも使える。0.6.0 にまとめると、1 つの版に初めてのものが増えすぎる（計画の決まり） |

## 結果

- FMEA の項目はテキストに残り、差分・元に戻す・共同編集の仕組みがそのまま使える（ADR-0001）。
- `ModelSnapshot` に属性の値と依存の印が入ると、FMEA 以外の連携（L-0a の外のものとの結び付き）も、同じ形で読める。
- 評点の属性の名前（`…Rating`）は、表計算の列の見出しとそろわない。書き出しの見出しは、設定で決められるようにする。
