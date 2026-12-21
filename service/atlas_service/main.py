"""ASGI 入口：uvicorn atlas_service.main:app。"""
from .app import create_app
from .config import Config
from .runtime import configure_logging

configure_logging()
app = create_app(Config.from_env())
