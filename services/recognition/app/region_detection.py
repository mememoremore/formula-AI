"""Use the same geometric formula grouping as the local miniapp backend."""
import numpy as np
from .formula_layout import formula_regions

ALGORITHM_VERSION = "miniapp-layout-v2"

def detect_regions(image):
    boxes = formula_regions(np.asarray(image.convert('RGB'))[:, :, ::-1].copy())
    if len(boxes) > 20:
        raise ValueError("请把图片分成几张后重试")
    return [{"x": x1, "y": y1, "width": x2-x1, "height": y2-y1}
            for x1,y1,x2,y2 in boxes]
