from contextlib import contextmanager
from datetime import datetime
from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient


def at(text: str) -> datetime:
    """把 "2026-12-16T09:00:00+08:00" 这样的时间解析成带时区的 datetime。"""
    return datetime.fromisoformat(text)


@contextmanager
def frozen_now(moment: datetime):
    """把「现在」冻结在指定时刻，供测试重复规则和日期筛选。"""
    with patch("django.utils.timezone.now", return_value=moment):
        yield


class ApiTestCase(TestCase):
    """接口只收 JSON，所以用 DRF 的客户端。所有测试都从 HTTP 接口进入。"""

    def setUp(self):
        self.client = APIClient()

    def create_matter(self, title="交付时效整改", **fields):
        response = self.client.post("/api/matters/", {"title": title, **fields})
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def create_task(self, title, **fields):
        """返回 (待办, 状态码)。状态码 201 表示新建，200 表示命中了去重。"""
        response = self.client.post("/api/tasks/", {"title": title, **fields})
        self.assertIn(response.status_code, (200, 201), response.content)
        return response.json(), response.status_code

    def create_log(self, content, **fields):
        response = self.client.post("/api/logs/", {"content": content, **fields})
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()
