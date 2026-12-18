// プラグインの登録簿の索引から、載っているプラグインの ID を読む（ADR-0026 の「決めたこと（2026-11-26）」）。
// プラグインの ID ごとの回数には、索引に載っている ID だけを残す（会社の中だけで使うプラグインの ID を送らないため）。
// 読み取り（listedIds）は純粋関数、取りに行くのは fetchListedIds（fetch は外から渡す）。

import { PLUGIN_ID_PATTERN } from "../plugins/generated/protocol";

/** fetch のうち、索引を読むのに使う形だけ。 */
export type FetchJson = (url: string, init: RequestInit) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

/** プラグインの ID の形（契約の定数）。 */
const PLUGIN_ID = new RegExp(PLUGIN_ID_PATTERN);

/**
 * 登録簿の索引（plugin-sdk の `RegistryIndex`）から、載っているプラグインの ID を取り出す。
 *
 * @param index 索引の JSON を読んだ値（形は信用しない）
 * @returns 載っている ID の集まり。索引の形でなければ null（ID は残さない）。形の正しくない ID は入れない
 * @example
 * listedIds({ plugins: [{ id: "jp.example.lint" }, { id: "Bad" }] }) // → Set { "jp.example.lint" }
 * listedIds({ plugins: [] })                                         // → Set {}
 * listedIds("<html>")                                                // → null
 */
export function listedIds(index: unknown): ReadonlySet<string> | null {
  if (typeof index !== "object" || index === null) return null;
  const plugins = (index as { plugins?: unknown }).plugins;
  if (!Array.isArray(plugins)) return null;
  const ids = new Set<string>();
  for (const p of plugins as { id?: unknown }[]) {
    if (typeof p?.id === "string" && PLUGIN_ID.test(p.id)) ids.add(p.id);
  }
  return ids;
}

/**
 * 登録簿の索引を取りに行き、載っている ID を返す。Cookie などの認証情報と Referer は付けない。
 *
 * @param url 索引の URL
 * @param fetchFn 取りに行くのに使う fetch
 * @returns 載っている ID の集まり。取れない・読めない・形が違うときは null（例外は投げない）
 * @example
 * await fetchListedIds("https://registry.example/index.json", fetch) // → Set { "jp.example.lint", … }
 * await fetchListedIds("https://offline.example/index.json", fetch)  // → null
 */
export async function fetchListedIds(url: string, fetchFn: FetchJson): Promise<ReadonlySet<string> | null> {
  try {
    const res = await fetchFn(url, { credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok) return null;
    return listedIds(await res.json());
  } catch {
    return null;
  }
}
