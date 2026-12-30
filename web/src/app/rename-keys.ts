// 名前を変えたときの、図の要素のキーの付け替え（F-EDIT-3）。配置を新しいキーに移すのに使う。画面には触れない。

/** 図の対象（部品定義・アクション定義・状態定義・シナリオ）の中でだけ通じるキー（部品 `u:`・ライフライン `l:`・アクション `a:`・状態 `s:`）の頭。 */
const LOCAL_KEY = /^[ulas]:/;

/**
 * 要素のキーが、図の対象の中でだけ通じるものか（別の対象の図にある同じキーは、別の要素を指す）。
 *
 * @param key 図の要素のキー
 * @returns 図の対象の中でだけ通じるなら true
 * @example
 * isLocalKey("u:heater") // → true
 * isLocalKey("Kettle")   // → false（定義は、どの図でも同じ要素）
 */
export const isLocalKey = (key: string): boolean => LOCAL_KEY.test(key);

/**
 * 図の対象の中の要素（部品・ライフライン・アクション・状態）の名前を変えたときの、キーの付け替え。
 * キーの最後の名前を変え、中の要素（`s:外.中`・`s:外#start` など）のキーの頭も変える。
 *
 * @param key 名前を変える要素のキー（`u:heater`・`s:on.low`）
 * @param oldName 変える前の名前
 * @param name 新しい名前
 * @param keys 図の要素のキー
 * @returns （古いキー, 新しいキー）の組。先頭は名前を変える要素。キーが変える前の名前で終わらなければ空
 * @example
 * renamedKeys("s:on", "on", "run", ["s:on", "s:on.low", "s:on#start", "s:off"]) // → [["s:on", "s:run"], ["s:on.low", "s:run.low"], ["s:on#start", "s:run#start"]]
 * renamedKeys("u:a.b", "b", "c", ["u:a", "u:a.b"])                              // → [["u:a.b", "u:a.c"]]
 * renamedKeys("a:#1", "x", "y", ["a:#1"])                                       // → []
 */
export function renamedKeys(key: string, oldName: string, name: string, keys: readonly string[]): [string, string][] {
  if (!oldName || !key.endsWith(oldName)) return [];
  const renamed = key.slice(0, key.length - oldName.length) + name;
  const inner = keys.filter((k) => k.startsWith(key + ".") || k.startsWith(key + "#"));
  return [[key, renamed], ...inner.map((k): [string, string] => [k, renamed + k.slice(key.length)])];
}
