"""Produce media in the calling DeerFlow thread using its linked Nimi account."""

import asyncio
import base64
import importlib.util
import mimetypes
import os
import tempfile
import wave
from io import BytesIO
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

from langchain.tools import tool
from pydantic import BaseModel

from deerflow.models.nimi import request_host
from deerflow.sandbox.tools import (
    ensure_sandbox_initialized_async,
    ensure_thread_directories_exist,
    get_thread_data,
    is_local_sandbox,
    resolve_and_validate_user_data_path,
)
from deerflow.tools.types import Runtime


async def _workspace_files(runtime: Runtime):
    sandbox = await ensure_sandbox_initialized_async(runtime)
    await asyncio.to_thread(ensure_thread_directories_exist, runtime)
    thread = get_thread_data(runtime)

    def sandbox_path(virtual: str) -> str:
        if not virtual.startswith("/mnt/user-data/") or ".." in Path(virtual).parts:
            raise ValueError("Use a file from this conversation")
        if is_local_sandbox(runtime):
            # The provider consumes virtual paths. Validate containment before
            # crossing into the provider without passing its physical host path.
            try:
                resolve_and_validate_user_data_path(virtual, thread)
            except (OSError, ValueError) as exc:
                raise ValueError("File is outside the active conversation") from exc
        return virtual

    return sandbox, sandbox_path


@tool("create_media")
async def create_media(
    runtime: Runtime,
    kind: Literal["image", "video", "music", "speech"],
    prompt: str,
    reference_images: list[str] | None = None,
    lyrics: str = "",
    instrumental: bool | None = None,
    seconds: int | None = None,
    aspect_ratio: str = "",
    size: str = "",
    language: str = "",
    voice: str = "",
) -> str:
    """Generate artwork, video, music or narration with the user's linked Nimi models. Reference images must be thread file paths under /mnt/user-data. For speech, supply the exact words to narrate. Returns saved output paths to present to the user."""
    sandbox, sandbox_path = await _workspace_files(runtime)
    images = []
    for virtual in reference_images or []:
        mime = mimetypes.guess_type(virtual)[0]
        if mime not in {"image/jpeg", "image/gif", "image/webp", "image/png"}:
            raise ValueError("Use a PNG, JPEG, GIF or WebP reference image")
        data = await asyncio.to_thread(sandbox.download_file, sandbox_path(virtual))
        images.append({"mime": mime, "data": base64.b64encode(data).decode("ascii")})
    payload = {
        k: v
        for k, v in {
            "kind": kind,
            "prompt": prompt,
            "images": images,
            "lyrics": lyrics,
            "instrumental": instrumental,
            "seconds": seconds,
            "aspectRatio": aspect_ratio,
            "size": size,
            "language": language,
            "voice": voice,
        }.items()
        if v is not None
    }
    result = await request_host("media", payload)
    files = []
    staged = [(record, Path(os.environ["DEER_FLOW_NIMI_TRANSFERS"]) / str(UUID(record["filename"]))) for record in result["files"]]
    try:
        for record, source in staged:
            suffix = mimetypes.guess_extension(record["mime"])
            if not suffix:
                raise ValueError(f"Unsupported output MIME type: {record['mime']}")
            virtual = f"/mnt/user-data/outputs/{kind}-{source.name}{suffix}"
            await asyncio.to_thread(sandbox.update_file, sandbox_path(virtual), await asyncio.to_thread(source.read_bytes))
            files.append(virtual)
    finally:
        for _, source in staged:
            source.unlink(missing_ok=True)
    return "\n".join(files)


class PodcastLine(BaseModel):
    speaker: str
    text: str
    voice: str = ""


def _mix_recordings(recordings: list[tuple[str, bytes]]) -> tuple[str, bytes]:
    types = {mime.partition(";")[0] for mime, _ in recordings}
    if types == {"audio/mpeg"}:
        return ".mp3", b"".join(data for _, data in recordings)
    if not types or not types <= {"audio/wav", "audio/x-wav", "audio/wave"}:
        raise ValueError("Select a Nimi speech configuration that produces MP3 or PCM WAV for every speaker")
    out = BytesIO()
    format_key = None
    with wave.open(out, "wb") as target:
        for _, raw in recordings:
            with wave.open(BytesIO(raw), "rb") as part:
                current = (part.getnchannels(), part.getsampwidth(), part.getframerate())
                if format_key is None:
                    format_key = current
                    target.setparams(part.getparams())
                elif format_key != current:
                    raise ValueError("The recorded speakers require a common PCM format")
                target.writeframes(part.readframes(part.getnframes()))
    return ".wav", out.getvalue()


@tool("create_podcast")
async def create_podcast(runtime: Runtime, title: str, lines: list[PodcastLine], language: str = "") -> str:
    """Produce a complete podcast episode with its Markdown transcript. Provide ordered speaker names and utterances. A voice may be a user-selected Nimi preset; an empty voice uses the configured voice."""
    if not lines or any(not line.text.strip() for line in lines):
        raise ValueError("Each speaker needs a nonempty utterance")
    sandbox, sandbox_path = await _workspace_files(runtime)
    recordings = []
    for line in lines:
        result = await request_host("media", {"kind": "speech", "prompt": line.text, "voice": line.voice, "language": language})
        staged = [(file["mime"], Path(os.environ["DEER_FLOW_NIMI_TRANSFERS"]) / str(UUID(file["filename"]))) for file in result["files"]]
        try:
            for mime, source in staged:
                recordings.append((mime, await asyncio.to_thread(source.read_bytes)))
        finally:
            for _, source in staged:
                source.unlink(missing_ok=True)
    suffix, audio = await asyncio.to_thread(_mix_recordings, recordings)
    base = "/mnt/user-data/outputs/podcast-" + uuid4().hex
    transcript = "\n\n".join([f"# {title}", *(f"**{line.speaker}**: {line.text}" for line in lines)])
    await asyncio.to_thread(sandbox.update_file, sandbox_path(base + suffix), audio)
    await asyncio.to_thread(sandbox.update_file, sandbox_path(base + ".md"), transcript.encode("utf-8"))
    return base + suffix + "\n" + base + ".md"


class SlideNotes(BaseModel):
    title: str = ""
    subtitle: str = ""
    key_points: list[str] = []
    speaker_notes: str = ""


class SlidePlan(BaseModel):
    aspect_ratio: Literal["16:9", "4:3"] = "16:9"
    slides: list[SlideNotes]


@tool("assemble_presentation")
async def assemble_presentation(runtime: Runtime, plan: SlidePlan, slide_images: list[str]) -> str:
    """Assemble ordered slide images already in this conversation into a PowerPoint deck. The plan can include aspect_ratio and slides with title, content and speaker notes."""
    sandbox, sandbox_path = await _workspace_files(runtime)
    if not slide_images or len(plan.slides) != len(slide_images):
        raise ValueError("Provide one plan entry for each slide image")
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        images = []
        for i, virtual in enumerate(slide_images):
            data = await asyncio.to_thread(sandbox.download_file, sandbox_path(virtual))
            image = folder / f"slide-{i}"
            await asyncio.to_thread(image.write_bytes, data)
            images.append(str(image))

        def assemble():
            # This exact assembly script ships with the application. User-installed skills cannot select the module.
            original = Path(os.environ["DEER_FLOW_PROJECT_ROOT"]) / "skills/public/ppt-generation/scripts/generate.py"
            module_spec = importlib.util.spec_from_file_location("deerflow_ppt_assembly", original)
            module = importlib.util.module_from_spec(module_spec)
            module_spec.loader.exec_module(module)
            plan_path = folder / "plan.json"
            plan_path.write_text(plan.model_dump_json(), encoding="utf-8")
            output = folder / "deck.pptx"
            module.generate_ppt(str(plan_path), images, str(output))
            return output.read_bytes()

        deck = await asyncio.to_thread(assemble)
        virtual = "/mnt/user-data/outputs/presentation-" + uuid4().hex + ".pptx"
        await asyncio.to_thread(sandbox.update_file, sandbox_path(virtual), deck)
        return virtual


@tool("list_narrators")
async def list_narrators() -> dict:
    """List the actual voice IDs available for Nimi speech and podcasts. Use these IDs for named speakers and never invent a voice identifier."""
    return await request_host("narrators", {})
