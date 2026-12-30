"""FastAPI server used by the Next.js frontend. `uvicorn docurag.api:app` runs it."""

from .server import app

__all__ = ["app"]
