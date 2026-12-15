import importlib
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from fastapi.testclient import TestClient
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
api = importlib.import_module('app')

class ApiTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, {'RAG_API_TOKEN': 'test-only-token-' * 3})
        self.env.start()
        self.previous = api.engine
        api.engine = Mock()
        api.engine.search.return_value = {'hits': [], 'routes': 2}
        self.client = TestClient(api.app)
        self.headers = {'Authorization': 'Bearer ' + os.environ['RAG_API_TOKEN']}

    def tearDown(self):
        self.client.close()
        api.engine = self.previous
        self.env.stop()

    def test_authentication_and_bounded_query_validation(self):
        self.assertEqual(self.client.post('/query', json={'question': 'test'}).status_code, 401)
        self.assertEqual(self.client.post('/query', headers=self.headers, json={'question': '收藏', 'top_k': 5}).status_code, 200)
        api.engine.search.assert_called_once_with('收藏', [], 5)
        for body in [{'question': ' '}, {'question': 'x' * 2001}, {'question': 'q', 'top_k': 9}, {'question': 'q', 'previous': ['x'] * 4}, {'question': 'q', 'previous': ['x' * 2001]}]:
            self.assertEqual(self.client.post('/query', headers=self.headers, json=body).status_code, 422)

    def test_queue_is_bounded_and_permits_are_released_on_failure(self):
        with patch.object(api, 'waiting') as slots, patch.object(api, 'lock') as lock:
            slots.acquire.return_value = False
            with self.assertRaises(HTTPException) as error: api.invoke(lambda: None)
            self.assertEqual(error.exception.status_code, 429)
            lock.acquire.assert_not_called()
            slots.acquire.return_value = True
            lock.acquire.return_value = False
            with self.assertRaises(HTTPException): api.invoke(lambda: None)
            slots.release.assert_called_once()
            slots.reset_mock(); lock.acquire.return_value = True
            with self.assertRaises(HTTPException) as error: api.invoke(lambda: (_ for _ in ()).throw(RuntimeError('private provider error')))
            self.assertEqual(error.exception.status_code, 503)
            self.assertNotIn('private', error.exception.detail)
            lock.release.assert_called_once(); slots.release.assert_called_once()

if __name__ == '__main__': unittest.main()
