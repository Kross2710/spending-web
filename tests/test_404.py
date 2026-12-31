import asyncio
import unittest

from fastapi import HTTPException

import main


class NotFoundPageTest(unittest.TestCase):
    def test_unknown_page_gets_html_404(self):
        resp = asyncio.run(main.not_found_page("khong-co-that"))
        self.assertEqual(resp.status_code, 404)
        body = resp.body.decode()
        self.assertIn("404", body)
        self.assertIn("Về dashboard", body)

    def test_api_and_static_paths_stay_json(self):
        for path in ("api/nope", "static/nope.js"):
            with self.subTest(path=path):
                with self.assertRaises(HTTPException) as ctx:
                    asyncio.run(main.not_found_page(path))
                self.assertEqual(ctx.exception.status_code, 404)

    def test_catch_all_is_registered_last(self):
        self.assertEqual(main.app.routes[-1].path, "/{path:path}")


if __name__ == '__main__':
    unittest.main()