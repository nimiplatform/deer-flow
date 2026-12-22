"""Run the existing DeerFlow Gateway as a Desktop-owned, loopback-only process."""

import asyncio
import json
import os
import socket
import sys
from pathlib import Path

import uvicorn
import yaml


def main() -> None:
    # Keep the protocol on its inherited pipe. Libraries may write diagnostics to stdout.
    protocol = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8", newline="\n", buffering=1)
    replies = os.fdopen(os.dup(sys.stdin.fileno()), "r", encoding="utf-8")
    with open(os.devnull, "rb") as empty:
        os.dup2(empty.fileno(), sys.stdin.fileno())
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    sys.stdout = sys.stderr
    from deerflow.models.nimi import attach_host

    root = Path(os.environ["DEER_FLOW_PROJECT_ROOT"])
    home = Path(os.environ["DEER_FLOW_HOME"])
    home.mkdir(parents=True, exist_ok=True)
    config_path = Path(os.environ["DEER_FLOW_CONFIG_PATH"])
    if not config_path.exists():
        example = yaml.safe_load((root / "config.example.yaml").read_text(encoding="utf-8"))
        config = {
            "config_version": example["config_version"],
            "sandbox": example["sandbox"],
            "tool_groups": example["tool_groups"],
            "tools": example["tools"],
            "database": {"backend": "sqlite", "sqlite_dir": str(home / "data")},
        }
        with config_path.open("x", encoding="utf-8") as file:
            yaml.safe_dump(config, file)
    backend_root = str(Path(__file__).resolve().parent.parent)
    if backend_root not in sys.path:
        sys.path.insert(0, backend_root)
    from app.gateway.app import app

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()

        async def serve():
            server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False))
            loop = asyncio.get_running_loop()
            attach_host(protocol, replies, lambda: loop.call_soon_threadsafe(setattr, server, "should_exit", True))
            task = asyncio.create_task(server.serve(sockets=[listener]))
            while not server.started and not task.done():
                await asyncio.sleep(0.05)
            if server.started:
                protocol.write(json.dumps({"ready": listener.getsockname()[1]}) + "\n")
                protocol.flush()
            await task

        asyncio.run(serve())


if __name__ == "__main__":
    main()
