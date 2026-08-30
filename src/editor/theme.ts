import { SyntaxStyle } from "@opentui/core"

export function createTSSyntaxStyle(): SyntaxStyle {
  const styles: Record<string, { fg?: string; bold?: boolean; italic?: boolean; dim?: boolean }> = {
    // keywords
    keyword: { fg: "#bb9af7", bold: true },
    "keyword.function": { fg: "#bb9af7", bold: true },
    "keyword.operator": { fg: "#89ddff" },
    "keyword.return": { fg: "#bb9af7", bold: true },
    "keyword.import": { fg: "#bb9af7" },
    "keyword.export": { fg: "#bb9af7" },
    // types
    type: { fg: "#0db9d7" },
    "type.builtin": { fg: "#0db9d7", italic: true },
    // functions
    function: { fg: "#7aa2f7" },
    "function.call": { fg: "#7aa2f7" },
    "function.builtin": { fg: "#7aa2f7", italic: true },
    method: { fg: "#7aa2f7" },
    // variables / properties
    variable: { fg: "#c0caf5" },
    "variable.builtin": { fg: "#f7768e" },
    property: { fg: "#73daca" },
    // strings
    string: { fg: "#9ece6a" },
    "string.escape": { fg: "#89ddff", bold: true },
    // numbers / constants
    number: { fg: "#ff9e64" },
    constant: { fg: "#ff9e64" },
    "constant.builtin": { fg: "#ff9e64", bold: true },
    boolean: { fg: "#ff9e64", bold: true },
    // comments
    comment: { fg: "#565f89", italic: true, dim: true },
    // punctuation
    punctuation: { fg: "#89ddff" },
    "punctuation.bracket": { fg: "#a9b1d6" },
    "punctuation.delimiter": { fg: "#a9b1d6" },
    operator: { fg: "#89ddff" },
    // tags (jsx)
    tag: { fg: "#f7768e" },
    "tag.attribute": { fg: "#73daca" },
    // fallback
    error: { fg: "#f7768e", bold: true },
  }

  return SyntaxStyle.fromStyles(styles as any)
}

export const colors = {
  bg: "#1a1b26",
  bgDark: "#16161e",
  bgHighlight: "#292e42",
  bgVisual: "#33467c",
  fg: "#c0caf5",
  fgDark: "#a9b1d6",
  fgGutter: "#3b4261",
  border: "#29a4bd",
  cursor: "#c0caf5",
  selection: "#33467c",
  statusBg: "#24283b",
  statusFg: "#c0caf5",
  commandBg: "#1a1b26",
  error: "#f7768e",
  warning: "#e0af68",
  info: "#7aa2f7",
  hint: "#1abc9c",
  lineNumber: "#3b4261",
  lineNumberActive: "#c0caf5",
}
