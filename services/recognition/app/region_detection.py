"""Conservative geometry candidates, not semantic recognition or a confidence score."""

import math

import cv2
import numpy as np

ALGORITHM_VERSION = "geometry-v1"
MAX_COMPONENTS = 2000


def detect_regions(image):
    width, height = image.size
    scale = min(1.0, 1400 / max(width, height))
    gray = cv2.cvtColor(np.asarray(image.resize((max(1, round(width * scale)), max(1, round(height * scale))))), cv2.COLOR_RGB2GRAY)
    if gray.size < 16:
        return []
    _, ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    if np.count_nonzero(ink) > ink.size * 0.35:
        return []
    count, _, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    if count - 1 > MAX_COMPONENTS:
        return []
    boxes = [(int(x), int(y), int(w), int(h)) for x, y, w, h, area in stats[1:] if area >= 3 and w >= 1 and h >= 2]
    if not boxes:
        return []
    typical = float(np.median([h for _, _, w, h in boxes if h >= 4 and w < h * 4])) if any(h >= 4 and w < h * 4 for _, _, w, h in boxes) else 12.0
    typical = max(4.0, min(80.0, typical))
    parent = list(range(len(boxes)))

    def root(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    for i, (x, y, w, h) in enumerate(boxes):
        for j in range(i):
            a, b, c, d = boxes[j]
            dx = max(0, max(x, a) - min(x + w, a + c))
            dy = max(0, max(y, b) - min(y + h, b + d))
            overlap_x = min(x + w, a + c) - max(x, a)
            overlap_y = min(y + h, b + d) - max(y, b)
            same_line = overlap_y >= min(h, d) * 0.25 and dx <= typical * 1.25
            stacked = overlap_x >= min(w, c) * 0.3 and dy <= typical * 0.8
            script = min(h, d) < typical * 0.8 and dx <= typical * 0.5 and abs((y + h / 2) - (b + d / 2)) <= max(typical, h, d) * 1.15
            if same_line or stacked or script:
                parent[root(i)] = root(j)
    groups = {}
    for i, (x, y, w, h) in enumerate(boxes):
        key = root(i)
        if key not in groups:
            groups[key] = [x, y, x + w, y + h]
        else:
            group = groups[key]
            group[:] = [min(group[0], x), min(group[1], y), max(group[2], x + w), max(group[3], y + h)]
    useful = [box for box in groups.values() if (box[2] - box[0]) >= typical and (box[3] - box[1]) >= typical * 0.5]
    if len(useful) > 20:
        return []
    result = []
    for x1, y1, x2, y2 in sorted(useful, key=lambda box: (round(box[1] / max(1, typical)), box[0])):
        padding = max(2, round(typical * 0.15))
        left = max(0, math.floor((x1 - padding) / scale))
        top = max(0, math.floor((y1 - padding) / scale))
        right = min(width, math.ceil((x2 + padding) / scale))
        bottom = min(height, math.ceil((y2 + padding) / scale))
        result.append({"x": left, "y": top, "width": right - left, "height": bottom - top})
    return result
