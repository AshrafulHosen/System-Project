export function matchesProjectFileContent(bytes: Uint8Array, extension: string): boolean {
  const startsWith = (signature: number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);
  switch (extension) {
    case "pdf": return startsWith([0x25, 0x50, 0x44, 0x46, 0x2d]);
    case "jpg": return startsWith([0xff, 0xd8, 0xff]);
    case "png": return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "webp": return startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8);
    case "doc":
    case "xls":
    case "ppt": return startsWith([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case "docx":
    case "xlsx":
    case "pptx": return startsWith([0x50, 0x4b, 0x03, 0x04]);
    case "zip": return startsWith([0x50, 0x4b, 0x03, 0x04]) || startsWith([0x50, 0x4b, 0x05, 0x06]);
    case "csv":
    case "txt": {
      if (bytes.length === 0 || bytes.includes(0)) return false;
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return true;
      } catch {
        return false;
      }
    }
    default: return false;
  }
}
