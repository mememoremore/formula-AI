"""Main checkout's geometry-only service. It does not load a recognition model."""
import hmac
import re
import threading
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from .body_limit import BodyLimitMiddleware, BodyTooLarge
from .engine import decode_image, InvalidImage
from .region_detection import detect_regions, ALGORITHM_VERSION
from .settings import Settings, MAX_IMAGE_BYTES

settings = Settings.from_env()
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(BodyLimitMiddleware, max_bytes=MAX_IMAGE_BYTES + 64 * 1024)
lock = threading.Lock()

@app.exception_handler(BodyTooLarge)
async def body_too_large(_request, _error):
    return JSONResponse(status_code=413, content={'detail':'图片超出大小限制'})

def authorize(authorization: str | None = Header(default=None)):
    if not hmac.compare_digest((authorization or '').encode(), ('Bearer '+settings.api_key).encode()):
        raise HTTPException(401, '检测服务凭据无效')

@app.get('/ready')
def ready():
    return {'ready': True, 'algorithmVersion': ALGORITHM_VERSION}

@app.post('/detect-regions', dependencies=[Depends(authorize)])
async def detect(image: UploadFile = File(), x_request_id: str = Header(default='')):
    try:
        if not re.fullmatch(r'[a-zA-Z0-9._:-]{1,100}', x_request_id):
            raise HTTPException(422, '请求编号无效')
        if image.content_type not in {'image/jpeg', 'image/png'}:
            raise HTTPException(415, '仅支持 JPEG 或 PNG')
        content = await image.read(MAX_IMAGE_BYTES + 1)
        if not content or len(content) > MAX_IMAGE_BYTES:
            raise HTTPException(413, '图片为空或过大')
        def run():
            if not lock.acquire(blocking=False):
                raise HTTPException(503, '检测繁忙，请稍后重试')
            try:
                with decode_image(content, flatten_transparency=True) as source:
                    return {'requestId':x_request_id,'width':source.width,'height':source.height,
                            'regions':detect_regions(source),'algorithmVersion':ALGORITHM_VERSION}
            finally:
                lock.release()
        return await run_in_threadpool(run)
    except (ValueError, InvalidImage) as error:
        raise HTTPException(422, str(error)) from error
    finally:
        await image.close()
