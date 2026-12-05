"""Export all project source, not dependencies, builds, local secrets or user datasets."""
from pathlib import Path
import zipfile

root = Path(__file__).resolve().parents[1]
output = root / "public/downloads/signspeak-source.zip"
output.parent.mkdir(parents=True, exist_ok=True)
directories = ("src", "android", "SignSpeakGloveFirmware", "public", "scripts", "tools", "tests")
files = ("package.json", "pnpm-lock.yaml", "capacitor.config.ts", "vite.config.ts",
         "tsconfig.json", "index.html", ".gitignore", ".gitattributes", ".mise.toml",
         "requirements.txt", "README.md", "MODULE2_MODULE3.md")
excluded = {"node_modules", ".pio", ".gradle", ".idea", ".cxx", "build", "dist",
            "__pycache__", "downloads", ".venv"}
with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
    for name in files:
        if (root / name).is_file():
            archive.write(root / name, name)
    # vite.config.ts imports this deployment metadata even for local builds.
    archive.write(root / ".figma/make/site.json", ".figma/make/site.json")
    for directory in directories:
        for path in sorted((root / directory).rglob("*")):
            relative = path.relative_to(root)
            if not path.is_file() or any(part in excluded for part in relative.parts):
                continue
            if path.name.startswith(".env") or path.name in {"local.properties", "key.properties"}:
                continue
            if path.suffix.lower() in {".jks", ".keystore", ".apk", ".aab", ".bin"}:
                continue
            archive.write(path, relative.as_posix())
print(output.relative_to(root))
