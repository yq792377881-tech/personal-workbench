from contextlib import redirect_stdout
from io import BytesIO, StringIO
import json
from unittest.mock import patch

from django.test import TestCase

from . import agent_tools
from .models import AgentProposal, WorkLog


class ToolBoundaryTests(TestCase):
    def cli(self, *args, body=b"{}", code=0):
        out = StringIO()
        with redirect_stdout(out):
            result = agent_tools.main(list(args), BytesIO(body))
        value = json.loads(out.getvalue())
        self.assertEqual(result, code)
        self.assertEqual(value["ok"], code == 0)
        return value

    def test_manifest_and_approval_boundary(self):
        manifest = self.cli("list")["data"]
        self.assertEqual(set(manifest), {"wb_today", "wb_find", "wb_summary", "wb_weekly",
                                         "wb_trace", "wb_receipt", "wb_propose"})
        self.assertTrue(all(not row["inputSchema"]["additionalProperties"] for row in manifest.values()))
        for action in (("call", "wb_approve"), ("task", "add"), ("call", "wb_today", "extra")):
            self.assertEqual(self.cli(*action, code=1)["code"], 400)

    def test_invalid_json_rejected_without_echo(self):
        for body in (b'{"query":"SECRET","query":"other"}', b"[]", b'"SECRET"', b'{"query":NaN}',
                     b"\xff", b'{"query":"SECRET","unknown":1}', b" " * (agent_tools.LIMIT + 1)):
            result = self.cli("call", "wb_find", body=body, code=1)
            self.assertEqual(result["code"], 400)
            self.assertNotIn("SECRET", str(result))

    def test_no_approval_secret_or_text_in_receipts(self):
        key = {"requestId": "test-idempotent"}
        payload = {**key, "source": "SECRET-source", "actions": [{"kind": "log", "content": "SECRET"}]}
        for first in (True, False):
            proposal = self.cli("call", "wb_propose", body=json.dumps(payload).encode())["data"]
            self.assertEqual(proposal["newProposal"], first)
            self.assertNotIn("SECRET", str(proposal))
            self.assertNotIn("token", proposal)
        data = self.cli("call", "wb_receipt", body=json.dumps(key).encode())["data"]
        self.assertEqual(data["status"], "pending")
        self.assertEqual(data["reviewPath"], "/#/agent?focus=" + str(proposal["id"]))
        self.assertNotIn("SECRET", str(data))
        self.assertNotIn("token", data)
        self.assertEqual(AgentProposal.objects.count(), 1)
        self.assertFalse(WorkLog.objects.exists())

    def test_not_ready_and_unexpected_failures(self):
        with patch("django.db.connection.introspection.table_names", return_value=[]):
            self.assertEqual(self.cli("list", code=1)["code"], 503)
        with patch.object(agent_tools, "invoke", side_effect=RuntimeError("SECRET")):
            result = self.cli("call", "wb_today", code=1)
            self.assertEqual(result["code"], 503)
            self.assertNotIn("SECRET", str(result))
