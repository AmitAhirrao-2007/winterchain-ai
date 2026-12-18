"""AWS Lambda ASGI entrypoint for the WinterChain FastAPI backend."""

from mangum import Mangum

try:
    from .main import app
except ImportError:
    from main import app

handler = Mangum(app, lifespan="off")
