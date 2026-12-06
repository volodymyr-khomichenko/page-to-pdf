import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
export const developmentDownloadPath = "/__page-to-ai/download";

export function packDevelopmentExtension(root = repo) {
  const extension = path.join(root, "extension");
  const manifest = JSON.parse(readFileSync(path.join(extension, "manifest.json"), "utf8"));
  const version = manifest.version_name;
  if (version !== `${manifest.version}-dev`) throw new Error("Expected a development manifest version");

  const bytes = execFileSync("python3", ["-c", `
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from io import BytesIO
import sys

root = Path(sys.argv[1])
files = list(root.glob("*.js")) + list(root.glob("*.html")) + list(root.glob("*.css"))
files += [root / "manifest.json", *root.glob("icons/*.png"), *root.glob("_locales/*/messages.json")]
binary = BytesIO()
with ZipFile(binary, "w") as archive:
    for file in sorted(files):
        info = ZipInfo("page-to-pdf/" + file.relative_to(root).as_posix())
        info.external_attr = 0o644 << 16
        archive.writestr(info, file.read_bytes(), compress_type=ZIP_DEFLATED)
sys.stdout.buffer.write(binary.getvalue())
`, extension], { maxBuffer: 16 * 1024 * 1024 });
  return { version, bytes, name: `page-to-pdf-${version}.zip` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = path.resolve(process.argv[2] || "artifacts");
  const { bytes, name } = packDevelopmentExtension();
  mkdirSync(output, { recursive: true });
  writeFileSync(path.join(output, name), bytes);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(path.join(output, `${name}.sha256`), `${checksum}  ${name}\n`);
  console.log(`${checksum}  ${path.join(output, name)}`);
}
