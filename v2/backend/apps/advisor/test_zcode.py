from pathlib import Path
import tempfile
from unittest.mock import patch

from django.test import SimpleTestCase

from . import bridge


class ZCodeTests(SimpleTestCase):
    def test_single_prompt_uses_restricted_cli_options(self):
        prompt = "整理这份虚构材料"
        args = bridge.zcode_command("/opt/node", prompt)
        self.assertEqual(args[:4], ["/opt/node", str(bridge.ZCODE_ENTRY), "--prompt", prompt])
        self.assertEqual(args[args.index("--mode") + 1], "guarded")
        self.assertEqual(args[args.index("--toolsearch-mode") + 1], "off")
        self.assertEqual(args[args.index("--workflow-mode") + 1], "disabled")
        tools = args[args.index("--disallowed-tools") + 1:args.index("--no-browser")]
        self.assertTrue({"Read", "Bash", "WebSearch", "Skill", "Agent", "AskUserQuestion"} <= set(tools))
        self.assertNotIn("--browser-use", args)

    def test_isolates_cli_data_and_keeps_configured_provider(self):
        with tempfile.TemporaryDirectory() as folder:
            personal = Path(folder, "personal.json")
            builtin = Path(folder, "builtin.json")
            credentials = Path(folder, "credentials.json")
            builtin.write_text('{"test":true}')
            credentials.touch()
            with (
                patch.object(bridge, "ZCODE_PERSONAL_CONFIG", personal),
                patch.object(bridge, "ZCODE_BUILTIN_CONFIG", builtin),
                patch.object(bridge, "ZCODE_CREDENTIALS", credentials),
                patch.object(bridge, "availability", return_value={"ready": True}),
                patch.object(bridge.shutil, "which", return_value="/opt/node"),
                patch.object(bridge.subprocess, "Popen") as popen,
            ):
                def start(*args, **kwargs):
                    env = kwargs["env"]
                    root = Path(env["ZCODE_DATA_BASE_DIR"])
                    self.assertEqual(kwargs["cwd"], root / "work")
                    self.assertEqual(Path(env["ZCODE_STORAGE_DIR"]), root / ".zcode")
                    self.assertEqual(Path(env["ZCODE_LOG_DIR"]), root / "logs")
                    self.assertEqual(Path(env["ZCODE_PERSONAL_PROVIDER_CONFIG_FILE"]), personal)
                    self.assertEqual(Path(env["ZCODE_CREDENTIALS_FILE"]), credentials)
                    copied = Path(env["ZCODE_BUILTIN_PROVIDER_CONFIG_FILE"])
                    self.assertEqual(copied.parent, root)
                    self.assertEqual(copied.read_bytes(), builtin.read_bytes())
                    return popen.return_value

                popen.side_effect = start
                popen.return_value.returncode = 0
                popen.return_value.communicate.return_value = (b"WORKBENCH_OK", None)
                self.assertEqual(bridge._execute_zcode("zcode-isolated-test", "synthetic"), "WORKBENCH_OK")
                self.assertFalse(Path(popen.call_args.kwargs["env"]["ZCODE_DATA_BASE_DIR"]).exists())
