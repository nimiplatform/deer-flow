"""Assemble the upstream skill library and the linked-account media workflows."""

import shutil
from pathlib import Path


def stage_skills(root: Path, destination: Path) -> None:
    overrides = root / "skills/nimi"
    for skill in (root / "skills/public").iterdir():
        if not skill.is_dir():
            continue
        target = destination / "public" / skill.name
        replacement = overrides / skill.name / "SKILL.md"
        if replacement.is_file():
            target.mkdir(parents=True, exist_ok=True)
            shutil.copy2(replacement, target / "SKILL.md")
            if skill.name == "ppt-generation":
                shutil.copytree(
                    skill / "scripts", target / "scripts", ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
                )
        else:
            shutil.copytree(skill, target, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))


if __name__ == "__main__":
    import sys

    stage_skills(Path(__file__).resolve().parent.parent, Path(sys.argv[1]))
