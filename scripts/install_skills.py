"""
Install AutoCaption Agent Skills globally (Antigravity / Gemini, Claude, Agents, or Workspace).

Usage:
  python scripts/install_skills.py [--with-hyperframes] [--claude] [--agents] [--workspace] [--dry-run]
"""

from __future__ import annotations

import argparse
import os
import shutil
import stat
import subprocess
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
BUNDLED_SKILLS_DIR = REPO_ROOT / "skills"
# Superseded skill folder names replaced by broader skills; cleaned on install to avoid stale duplicates.
LEGACY_SKILL_NAMES = ("fluid-launch-presentation",)


def _force_remove_readonly(func, path, _exc_info) -> None:
    try:
        os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
        func(path)
    except OSError:
        pass


def safe_rmtree(path: Path, retries: int = 3) -> bool:
    for attempt in range(retries):
        try:
            shutil.rmtree(path, onerror=_force_remove_readonly)
            return True
        except OSError:
            if attempt + 1 < retries:
                time.sleep(0.15 * (attempt + 1))
    return not path.exists()


def copy_skill_tree(src: Path, dst: Path, dry_run: bool = False) -> None:
    if dry_run:
        print(f"  [dry-run] {src.name} -> {dst}")
        return
    if dst.exists():
        safe_rmtree(dst)
    shutil.copytree(
        src,
        dst,
        dirs_exist_ok=True,
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo", ".DS_Store"),
    )
    print(f"  [ok] {src.name} -> {dst}")


def install_hyperframes_skills(dry_run: bool = False) -> None:
    hf_cli = REPO_ROOT / "backend" / "node_modules" / "hyperframes" / "bin" / "hyperframes.mjs"
    if not hf_cli.is_file():
        print(f"[skip] HyperFrames CLI not found at {hf_cli}; run 'cd backend && npm install' first.")
        return
    cmd = ["node", str(hf_cli), "skills"]
    if dry_run:
        print(f"[dry-run] Would run: {' '.join(cmd)}")
        return
    print("[hyperframes] Syncing official HyperFrames skills...")
    env = os.environ.copy()
    env.pop("HYPERFRAMES_SKIP_SKILLS", None)
    subprocess.run(cmd, cwd=str(REPO_ROOT / "backend"), env=env, check=False)


def main() -> None:
    parser = argparse.ArgumentParser(description="Install AutoCaption Agent Skills globally or into the workspace.")
    parser.add_argument("--target", type=Path, help="Override destination skills directory.")
    parser.add_argument("--claude", action="store_true", help="Also install into ~/.claude/skills")
    parser.add_argument("--agents", action="store_true", help="Also install into ~/.agents/skills")
    parser.add_argument("--workspace", action="store_true", help="Also install into <repo>/.agents/skills")
    parser.add_argument("--with-hyperframes", action="store_true", help="Also sync official HyperFrames skills via Node CLI")
    parser.add_argument("--dry-run", action="store_true", help="Show planned skill installations without writing files")
    ns = parser.parse_args()

    if not BUNDLED_SKILLS_DIR.is_dir():
        raise SystemExit(f"Bundled skills directory not found: {BUNDLED_SKILLS_DIR}")

    skill_dirs = sorted(p for p in BUNDLED_SKILLS_DIR.iterdir() if p.is_dir() and (p / "SKILL.md").is_file())
    if not skill_dirs:
        raise SystemExit(f"No valid skills (SKILL.md) found under {BUNDLED_SKILLS_DIR}")

    targets: list[Path] = []
    if ns.target:
        targets.append(ns.target.expanduser().resolve())
    else:
        targets.append(Path.home() / ".gemini" / "config" / "skills")
    if ns.claude:
        targets.append(Path.home() / ".claude" / "skills")
    if ns.agents:
        targets.append(Path.home() / ".agents" / "skills")
    if ns.workspace:
        targets.append(REPO_ROOT / ".agents" / "skills")

    for target_root in targets:
        print(f"\nInstalling AutoCaption skills to: {target_root}")
        if not ns.dry_run:
            target_root.mkdir(parents=True, exist_ok=True)
        for legacy_name in LEGACY_SKILL_NAMES:
            legacy_dst = target_root / legacy_name
            if legacy_dst.exists():
                if ns.dry_run:
                    print(f"  [dry-run] remove superseded skill: {legacy_dst}")
                elif safe_rmtree(legacy_dst):
                    print(f"  [cleanup] removed superseded skill: {legacy_dst}")
                else:
                    print(f"  [warn] could not remove locked legacy folder (safe to delete manually): {legacy_dst}")
        for skill_dir in skill_dirs:
            copy_skill_tree(skill_dir, target_root / skill_dir.name, dry_run=ns.dry_run)

    if ns.with_hyperframes:
        print()
        install_hyperframes_skills(dry_run=ns.dry_run)

    print("\nDone! Optional environment variables:")
    print(f"  AUTOCAPTION_REPO={REPO_ROOT}")
    print("  GEMINI_API_KEY=<optional: for Gemini 3.8 / 2.5 TTS narration>")
    print("  ELEVENLABS_API_KEY=<optional: for custom ElevenLabs voiceover>")


if __name__ == "__main__":
    main()
