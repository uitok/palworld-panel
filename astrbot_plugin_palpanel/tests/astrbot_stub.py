"""Minimal stand-ins so main.py can be imported without the AstrBot runtime.

The real framework is not installable in a unit-test context, so the handful of
symbols main.py imports are replaced with inert equivalents. Decorators return
the function unchanged and the logger swallows output.
"""
from __future__ import annotations

import sys
import types
from importlib.util import find_spec
from pathlib import Path


class _Stub:
    def __init__(self, context=None, *_args, **_kwargs):
        self.context = context


class _Logger:
    def _noop(self, *_args, **_kwargs):
        return None

    debug = info = warning = error = exception = critical = _noop


def _passthrough(*_args, **_kwargs):
    def decorate(target):
        return target
    return decorate


class _Filter:
    command = staticmethod(_passthrough)
    on_astrbot_loaded = staticmethod(_passthrough)


class _MessageChain:
    def __init__(self):
        self.text = ""

    def message(self, text):
        self.text = text
        return self


def install() -> None:
    """Register the fake ``astrbot`` modules unless the real package is present."""
    try:
        real = find_spec("astrbot") is not None
    except (ImportError, ValueError):
        real = False
    if real:
        return

    api = types.ModuleType("astrbot.api")
    api.AstrBotConfig = dict
    api.logger = _Logger()
    api_event = types.ModuleType("astrbot.api.event")
    api_event.AstrMessageEvent = object
    api_event.filter = _Filter()
    api_star = types.ModuleType("astrbot.api.star")
    api_star.Context = _Stub
    api_star.Star = _Stub
    result = types.ModuleType("astrbot.core.message.message_event_result")
    result.MessageChain = _MessageChain
    paths = types.ModuleType("astrbot.core.utils.astrbot_path")
    paths.get_astrbot_data_path = lambda: "/tmp"
    for name, module in (
        ("astrbot", types.ModuleType("astrbot")),
        ("astrbot.api", api),
        ("astrbot.api.event", api_event),
        ("astrbot.api.star", api_star),
        ("astrbot.core", types.ModuleType("astrbot.core")),
        ("astrbot.core.message", types.ModuleType("astrbot.core.message")),
        ("astrbot.core.message.message_event_result", result),
        ("astrbot.core.utils", types.ModuleType("astrbot.core.utils")),
        ("astrbot.core.utils.astrbot_path", paths),
    ):
        sys.modules.setdefault(name, module)
