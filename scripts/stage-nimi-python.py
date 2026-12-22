"""Stage a locked DeerFlow environment and its portable Windows CPython distribution."""

import shutil
import sys
import sysconfig
import zipfile
from pathlib import Path

_scripts_dir = str(Path(__file__).resolve().parent)
if _scripts_dir not in sys.path:
    sys.path.insert(0, _scripts_dir)

from stage_nimi_skills import stage_skills  # noqa: E402

root = Path(__file__).resolve().parent.parent
target = Path(sys.argv[1]).resolve()
if not target.is_relative_to((root / ".nimi/local/build").resolve()) or target.exists():
    raise SystemExit("Expected a new staging directory inside this project's build area")
if sys.platform != "win32" or sys.prefix == sys.base_prefix:
    raise SystemExit("Use the Windows DeerFlow backend virtual environment")
# Dependency filenames can exceed MAX_PATH in a valid Windows checkout.
target_name = str(target)
if not target_name.startswith("\\\\?\\"):
    if target_name.startswith("\\\\"):
        target_name = "UNC\\" + target_name[2:]
    target = Path("\\\\?\\" + target_name)

source = Path(sys.base_prefix)
if not (source / "python312.dll").is_file():
    raise SystemExit("The DeerFlow lock requires the portable Windows Python 3.12 distribution")
runtime = target / "python"
runtime.mkdir(parents=True)
ignore = shutil.ignore_patterns("__pycache__", "*.pyc")
for child in source.iterdir():
    if child.is_file() and child.suffix.lower() in {".exe", ".dll", ".pyd", ".txt"}:
        shutil.copy2(child, runtime / child.name)
for folder in ("DLLs", "Lib"):
    shutil.copytree(
        source / folder, runtime / folder, ignore=shutil.ignore_patterns("site-packages", "__pycache__", "*.pyc")
    )
deps = runtime / "Lib/site-packages"
packages = Path(sysconfig.get_paths()["purelib"])
skip = shutil.ignore_patterns("__pycache__", "*.pyc", "_editable*", "_virtualenv*", "*.egg-link")


def ignore_packages(directory, names):
    excluded = skip(directory, names)
    return excluded | {"lark_oapi"} if Path(directory) == packages else excluded


shutil.copytree(packages, deps, ignore=ignore_packages)

# Lark's generated pure-Python API occupies over 10,000 entries. zipimport
# keeps every module available without exhausting the native package ZIP32 limit.
archive = deps / "deerflow-lark-api.zip"
with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED) as file:
    for child in sorted((packages / "lark_oapi").rglob("*")):
        if "__pycache__" in child.parts:
            continue
        if child.is_file() and child.suffix != ".py":
            raise SystemExit(f"Review the new Lark runtime resource before packaging: {child.name}")
        file.write(child, child.relative_to(packages))
(deps / "deerflow-lark-api.pth").write_text(archive.name + "\n", encoding="utf-8")
(deps / "deerflow-backend.pth").write_text("../../../backend\n", encoding="utf-8")
for folder in ("harness/deerflow", "extension-api/deerflow_extension_api"):
    package = root / "backend/packages" / folder
    shutil.copytree(package, deps / package.name, dirs_exist_ok=True, ignore=ignore)
shutil.copytree(root / "backend/app", target / "backend/app", ignore=ignore)
stage_skills(root, target / "skills")
shutil.copytree(root / "contracts", target / "contracts", ignore=ignore)
for name in ("config.example.yaml", "LICENSE"):
    shutil.copy2(root / name, target / name)
