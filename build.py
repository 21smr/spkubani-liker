"""Собирает архив для отправки: dist/СПКубани-лайки.zip

Внутри архива:
    СПКубани-лайки/
        ИНСТРУКЦИЯ - Лайки на СПКубани.docx
        Расширение для Chrome/   <- эту папку выбирают в chrome://extensions
"""
import zipfile
from pathlib import Path

ROOT = Path(__file__).parent
TOP = "СПКубани-лайки"
OUT = ROOT / "dist" / f"{TOP}.zip"

files = {
    f"{TOP}/ИНСТРУКЦИЯ - Лайки на СПКубани.docx": ROOT / "ИНСТРУКЦИЯ - Лайки на СПКубани.docx",
}
for f in sorted((ROOT / "extension").iterdir()):
    files[f"{TOP}/Расширение для Chrome/{f.name}"] = f

OUT.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
    for arcname, src in files.items():
        z.write(src, arcname)

print(OUT)
for name in files:
    print("  ", name)
