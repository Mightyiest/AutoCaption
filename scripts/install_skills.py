"""
Install AutoCaption Agent Skills globally (Antigravity / Gemini, Claude, Agents, or Workspace).

Usage:
  python scripts/install_skills.py [--with-hyperframes] [--with-remotion]
                                   [--setup-remotion-sidecar] [--remotion-preset {lean,full}]
                                   [--claude] [--agents] [--workspace] [--dry-run]
"""

from __future__ import annotations

import argparse
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
BUNDLED_SKILLS_DIR = REPO_ROOT / "skills"
# Optional skills skipped during default core installs; installed only when explicitly opted in.
OPTIONAL_SKILLS = {"autocaption-remotion-studio"}
# Superseded skill folder names replaced by broader skills; cleaned on install to avoid stale duplicates.
LEGACY_SKILL_NAMES = ("fluid-launch-presentation",)

# Windows reparse tags for NTFS directory junctions and symlinks (excludes OneDrive cloud tags).
_IO_REPARSE_TAG_MOUNT_POINT = 0xA0000003
_IO_REPARSE_TAG_SYMLINK = 0xA000000C


def _force_remove_readonly(func, path, _exc_info) -> None:
    try:
        os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
        func(path)
    except OSError:
        pass


def _is_link_or_junction(path: Path) -> bool:
    """Return True if path is a symlink or Windows NTFS junction without following it."""
    if os.path.islink(path):
        return True
    is_junction = getattr(path, "is_junction", None)
    if callable(is_junction):
        try:
            if is_junction():
                return True
        except OSError:
            pass
    try:
        st = os.stat(path, follow_symlinks=False)
    except OSError:
        return False
    if stat.S_ISLNK(st.st_mode):
        return True
    reparse_tag = getattr(st, "st_reparse_tag", 0)
    if reparse_tag in (_IO_REPARSE_TAG_MOUNT_POINT, _IO_REPARSE_TAG_SYMLINK):
        return True
    return False


def _path_exists_or_link(path: Path) -> bool:
    return path.exists() or _is_link_or_junction(path)


def _unlink_link_or_junction(path: Path) -> None:
    """Safely detach a symlink or Windows NTFS junction without touching its target."""
    try:
        if os.name == "nt":
            try:
                os.rmdir(path)
                return
            except OSError:
                path.unlink()
                return
        path.unlink()
    except FileNotFoundError:
        return


def _detach_nested_links(root: Path) -> None:
    """Unlink any nested symlinks or NTFS junctions before shutil.rmtree descends."""
    try:
        with os.scandir(root) as entries:
            for entry in entries:
                entry_path = Path(entry.path)
                if _is_link_or_junction(entry_path):
                    _unlink_link_or_junction(entry_path)
                elif entry.is_dir(follow_symlinks=False):
                    _detach_nested_links(entry_path)
    except OSError:
        pass


def safe_rmtree(path: Path, retries: int = 3) -> bool:
    """Safely remove a file, directory, symlink, or NTFS junction without emptying junction targets."""
    for attempt in range(retries):
        try:
            if not _path_exists_or_link(path):
                return True
            if _is_link_or_junction(path):
                _unlink_link_or_junction(path)
                return not _path_exists_or_link(path)
            if path.is_file():
                try:
                    path.unlink()
                except PermissionError:
                    os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
                    path.unlink()
                return not _path_exists_or_link(path)
            _detach_nested_links(path)
            shutil.rmtree(path, onerror=_force_remove_readonly)
            return not _path_exists_or_link(path)
        except OSError:
            if attempt + 1 < retries:
                time.sleep(0.15 * (attempt + 1))
    return not _path_exists_or_link(path)


def copy_skill_tree(src: Path, dst: Path, dry_run: bool = False) -> None:
    src_resolved = src.resolve()
    dst_resolved = dst.resolve()
    if src_resolved == dst_resolved:
        prefix = "[dry-run] " if dry_run else ""
        print(f"  {prefix}[skip] {src.name} (source and destination are identical: {dst})")
        return
    try:
        dst_resolved.relative_to(src_resolved)
        print(f"  [skip] {src.name} (destination {dst} is inside source {src})")
        return
    except ValueError:
        pass
    if dry_run:
        print(f"  [dry-run] {src.name} -> {dst}")
        return
    if _path_exists_or_link(dst):
        safe_rmtree(dst)
    shutil.copytree(
        src,
        dst,
        dirs_exist_ok=True,
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo", ".DS_Store"),
    )
    print(f"  [ok] {src.name} -> {dst}")


def _resolve_node() -> str | None:
    if os.name == "nt":
        return shutil.which("node.exe") or shutil.which("node")
    return shutil.which("node")


def install_hyperframes_skills(
    target_override: Path | None = None,
    dry_run: bool = False,
) -> None:
    if target_override is not None:
        print(
            f"[skip] --target ({target_override}) specified: skipping global 'hyperframes skills' "
            "to avoid unexpectedly mutating ~/.gemini/config/skills/."
        )
        return
    hf_cli = REPO_ROOT / "backend" / "node_modules" / "hyperframes" / "bin" / "hyperframes.mjs"
    if not hf_cli.is_file():
        print(f"[skip] HyperFrames CLI not found at {hf_cli}; run 'npm --prefix backend install' first.")
        return
    node_exe = _resolve_node()
    if not node_exe:
        print("[skip] node not found on PATH; install Node.js 20+ to sync official HyperFrames skills.")
        return
    cmd = [node_exe, str(hf_cli), "skills"]
    if dry_run:
        print(f"[dry-run] Would run: {' '.join(cmd)}")
        return
    print("[hyperframes] Syncing official HyperFrames skills...")
    env = os.environ.copy()
    env.pop("HYPERFRAMES_SKIP_SKILLS", None)
    res = subprocess.run(cmd, cwd=str(REPO_ROOT / "backend"), env=env, check=False)
    if res.returncode != 0:
        print(f"[warn] hyperframes skills exited with code {res.returncode}")
    else:
        print("  [ok] synced official HyperFrames skills.")


def _resolve_npx() -> str | None:
    if os.name == "nt":
        return shutil.which("npx.cmd") or shutil.which("npx")
    return shutil.which("npx")


def _find_existing_remotion_skill(claude: bool = False) -> Path | None:
    candidates = [
        Path.home() / ".gemini" / "config" / "skills" / "remotion-best-practices" / "SKILL.md",
        Path.home() / ".agents" / "skills" / "remotion-best-practices" / "SKILL.md",
    ]
    if claude:
        candidates.append(Path.home() / ".claude" / "skills" / "remotion-best-practices" / "SKILL.md")
    return next((p for p in candidates if p.is_file()), None)


def install_remotion_skills(
    claude: bool = False,
    workspace: bool = False,
    target_override: Path | None = None,
    dry_run: bool = False,
) -> None:
    if target_override is not None:
        existing = _find_existing_remotion_skill(claude=claude)
        dst = target_override / "remotion-best-practices"
        if existing:
            print(f"[remotion] Mirroring local remotion-best-practices into --target ({target_override})...")
            copy_skill_tree(existing.parent, dst, dry_run=dry_run)
            if workspace:
                ws_dst = REPO_ROOT / ".agents" / "skills" / "remotion-best-practices"
                copy_skill_tree(existing.parent, ws_dst, dry_run=dry_run)
            return

        npx_exe = _resolve_npx()
        if not npx_exe:
            print("[skip] npx not found on PATH; install Node.js 20+ to fetch remotion-best-practices.")
            return
        if dry_run:
            print(
                f"[dry-run] Would fetch remotion-best-practices into temp staging and copy -> {dst} "
                "(without mutating ~/.gemini/config/skills/)"
            )
            return
        print(f"[remotion] Fetching remotion-best-practices into --target ({target_override})...")
        with tempfile.TemporaryDirectory(prefix="ac_remotion_skill_") as tmp_dir:
            tmp_cmd = [
                npx_exe,
                "-y",
                "skills@latest",
                "add",
                "remotion-dev/skills",
                "--skill",
                "remotion-best-practices",
                "-y",
                "--copy",
            ]
            res = subprocess.run(tmp_cmd, cwd=tmp_dir, check=False)
            if res.returncode != 0:
                print(f"[warn] skills@latest exited with code {res.returncode}; remotion-best-practices not installed.")
                return
            staged = next(Path(tmp_dir).rglob("remotion-best-practices/SKILL.md"), None)
            if staged and staged.is_file():
                copy_skill_tree(staged.parent, dst, dry_run=False)
                if workspace:
                    ws_dst = REPO_ROOT / ".agents" / "skills" / "remotion-best-practices"
                    copy_skill_tree(staged.parent, ws_dst, dry_run=False)
            else:
                print("  [warn] remotion-best-practices/SKILL.md not found in staged output.")
        return

    npx_exe = _resolve_npx()
    if not npx_exe:
        print("[skip] npx not found on PATH; install Node.js 20+ to sync remotion-best-practices.")
        return

    cmd = [
        npx_exe,
        "-y",
        "skills@latest",
        "add",
        "remotion-dev/skills",
        "--skill",
        "remotion-best-practices",
        "-a",
        "antigravity",
    ]
    if claude:
        cmd.extend(["-a", "claude-code"])
    cmd.extend(["-g", "-y"])
    if os.name == "nt" or workspace:
        cmd.append("--copy")

    if dry_run:
        print(f"[dry-run] Would run: {' '.join(cmd)}")
        if workspace:
            print(
                f"[dry-run] Would mirror remotion-best-practices -> "
                f"{REPO_ROOT / '.agents' / 'skills' / 'remotion-best-practices'}"
            )
        return

    print("[remotion] Syncing upstream remotion-best-practices skill...")
    res = subprocess.run(cmd, cwd=str(REPO_ROOT), check=False)
    if res.returncode != 0:
        print(f"[warn] skills@latest exited with code {res.returncode}; skipping verification.")
        return

    found_skill_md = _find_existing_remotion_skill(claude=claude)
    if found_skill_md:
        print(f"  [ok] verified upstream skill: {found_skill_md}")
        if workspace:
            ws_dst = REPO_ROOT / ".agents" / "skills" / "remotion-best-practices"
            copy_skill_tree(found_skill_md.parent, ws_dst, dry_run=False)
    else:
        print(
            "  [warn] remotion-best-practices/SKILL.md was not found in expected global roots "
            "after sync. Check npx/network output above."
        )


def _resolve_backend_python() -> Path:
    if os.name == "nt":
        venv_py = REPO_ROOT / "backend" / "venv" / "Scripts" / "python.exe"
    else:
        venv_py = REPO_ROOT / "backend" / "venv" / "bin" / "python"
    return venv_py if venv_py.is_file() else Path(sys.executable)


def setup_remotion_sidecar(preset: str = "full", dry_run: bool = False) -> None:
    renderer_py = REPO_ROOT / "backend" / "remotion_renderer.py"
    py_bin = _resolve_backend_python()
    cmd = [str(py_bin), str(renderer_py), "--bootstrap", "--preset", preset]
    if dry_run:
        print(f"[dry-run] Would run: {' '.join(cmd)}")
        return
    if not renderer_py.is_file():
        print(f"[skip] Remotion sidecar bootstrapper not found at {renderer_py}.")
        return
    print(f"[remotion-sidecar] Bootstrapping shared Remotion sidecar (preset={preset})...")
    res = subprocess.run(cmd, cwd=str(REPO_ROOT), check=False)
    if res.returncode != 0:
        raise SystemExit(f"Remotion sidecar bootstrap failed with exit code {res.returncode}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Install AutoCaption Agent Skills globally or into the workspace.")
    parser.add_argument("--target", type=Path, help="Override destination skills directory.")
    parser.add_argument("--claude", action="store_true", help="Also install into ~/.claude/skills")
    parser.add_argument("--agents", action="store_true", help="Also install into ~/.agents/skills")
    parser.add_argument("--workspace", action="store_true", help="Also install into <repo>/.agents/skills")
    parser.add_argument("--with-hyperframes", action="store_true", help="Also sync official HyperFrames skills via Node CLI")
    parser.add_argument(
        "--with-remotion",
        action="store_true",
        help="Install opt-in autocaption-remotion-studio skill and sync upstream remotion-best-practices",
    )
    parser.add_argument(
        "--setup-remotion-sidecar",
        action="store_true",
        help="Bootstrap the shared Remotion sidecar outside OneDrive via backend/remotion_renderer.py",
    )
    parser.add_argument(
        "--remotion-preset",
        choices=("lean", "full"),
        default="full",
        help="Shared Remotion sidecar package preset (default: full, includes 3D R3F + Lottie)",
    )
    parser.add_argument("--dry-run", action="store_true", help="Show planned skill installations without writing files")
    ns = parser.parse_args()

    if not BUNDLED_SKILLS_DIR.is_dir():
        raise SystemExit(f"Bundled skills directory not found: {BUNDLED_SKILLS_DIR}")

    all_skill_dirs = sorted(p for p in BUNDLED_SKILLS_DIR.iterdir() if p.is_dir() and (p / "SKILL.md").is_file())
    if not all_skill_dirs:
        raise SystemExit(f"No valid skills (SKILL.md) found under {BUNDLED_SKILLS_DIR}")

    skill_dirs = [p for p in all_skill_dirs if p.name not in OPTIONAL_SKILLS or ns.with_remotion]
    skipped_optional = [p.name for p in all_skill_dirs if p.name in OPTIONAL_SKILLS and not ns.with_remotion]

    target_override: Path | None = ns.target.expanduser().resolve() if ns.target else None
    targets: list[Path] = []
    if target_override is not None:
        targets.append(target_override)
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
            if _path_exists_or_link(legacy_dst):
                if ns.dry_run:
                    print(f"  [dry-run] remove superseded skill: {legacy_dst}")
                elif safe_rmtree(legacy_dst):
                    print(f"  [cleanup] removed superseded skill: {legacy_dst}")
                else:
                    print(f"  [warn] could not remove locked legacy folder (safe to delete manually): {legacy_dst}")
        for skill_dir in skill_dirs:
            copy_skill_tree(skill_dir, target_root / skill_dir.name, dry_run=ns.dry_run)

    if skipped_optional:
        print(
            f"\n[skip] Optional skill(s) skipped by default: {', '.join(skipped_optional)} "
            "(pass --with-remotion to install)"
        )

    if ns.with_hyperframes:
        print()
        install_hyperframes_skills(target_override=target_override, dry_run=ns.dry_run)

    if ns.with_remotion:
        print()
        install_remotion_skills(
            claude=ns.claude,
            workspace=ns.workspace,
            target_override=target_override,
            dry_run=ns.dry_run,
        )

    if ns.setup_remotion_sidecar:
        print()
        setup_remotion_sidecar(preset=ns.remotion_preset, dry_run=ns.dry_run)

    print("\nDone! Optional environment variables:")
    print(f"  AUTOCAPTION_REPO={REPO_ROOT}")
    print("  AUTOCAPTION_REMOTION_DIR=<optional: override shared Remotion sidecar directory>")
    print("  GEMINI_API_KEY=<optional: for Gemini 2.5 TTS narration>")
    print("  ELEVENLABS_API_KEY=<optional: for custom ElevenLabs voiceover>")


if __name__ == "__main__":
    main()
