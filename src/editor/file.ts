export function resolveFiletype(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() || ""
  switch (ext) {
    case "ts":
      return "typescript"
    case "tsx":
      return "tsx"
    case "js":
      return "javascript"
    case "jsx":
      return "javascript"
    case "json":
      return "json"
    case "md":
      return "markdown"
    case "css":
      return "css"
    case "html":
      return "html"
    default:
      return "typescript"
  }
}

export async function readFileSafe(path: string): Promise<{ text: string; exists: boolean }> {
  try {
    const file = Bun.file(path)
    const exists = await file.exists()
    if (!exists) return { text: "", exists: false }
    const text = await file.text()
    return { text, exists: true }
  } catch {
    return { text: "", exists: false }
  }
}

export async function writeFileSafe(path: string, text: string): Promise<boolean> {
  try {
    await Bun.write(path, text)
    return true
  } catch {
    return false
  }
}

export function getDisplayName(path: string | null): string {
  if (!path) return "[No Name]"
  const parts = path.split("/")
  return parts[parts.length - 1] || path
}
