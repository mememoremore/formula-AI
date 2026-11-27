import unittest
from PIL import Image, ImageDraw
from app.region_detection import detect_regions


class RegionGeometryTest(unittest.TestCase):
    def test_blank_and_dense_noise_fall_back(self):
        self.assertEqual(detect_regions(Image.new('RGB', (400, 200), 'white')), [])
        self.assertEqual(detect_regions(Image.new('RGB', (400, 200), 'black')), [])

    def test_side_by_side_and_separate_rows_stay_separate(self):
        image = Image.new('RGB', (500, 250), 'white')
        draw = ImageDraw.Draw(image)
        for left, top in [(20, 30), (300, 30), (20, 150)]:
            for x in [left, left + 22, left + 44]:
                draw.rectangle((x, top, x + 12, top + 20), fill='black')
        regions = detect_regions(image)
        self.assertEqual(len(regions), 3)
        self.assertTrue(all(r['x'] >= 0 and r['y'] >= 0 and r['x'] + r['width'] <= 500 and r['y'] + r['height'] <= 250 for r in regions))

    def test_fraction_and_superscript_are_included(self):
        image = Image.new('RGB', (300, 150), 'white')
        draw = ImageDraw.Draw(image)
        draw.rectangle((30, 25, 40, 37), fill='black')
        draw.rectangle((20, 43, 60, 45), fill='black')
        draw.rectangle((30, 51, 40, 63), fill='black')
        draw.rectangle((190, 40, 205, 62), fill='black')
        draw.rectangle((208, 25, 214, 33), fill='black')
        regions = detect_regions(image)
        self.assertEqual(len(regions), 2)
        self.assertTrue(any(r['y'] <= 25 and r['y'] + r['height'] >= 63 for r in regions))
        self.assertTrue(any(r['x'] <= 190 and r['x'] + r['width'] >= 214 for r in regions))

    def test_transparent_png_matches_white_background_preview(self):
        import io
        from app.engine import decode_image
        image = Image.new('RGBA', (200, 100), (0, 0, 0, 0))
        ImageDraw.Draw(image).rectangle((20, 20, 80, 40), fill='black')
        output = io.BytesIO()
        image.save(output, 'PNG')
        with decode_image(output.getvalue(), flatten_transparency=True) as decoded:
            self.assertEqual(len(detect_regions(decoded)), 1)

    def test_large_image_coordinates_remain_in_original_space(self):
        image = Image.new('RGB', (2800, 1000), 'white')
        ImageDraw.Draw(image).rectangle((2000, 400, 2300, 460), fill='black')
        result = detect_regions(image)
        self.assertEqual(len(result), 1)
        self.assertLessEqual(result[0]['x'], 2000)
        self.assertGreaterEqual(result[0]['x'] + result[0]['width'], 2300)

class DetectionAPITest(unittest.TestCase):
    def setUp(self):
        import io
        from pathlib import Path
        from fastapi.testclient import TestClient
        from app.main import create_app
        from app.settings import Settings
        class Predictor:
            model_version = 'fixture-detection'
            def load(self):
                pass
            def recognize(self, _image):
                return 'x=1'
        self.settings = Settings(Path('/unused'), 'fixture-private-detection-key')
        self.client = TestClient(create_app(self.settings, Predictor()))
        self.client.__enter__()
        output = io.BytesIO()
        Image.new('RGB', (100, 80), 'white').save(output, 'PNG')
        self.image = output.getvalue()

    def tearDown(self):
        self.client.__exit__(None, None, None)

    def request(self, content=None, mime='image/png', authorization=True):
        headers = {'X-Request-Id': 'fixture-detect'}
        if authorization:
            headers['Authorization'] = 'Bearer ' + self.settings.api_key
        return self.client.post('/detect-regions', headers=headers, files={'image': ('source.png', self.image if content is None else content, mime)})

    def test_authenticated_empty_candidates_and_invalid_input(self):
        result = self.request()
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()['regions'], [])
        self.assertEqual(result.json()['requestId'], 'fixture-detect')
        self.assertEqual(self.request(authorization=False).status_code, 401)
        self.assertEqual(self.request(content=b'broken').status_code, 422)
        self.assertEqual(self.request(mime='text/plain').status_code, 415)

    def test_detection_keeps_shared_compute_lock_until_thread_finishes(self):
        import threading
        from concurrent.futures import ThreadPoolExecutor
        from unittest.mock import patch
        started, release = threading.Event(), threading.Event()
        def slow(_image):
            started.set()
            release.wait(timeout=3)
            return []
        with patch('app.main.detect_regions', slow), ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(self.request)
            self.assertTrue(started.wait(timeout=2))
            try:
                self.assertEqual(self.request().status_code, 503)
                inference = self.client.post('/recognize', headers={'Authorization': 'Bearer ' + self.settings.api_key}, files={'image': ('source.png', self.image, 'image/png')}, data={'mode': 'printed'})
                self.assertEqual(inference.status_code, 503)
            finally:
                release.set()
            self.assertEqual(first.result(timeout=4).status_code, 200)
