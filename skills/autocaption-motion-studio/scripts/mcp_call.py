"""
Generalized AutoCaption v6 MCP stdio client helper.
Works standalone even when a host IDE's long-running MCP server process is stale.
Usage:
  python mcp_call.py [--repo <path>] <tool_name> [json_args | @file.json | -]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from typing import Any, Dict

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

def _detect_default_repo() -> str:
    env_repo = os.environ.get("AUTOCAPTION_REPO", "").strip()
    if env_repo and os.path.isfile(os.path.join(env_repo, "backend", "mcp_server.py")):
        return env_repo
    for anchor in (os.getcwd(), os.path.dirname(os.path.abspath(__file__))):
        cur = os.path.abspath(anchor)
        for _ in range(8):
            if os.path.isfile(os.path.join(cur, "backend", "mcp_server.py")):
                return cur
            parent = os.path.dirname(cur)
            if parent == cur:
                break
            cur = parent
    return os.getcwd()


DEFAULT_REPO = _detect_default_repo()


async def call_tool(repo: str, tool_name: str, args: Dict[str, Any]) -> Any:
    if os.name == "nt":
        backend_py = os.path.join(repo, "backend", "venv", "Scripts", "python.exe")
    else:
        backend_py = os.path.join(repo, "backend", "venv", "bin", "python")
    if not os.path.isfile(backend_py):
        backend_py = sys.executable
    mcp_server = os.path.join(repo, "backend", "mcp_server.py")

    params = StdioServerParameters(
        command=backend_py,
        args=[mcp_server],
        cwd=repo,
        env={**os.environ, "AUTOCAPTION_MCP_MODE": "1"},
    )
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            res = await session.call_tool(tool_name, args)
            texts = [getattr(c, "text", "") for c in res.content if getattr(c, "text", None) is not None]
            raw = "\n".join(texts).strip()
            if getattr(res, "is_error", getattr(res, "isError", False)):
                raise RuntimeError(f"MCP tool '{tool_name}' failed: {raw}")
            try:
                return json.loads(raw)
            except Exception:
                return {"raw_text": raw}


def main() -> None:
    parser = argparse.ArgumentParser(description="Call AutoCaption MCP tool over stdio.")
    parser.add_argument("--repo", default=os.environ.get("AUTOCAPTION_REPO", DEFAULT_REPO))
    parser.add_argument("tool_name")
    parser.add_argument("args_spec", nargs="?", default="{}")
    ns = parser.parse_args()

    raw_args = ns.args_spec
    if raw_args == "-":
        raw_args = sys.stdin.read()
    elif raw_args.startswith("@"):
        with open(raw_args[1:], "r", encoding="utf-8") as f:
            raw_args = f.read()

    args = json.loads(raw_args or "{}")
    out = asyncio.run(call_tool(ns.repo, ns.tool_name, args))
    print(json.dumps(out, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
