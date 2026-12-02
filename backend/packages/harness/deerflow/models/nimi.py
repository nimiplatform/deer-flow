"""LangChain chat turns for a verified DeerFlow user linked to the supervised Nimi Host."""

import asyncio
import concurrent.futures
import json
import threading
import uuid
from collections.abc import Callable
from typing import Any, TextIO

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatGenerationChunk, ChatResult
from langchain_core.utils.function_calling import convert_to_openai_tool

from deerflow.runtime.user_context import get_authenticated_user_id

_output: TextIO | None = None
_pending: dict[str, concurrent.futures.Future] = {}
_deltas: dict[str, Callable[[str], None]] = {}
_lock = threading.Lock()


def attach_host(stream: TextIO, replies: TextIO, on_disconnect: Callable[[], None]) -> None:
    global _output
    if _output is not None:
        raise RuntimeError("The DeerFlow Host is already attached")
    _output = stream
    threading.Thread(
        target=_read_host, args=(replies, on_disconnect), daemon=True, name="deerflow-nimi-replies"
    ).start()


def _read_host(replies: TextIO, on_disconnect: Callable[[], None]) -> None:
    global _output
    try:
        for line in replies:
            reply = json.loads(line)
            with _lock:
                if "delta" in reply:
                    receive = _deltas.get(reply["id"])
                    if receive is not None:
                        receive(reply["delta"])
                    continue
                _deltas.pop(reply["id"], None)
                future = _pending.pop(reply["id"], None)
                if future is not None:
                    if "error" in reply:
                        future.set_exception(RuntimeError(reply["error"]))
                    else:
                        future.set_result(reply["result"])
    finally:
        with _lock:
            _output = None
            for future in _pending.values():
                future.set_exception(RuntimeError("The Nimi Host disconnected"))
            _pending.clear()
            _deltas.clear()
        on_disconnect()


def _messages(messages: list[BaseMessage]) -> list[dict]:
    result = []
    for message in messages:
        if isinstance(message, ToolMessage):
            if not result or result[-1]["role"] != "assistant":
                raise ValueError("Tool output has no preceding assistant turn")
            result[-1].setdefault("turnItems", []).append(
                {
                    "type": "tool-result",
                    "toolResult": {
                        "toolCallId": message.tool_call_id,
                        "toolName": message.name or "",
                        "result": message.content,
                        "isError": message.status == "error",
                    },
                }
            )
            continue
        role = {"system": "system", "human": "user", "ai": "assistant"}.get(message.type)
        if role is None:
            raise ValueError(f"Unsupported DeerFlow message role: {message.type}")
        if isinstance(message.content, str):
            item = {"role": role, "text": message.content}
        else:
            parts = []
            for block in message.content:
                if isinstance(block, str):
                    parts.append({"type": "text", "text": block})
                elif block.get("type") == "text":
                    parts.append({"type": "text", "text": block["text"]})
                elif block.get("type") == "image_url":
                    image = block["image_url"]
                    parts.append({"type": "image-url", "url": image if isinstance(image, str) else image["url"]})
                else:
                    raise ValueError("This attachment type needs a Nimi artifact input")
            item = {"role": role, "text": "", "parts": parts}
        if isinstance(message, AIMessage):
            outputs = message.additional_kwargs.get("nimi_output_items")
            if outputs:
                item = {"role": role, "text": "", "turnItems": [{"type": "output", "output": out} for out in outputs]}
            elif message.tool_calls:
                prefix = [{"type": "output", "output": {"type": "text", "text": item["text"]}}] if item["text"] else []
                item = {"role": "assistant", "text": ""}
                item["turnItems"] = prefix + [
                    {
                        "type": "output",
                        "output": {
                            "type": "tool-call",
                            "toolCall": {
                                "id": tool["id"],
                                "name": tool["name"],
                                "arguments": tool["args"],
                            },
                        },
                    }
                    for tool in message.tool_calls
                ]
        result.append(item)
    return result


def submit_host(operation: str, request: dict, on_delta: Callable[[str], None] | None = None):
    owner = get_authenticated_user_id()
    if not owner:
        raise PermissionError("Sign in with the linked DeerFlow account to use Nimi")
    request_id = str(uuid.uuid4())
    future = concurrent.futures.Future()
    with _lock:
        if _output is None:
            raise RuntimeError("Open DeerFlow in Nimi Home to use the linked model")
        _pending[request_id] = future
        if on_delta is not None:
            _deltas[request_id] = on_delta
        try:
            _output.write(
                json.dumps(
                    {"id": request_id, "userId": owner, "operation": operation, "input": request}, ensure_ascii=False
                )
                + "\n"
            )
            _output.flush()
        except BaseException:
            _pending.pop(request_id, None)
            _deltas.pop(request_id, None)
            raise
    return request_id, future


def cancel_host(request_id: str) -> None:
    with _lock:
        _deltas.pop(request_id, None)
        if _pending.pop(request_id, None) is not None and _output is not None:
            _output.write(json.dumps({"cancel": request_id}) + "\n")
            _output.flush()


async def submit_without_blocking(submit, *args):
    # A large recording can fill the pipe. Finish the write off the Gateway
    # loop, including when cancellation races receipt of the request ID.
    task = asyncio.create_task(asyncio.to_thread(submit, *args))
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        request_id, _ = await task
        await asyncio.to_thread(cancel_host, request_id)
        raise


async def wait_for_host(request_id: str, future: concurrent.futures.Future):
    try:
        return await asyncio.shield(asyncio.wrap_future(future))
    except asyncio.CancelledError:
        await asyncio.to_thread(cancel_host, request_id)
        raise


async def request_host(operation: str, request: dict):
    return await wait_for_host(*await submit_without_blocking(submit_host, operation, request))


class NimiChatModel(BaseChatModel):
    model: str
    temperature: float | None = None
    max_tokens: int | None = None

    @property
    def _llm_type(self) -> str:
        return "nimi"

    def bind_tools(self, tools, *, tool_choice=None, **kwargs):
        functions = [convert_to_openai_tool(tool)["function"] for tool in tools]
        kwargs["tools"] = [
            {
                "type": "function",
                "name": fn["name"],
                "description": fn.get("description", ""),
                "inputSchema": fn["parameters"],
            }
            for fn in functions
        ]
        if tool_choice is not None:
            if isinstance(tool_choice, dict):
                tool_choice = {"type": "tool", "name": tool_choice["function"]["name"]}
            elif tool_choice in ("auto", "none", "required", "any"):
                tool_choice = "required" if tool_choice == "any" else tool_choice
            else:
                tool_choice = {"type": "tool", "name": tool_choice}
            kwargs["toolChoice"] = tool_choice
        return self.bind(**kwargs)

    def _submit(self, messages, stop, kwargs, on_delta=None):
        request = {"messages": _messages(messages)}
        for key, value in (
            ("tools", kwargs.get("tools")),
            ("toolChoice", kwargs.get("toolChoice")),
            ("stop", stop),
            ("temperature", self.temperature),
            ("maxTokens", self.max_tokens),
        ):
            if value is not None:
                request[key] = value
        return submit_host("stream" if on_delta is not None else "turn", request, on_delta)

    @staticmethod
    def _result(output: dict) -> ChatResult:
        if output["finishReason"] not in ("stop", "tool-calls", "length"):
            raise RuntimeError("The model did not complete the turn")
        items = output["items"]
        calls = [it["toolCall"] for it in items if it["type"] == "tool-call"]
        usage = output.get("usage") or {}
        usage_metadata = None
        if all(isinstance(usage.get(key), int) for key in ("promptTokens", "completionTokens", "totalTokens")):
            usage_metadata = {
                "input_tokens": usage["promptTokens"],
                "output_tokens": usage["completionTokens"],
                "total_tokens": usage["totalTokens"],
            }
        message = AIMessage(
            usage_metadata=usage_metadata,
            content="".join(it["text"] for it in items if it["type"] == "text"),
            additional_kwargs={"nimi_output_items": items},
            tool_calls=[{"name": tc["name"], "id": tc["id"], "args": tc["arguments"]} for tc in calls],
            response_metadata={"finish_reason": output["finishReason"]},
        )
        return ChatResult(generations=[ChatGeneration(message=message)])

    def _generate(self, messages, stop=None, run_manager=None, **kwargs: Any):
        _, future = self._submit(messages, stop, kwargs)
        return self._result(future.result())

    async def _agenerate(self, messages, stop=None, run_manager=None, **kwargs: Any):
        return self._result(await wait_for_host(*await submit_without_blocking(self._submit, messages, stop, kwargs)))

    async def _astream(self, messages, stop=None, run_manager=None, **kwargs):
        loop = asyncio.get_running_loop()
        queue = asyncio.Queue()
        request_id, future = await submit_without_blocking(
            self._submit, messages, stop, kwargs, lambda text: loop.call_soon_threadsafe(queue.put_nowait, text)
        )
        future.add_done_callback(lambda done: loop.call_soon_threadsafe(queue.put_nowait, None))
        try:
            while (delta := await queue.get()) is not None:
                yield ChatGenerationChunk(message=AIMessageChunk(content=delta))
            message = self._result(future.result()).generations[0].message
            yield ChatGenerationChunk(
                message=AIMessageChunk(
                    content="",
                    additional_kwargs=message.additional_kwargs,
                    usage_metadata=message.usage_metadata,
                    response_metadata=message.response_metadata,
                    chunk_position="last",
                    tool_call_chunks=[
                        {
                            "index": i,
                            "id": call["id"],
                            "name": call["name"],
                            "args": json.dumps(call["args"], ensure_ascii=False),
                        }
                        for i, call in enumerate(message.tool_calls)
                    ],
                )
            )
        finally:
            await asyncio.to_thread(cancel_host, request_id)
