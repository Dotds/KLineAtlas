"""ASGI 入口：uvicorn atlas_service.main:app。"""
from .app import create_app
from .config import Config

app = create_app(Config.from_env())
