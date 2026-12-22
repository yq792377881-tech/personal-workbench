"""MCP 身份绑定和授权回归。每项均使用独立的临时连接目录，不运行模型。"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from unittest.mock import Mock, patch

from django.test import override_settings
from rest_framework.exceptions import ValidationError

from apps.planning.models import Estimate, Slot, WorkDay
from apps.tracker.models import AgentProposal, Task
from apps.tracker.testing import ApiTestCase, at, frozen_now
from . import bridge, connections


class ConnectionTests(ApiTestCase):
    root = "/api/advisor/"

    def setUp(self):
        super().setUp()
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(override_settings(DATA_DIR=self.tmp, WORKBENCH_DEMO=False))
        self.enterContext(patch.object(bridge, "_active", {}))
        self.enterContext(patch.object(bridge, "_used", {}))
        self.start = self.enterContext(patch.object(connections.subprocess, "Popen"))
        self.proc = self.start.return_value
        self.proc.returncode = 0
        self.proc.poll.return_value = None
        self.proc.pid = 999999
        self.kill = self.enterContext(patch.object(bridge.os, "killpg"))
        self.proc.communicate.return_value = (b'{"answer":"ok"}', None)
        self.local = self.listing()["connections"][0]

    def listing(self):
        result = self.client.get(self.root + "connections/")
        self.assertEqual(result.status_code, 200, result.content)
        self.assertEqual(result["Cache-Control"], "no-store")
        return result.json()

    def post(self, path, body, status=200, origin="http://testserver"):
        result = self.client.post(self.root + path + "/", body, **({"HTTP_ORIGIN": origin} if origin else {}))
        self.assertEqual(result.status_code, status, result.content)
        return result.json()

    def save(self, status=200, **updates):
        row = dict(name="合成工具", enabled=True, transport="http", target="http://127.0.0.1:51453/mcp",
                   tool="echo", input="prompt", kinds=["ask"])
        return self.post("connections", {"action": "save", "connection": {**row, **updates}}, status)

    def edit(self, row, action, status=200):
        return self.post("connections", dict(action=action, id=row["id"], revision=row["revision"]), status)

    def preview(self, row, status=200, **updates):
        form = dict(connectionId=row["id"], connectionRevision=row["revision"], kind="ask", excerpt="合成原文")
        return self.post("prepare", {**form, **updates}, status)

    def send(self, packet, row, status=200, **updates):
        body = dict(packet, connectionId=row["id"], revision=row["revision"], consent=True)
        return self.post("run", {**body, **updates}, status)

    def test_no_automatic_connection_or_config_write_and_builtin_protection(self):
        cfg = self.listing()
        self.assertEqual(cfg["defaultId"], "local")
        self.assertEqual(cfg["command"], str(connections.project() / "wb"))
        self.assertIn("personal", cfg["localServers"])
        self.assertFalse(any(self.tmp.iterdir()))
        self.edit(self.local, "delete", 400)
        self.save(400, **{**self.local, "tool": "other"})
        self.save(400, **{**self.local, "target": "qwen"})
        self.save(400, **{**self.local, "input": "cmd"})
        self.save(400, **{**self.local, "transport": "http"})
        self.start.assert_not_called()

    def test_bundled_windows_client_and_export_use_utf8_and_separate_arguments(self):
        root = self.tmp / "工作台 目录"
        (root / "agent").mkdir(parents=True)
        (root / "agent/qwen.py").touch()
        system = str(self.tmp / "Windows")
        with (
            patch.object(bridge, "WINDOWS", True),
            patch.object(subprocess, "CREATE_NO_WINDOW", 0x08000000, create=True),
            patch.dict(os.environ, {"SystemRoot": system, "DJANGO_SECRET_KEY": "dummy"}),
            override_settings(ROOT_DIR=root),
        ):
            cfg = self.listing()
            self.assertEqual(cfg["localServers"], ["personal"])
            self.assertEqual(cfg["command"], str(root / "runtime/python.exe"))
            self.assertEqual(cfg["commandArgs"], ["-IB", "-X", "utf8", str(root / "agent/server.py")])
            local = cfg["connections"][0]
            self.assertEqual(self.send(self.preview(local), local), {"text": "ok"})
            args, kwargs = self.start.call_args
            self.assertEqual(args[0], [cfg["command"], "-IB", "-X", "utf8", str(root / "agent/client.py")])
            self.assertEqual(kwargs["creationflags"], 0x08000000)
            self.assertEqual(set(kwargs["env"]), {"SystemRoot", "PATH", "TEMP", "TMP"})
            self.assertEqual(kwargs["env"]["SystemRoot"], system)
            body = json.loads(self.proc.communicate.call_args.args[0])
            self.assertEqual(body["endpoint"]["args"], ["-IB", "-X", "utf8", str(root / "agent/personal.py")])
            self.assertNotIn("合成原文", str(args))

    def test_bundled_windows_accepts_utf8_bom_but_requires_exe_and_private_registration(self):
        registry = self.tmp / "mcp-servers.json"
        with patch.object(bridge, "WINDOWS", True), patch.object(connections, "private_file", return_value=True) as ok:
            for ext in ("cmd", "exe"):
                registry.write_text(json.dumps({"demo": {"command": str(self.tmp / ("test." + ext)), "args": []}}),
                                    encoding="utf-8-sig")
                self.assertEqual("demo" in self.listing()["localServers"], ext == "exe")
            ok.return_value = False
            self.assertIn("registryWarning", self.listing())
            self.assertEqual(self.listing()["localServers"], ["personal"])
        self.start.assert_not_called()

    def test_windows_registration_owner_and_write_permissions(self):
        registry = self.tmp / "mcp-servers.json"
        registry.write_text("{}", encoding="utf-8")
        security = Mock(OWNER_SECURITY_INFORMATION=1, DACL_SECURITY_INFORMATION=4)
        security.GetTokenInformation.return_value = ("current", 0)
        security.ConvertSidToStringSid.side_effect = str
        descriptor = security.GetFileSecurity.return_value
        descriptor.GetSecurityDescriptorOwner.return_value = "current"
        acl = descriptor.GetSecurityDescriptorDacl.return_value
        acl.GetAceCount.return_value = 1
        modules = {"win32api": Mock(), "win32security": security, "pywintypes": Mock(error=OSError)}
        with patch.object(bridge, "WINDOWS", True), patch.dict(sys.modules, modules):
            for sid, mask, expected in [("current", 0x1F01FF, True), ("other", 0x1200A9, True),
                                        ("other", 0x120116, False), ("S-1-5-18", 0x1F01FF, True)]:
                acl.GetAce.return_value = ((0, 0), mask, sid)
                self.assertEqual(connections.private_file(registry, registry.stat()), expected)
            descriptor.GetSecurityDescriptorOwner.return_value = "other"
            self.assertFalse(connections.private_file(registry, registry.stat()))
        self.start.assert_not_called()

    def test_windows_npm_cli_uses_node_and_cancellation_stops_only_child_tree(self):
        entry = self.tmp / "node_modules/@openai/codex/bin/codex.js"
        entry.parent.mkdir(parents=True)
        entry.touch()
        executables = {"codex.cmd": str(self.tmp / "codex.cmd"), "node.exe": str(self.tmp / "node.exe")}
        with (
            patch.object(bridge, "WINDOWS", True),
            patch.object(bridge.shutil, "which", side_effect=executables.get),
            patch.dict(os.environ, {"SystemRoot": str(self.tmp)}),
            patch.object(subprocess, "CREATE_NO_WINDOW", 0x08000000, create=True),
            patch.object(subprocess, "run") as run,
        ):
            self.assertEqual(bridge.codex_executable(), [executables["node.exe"], str(entry)])
            self.proc.poll.side_effect = [None, 1]
            bridge.stop(self.proc)
            self.assertEqual(run.call_args.args[0], [str(self.tmp / "System32/taskkill.exe"), "/PID",
                                                     str(self.proc.pid), "/T", "/F"])
            self.proc.kill.assert_not_called()
            self.kill.assert_not_called()

    def test_local_allowlist_and_edited_registration_never_executes_a_stale_preview(self):
        registry = self.tmp / "mcp-servers.json"
        self.save(400, transport="stdio", target="alias")
        registry.write_text(json.dumps({"alias": {"command": "/tmp/test-command", "args": ["do-not-show"]}}))
        cfg = self.save(transport="stdio", target="alias")
        self.assertNotIn("do-not-show", str(cfg))
        row = cfg["connections"][-1]
        packet = self.preview(row)
        registry.write_text(json.dumps({"alias": {"command": "/tmp/changed", "args": []}}))
        self.send(packet, row, 400)
        self.preview(row, 400)
        registry.unlink()
        self.send(packet, row, 400)
        self.start.assert_not_called()

    def test_invalid_registration_only_blocks_custom_stdio(self):
        registry = self.tmp / "mcp-servers.json"
        valid = {"alias": {"command": "/tmp/test-command", "args": []}}
        registry.write_text(json.dumps(valid))
        row = self.save(transport="stdio", target="alias")["connections"][-1]
        packet = self.preview(row)
        for text in ("{", json.dumps({**valid, "qwen": valid["alias"]})):
            registry.write_text(text)
            data = self.listing()
            self.assertIn("mcp-servers.json", data["registryWarning"])
            self.assertNotIn("alias", data["localServers"])
            self.send(packet, row, 400)
            self.post("discover", dict(transport="stdio", target="alias", consent=True), 400)
            self.preview(self.local)
            self.assertEqual(registry.read_text(), text)
        self.start.assert_not_called()
        self.assertEqual(self.send(self.preview(self.local), self.local), {"text": "ok"})
        registry.write_text(json.dumps(valid))
        self.assertNotIn("registryWarning", self.listing())
        self.preview(row)

    def test_refuse_pasted_commands_and_bad_targets(self):
        for target in ("some command", "/bin/date", "a;b", "personal", "qwen", [], 21):
            self.save(400, transport="stdio", target=target)
        for target in ("", "file:///tmp/file", "http://external.test/mcp", "http://localhost:99999",
                       "https://u:p@external.test/mcp", "http://127.0.0.1/a?query", "https://localhost#secret",
                       "http://localhost\\path", "https://", ["https://localhost"]):
            self.save(400, target=target)
        for changes in ({"tool": ""}, {"name": "a\n"}, {"input": "bad value"}, {"enabled": 1}, {"kinds": []},
                        {"kinds": ["unknown"]}, {"kinds": ["ask", "ask"]}, {"kinds": [["ask"]]},
                        {"command": "some value"}, {"args": []}):
            self.save(400, **changes)
        self.save(target="https://example.invalid/mcp")
        self.start.assert_not_called()

    def test_edit_disable_default_delete_and_revision_conflict(self):
        saved = self.save()
        first = saved["connections"][-1]
        self.assertEqual(self.edit(first, "default")["defaultId"], first["id"])
        changed = self.save(**{**first, "name": "改名"})["connections"][-1]
        self.assertNotEqual(first["revision"], changed["revision"])
        self.edit(first, "delete", 400)
        self.save(400, **first)
        packet = self.preview(changed)
        cfg = self.edit(changed, "disable")
        self.assertEqual(cfg["defaultId"], "local")
        disabled = cfg["connections"][-1]
        self.send(packet, changed, 400)
        self.edit(disabled, "default", 400)
        self.preview(disabled, 400)
        enabled = self.edit(disabled, "enable")["connections"][-1]
        self.assertTrue(enabled["enabled"])
        self.edit(enabled, "delete")
        self.assertNotIn(enabled["id"], str(self.listing()))
        self.start.assert_not_called()

    def test_origin_and_consent_for_connection_operations(self):
        for path, data in [("discover", dict(transport="stdio", target="personal")),
                           ("verify", dict(id="local", revision=self.local["revision"]))]:
            for consent in ("true", 1, None, False):
                self.post(path, {**data, "consent": consent}, 403)
            for origin in (None, "https://testserver", "http://other.invalid"):
                self.post(path, {**data, "consent": True}, 403, origin=origin)
        self.post("connections", {"action": "disable"}, 403, origin=None)
        self.post("connections", {"action": "disable"}, 403, origin="http://other.invalid")
        self.start.assert_not_called()

    def test_discover_never_calls_tool_verify_only_uses_fixed_input(self):
        self.proc.communicate.return_value = (b'{"tools":[]}', None)
        self.post("discover", dict(transport="stdio", target="personal", consent=True))
        self.assertEqual(set(json.loads(self.proc.communicate.call_args.args[0])), {"endpoint"})
        self.proc.communicate.return_value = (b'{"answer":"WORKBENCH_OK"}', None)
        data = dict(id="local", revision=self.local["revision"], consent=True, prompt="不发送")
        result = self.post("verify", data)
        self.assertTrue(result["verified"])
        packet = json.loads(self.proc.communicate.call_args.args[0])
        self.assertEqual(packet["prompt"], connections.PROBE)
        self.assertNotIn("不发送", str(packet))
        self.proc.communicate.return_value = (b'{"answer":"no"}', None)
        self.post("verify", data, 400)

    def test_ask_prompt_is_signed_and_bound_to_receiver(self):
        other = self.save()["connections"][-1]
        packet = self.preview(self.local, goal="写出行动")
        self.assertIn("合成原文", packet["prompt"])
        self.send(packet, other, 400)
        self.send(packet, self.local, 400, revision="different")
        self.send(packet, self.local, 400, prompt=packet["prompt"] + " ")
        self.send(packet, self.local, 403, consent="true")
        self.post("run", dict(packet, consent=True), 400)
        self.send(self.post("prepare", {"kind": "ask", "excerpt": "手动"}), self.local, 400)
        self.start.assert_not_called()
        self.assertEqual(self.send(packet, self.local), {"text": "ok"})
        args, kwargs = self.start.call_args
        self.assertNotIn("合成原文", str(args))
        self.assertEqual(set(kwargs["env"]), {"PATH"})
        self.assertTrue(kwargs["start_new_session"])
        self.assertFalse(Path(kwargs["cwd"]).exists())
        data = json.loads(self.proc.communicate.call_args.args[0])
        self.assertEqual(data["prompt"], packet["prompt"])
        self.assertEqual((data["tool"], data["input"]), ("assist", "prompt"))
        self.send(packet, self.local, 400)
        self.start.assert_called_once()
        self.assertFalse(AgentProposal.objects.exists())

    def test_ask_manual_and_length(self):
        packet = self.post("prepare", {"kind": "ask", "goal": "合成任务"})
        for body in ({"kind": "ask"}, {"kind": "ask", "goal": "任务", "ids": [1]},
                     {"kind": "ask", "excerpt": "文"*16001}, {"kind": "ask", "excerpt": True}):
            self.post("prepare", body, 400)
        self.post("receive", {**packet, "answer": "文"*12000}, 400)
        self.post("receive", {**packet, "answer": "x"*16001}, 400)
        self.assertEqual(self.post("receive", {**packet, "answer": "普通文本"}), {"text": "普通文本"})
        self.post("run", {**packet, "consent": True}, 400)
        self.start.assert_not_called()

    def test_explicit_direct_cli_can_answer_without_mcp(self):
        for channel, answer in (("local-codex", '{"text":"合成答复"}'), ("zcode", "合成答复")):
            with self.subTest(channel=channel):
                packet = self.post("prepare", {"kind": "ask", "goal": "合成问题", "channel": channel})
                with patch("apps.advisor.bridge.execute", return_value=answer) as execute:
                    self.post("run", {**packet, "consent": True, "channel": "codex"}, 400)
                    execute.assert_not_called()
                    self.assertEqual(self.post("run", {**packet, "consent": True, "channel": channel}),
                                     {"text": "合成答复"})
                    self.assertEqual(execute.call_args.kwargs["channel"], channel)

    def test_qwen_limit_includes_utf8_material_instructions_and_format(self):
        (self.tmp / "agent").mkdir()
        (self.tmp / "agent/qwen.py").touch()
        with patch.object(connections, "project", return_value=self.tmp):
            qwen = next(row for row in self.listing()["connections"] if row["id"] == "qwen")
            packet = self.preview(qwen, excerpt="文")
            padding = 22000 - len(packet["prompt"].encode())
            text = "文" * (padding // 3 + 1) + "a" * (padding % 3)
            self.assertEqual(len(self.preview(qwen, excerpt=text)["prompt"].encode()), 22000)
            error = self.preview(qwen, 400, excerpt=text + "字")
            self.assertIn("22,003", str(error))
            self.assertIn("至少减少 3 字节", str(error))
            self.start.assert_not_called()

    def test_kind_restrictions_inbox_validation_and_no_direct_writes(self):
        row = self.save()["connections"][-1]
        self.preview(row, 400, kind="review")
        self.start.assert_not_called()
        packet = self.preview(self.local, kind="inbox", excerpt="我来核对材料。")
        request_id = json.loads(packet["prompt"].splitlines()[1])["request"]
        reply = dict(request=request_id, tasks=[dict(title="提交", quote="我来提交新材料", dueDate=None)], watch="核对")
        self.proc.communicate.return_value = (json.dumps(dict(answer=json.dumps(reply))).encode(), None)
        self.send(packet, self.local, 400)
        self.assertFalse(Task.objects.exists())
        self.assertFalse(AgentProposal.objects.exists())

    def test_day_revision_plan_order_and_no_calendar_writes(self):
        self.enterContext(frozen_now(at("2026-12-16T08:30:00+08:00")))
        tasks = [Task.objects.create(title="内部标题" + str(i)) for i in range(2)]
        for task in tasks:
            Estimate.objects.create(task=task, minutes=30)
        WorkDay.objects.create(date="2026-12-16", start=540, end=720)
        revision = self.client.get("/api/planning/").json()["revision"]
        ids = [t.pk for t in tasks]
        params = dict(kind="plan", day="2026-12-16", revision=revision, ids=ids)
        packet = self.preview(self.local, **params)
        self.assertNotIn("内部标题", packet["prompt"])
        request_id = json.loads(packet["prompt"].splitlines()[1])["request"]
        reply = dict(request=request_id, order=[2, 1], reason="顺序", watch="核对")
        self.proc.communicate.return_value = (json.dumps(dict(answer=json.dumps(reply))).encode(), None)
        self.assertEqual(self.send(packet, self.local)["order"], ids[::-1])
        stale = self.preview(self.local, **params)
        Estimate.objects.update(minutes=45)
        self.send(stale, self.local, 400)
        self.start.assert_called_once()
        self.assertFalse(Slot.objects.exists())

    def test_connection_cancellation_timeout_and_late_response(self):
        before = self.preview(self.local)
        self.post("cancel", {"ticket": before["ticket"]})
        self.send(before, self.local, 400)
        self.start.assert_not_called()
        another = self.preview(self.local)

        def late(*args, **kwargs):
            self.post("cancel", {"ticket": another["ticket"]})
            return b'{"answer":"late"}', None

        self.proc.communicate.side_effect = late
        self.send(another, self.local, 400)
        self.kill.assert_called_once()
        self.assertFalse(bridge._active)
        packet = self.preview(self.local)
        self.proc.communicate.side_effect = subprocess.TimeoutExpired("synthetic", 120)
        self.send(packet, self.local, 400)
        self.proc.wait.assert_called_once()
        self.assertEqual(self.kill.call_count, 2)
        self.assertFalse(bridge._active)

    def test_demo_isolation(self):
        row = self.save()["connections"][-1]
        packet = self.preview(row)
        with override_settings(WORKBENCH_DEMO=True):
            self.assertNotIn(row["name"], str(self.listing()))
            self.send(packet, row, 400)
            self.save(400)
            self.post("discover", {"transport": "http", "target": row["target"], "consent": True}, 400)
            self.start.assert_not_called()

    def test_installed_service_uses_project_marker_and_protects_invalid_storage(self):
        source = self.tmp / "source"
        source.write_text(str(connections.project()))
        with override_settings(ROOT_DIR=self.tmp):
            self.assertEqual(connections.project(), Path(source.read_text()))
        saved = self.tmp / "mcp-connections.json"
        saved.write_text("not json")
        with self.assertRaises(ValidationError):
            connections.state({})
        self.assertEqual(saved.read_text(), "not json")
