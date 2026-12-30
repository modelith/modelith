// 動いている版に合ったマニュアルの場所と、AI のアプリに登録するコマンド（Q-9・F-AI-5）。
import { describe, expect, it } from "vitest";
import { aiCommand, folderPath, manualUrl } from "./manual";

describe("manualUrl（動いている版のマニュアル）", () => {
  it.each([
    ["0.3.0", "https://modelith.github.io/guide/ai"],
    ["1.20.3", "https://modelith.github.io/guide/ai"],
    ["0.4.0-alpha.1", "https://modelith.github.io/next/guide/ai"],
    ["0.3.0-beta.1", "https://modelith.github.io/next/guide/ai"],
    ["0.3.0-rc.1", "https://modelith.github.io/next/guide/ai"],
  ])("%s は %s を開く", (version, url) => {
    // Arrange・Act
    const actual = manualUrl(version, "guide/ai");
    // Assert
    expect(actual).toBe(url);
  });
});

describe("aiCommand（AI のアプリに登録するコマンド）", () => {
  it.each([
    ["claude", "0.3.0", 'claude mcp add --scope user modelith -- npx -y modelith-cli mcp "/a b"'],
    ["codex", "0.3.0", 'codex mcp add modelith -- npx -y modelith-cli mcp "/a b"'],
    ["claude", "0.3.0-rc.1", 'claude mcp add --scope user modelith -- npx -y modelith-cli@next mcp "/a b"'],
    ["codex", "0.4.0-alpha.1", 'codex mcp add modelith -- npx -y modelith-cli@next mcp "/a b"'],
  ] as const)("%s・%s は、その版を配っている印のコマンドにする", (app, version, command) => {
    // Arrange・Act
    const actual = aiCommand(app, version, "/a b");
    // Assert
    expect(actual).toBe(command);
  });
});

describe("aiCommand（フォルダの場所の引用符）", () => {
  it.each([
    ["C:\\my models\\kettle", '"C:\\my models\\kettle"'],
    ["~/my models", '"$HOME/my models"'],
    ["~", '"$HOME"'],
    ["/a/~b", '"/a/~b"'],
    ['/a/$x`y"z\\', '"/a/\\$x\\`y\\"z\\\\"'],
  ])("%s は、ターミナルでそのままの場所になるように囲む", (folder, expected) => {
    // Arrange・Act
    const command = aiCommand("codex", "0.3.0", folder);
    // Assert
    expect(command).toBe(`codex mcp add modelith -- npx -y modelith-cli mcp ${expected}`);
  });
});

describe("folderPath（入力されたフォルダの場所）", () => {
  it.each([
    ["/Users/you/kettle", "/Users/you/kettle"],
    ["  /Users/you/my model/ \n", "/Users/you/my model"],
    ['"C:\\models\\kettle\\"', "C:\\models\\kettle"],
    ["'/Users/you/kettle'", "/Users/you/kettle"],
    ["/", "/"],
    ["C:\\", "C:\\"],
    ["", ""],
    ['  "" ', ""],
  ])("入力 %j は %j にする", (input, expected) => {
    // Arrange・Act
    const actual = folderPath(input);
    // Assert
    expect(actual).toBe(expected);
  });
});
