import io
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

import check_firebase_rules as rules


class ReleaseCheck(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.resources = {}
        self.rulesets = []
        for index, (_, release_id, filename) in enumerate(rules.TARGETS):
            source = f"regra sintética {index}\n"
            (self.root / filename).write_bytes(source.encode("utf-8"))
            prefix = f"projects/{rules.PROJECT}"
            name = f"{prefix}/releases/{release_id}"
            ruleset = f"{prefix}/rulesets/version-{index}"
            self.resources[name] = {"name": name, "rulesetName": ruleset, "updateTime": "2026-11-30T19:00:00Z"}
            self.resources[ruleset] = {"name": ruleset, "source": {"files": [{"name": "console.rules", "content": source}]}}
            self.rulesets.append(ruleset)
        self.outputs = self.root / "outputs"
        self.addCleanup(patch.stopall)
        patch.dict(os.environ, {"GITHUB_OUTPUT": str(self.outputs), "GITHUB_STEP_SUMMARY": ""}).start()

    def run_check(self, mode, read=None, sleep=lambda _: None):
        with redirect_stdout(io.StringIO()):
            return rules.check(mode, self.root, read or self.resources.__getitem__, sleep)

    def test_exact_bytes_for_both_releases(self):
        self.assertEqual(self.run_check("verify"), 0)
        self.assertEqual(self.run_check("plan"), 0)
        self.assertEqual(self.outputs.read_text(), "targets=\n")

    def test_only_different_service_selected_even_for_one_linefeed(self):
        self.resources[self.rulesets[1]]["source"]["files"][0]["content"] = "regra sintética 1"
        self.assertEqual(self.run_check("verify"), 1)
        self.assertEqual(self.run_check("plan"), 0)
        self.assertEqual(self.outputs.read_text(), "targets=storage\n")

    def test_plan_lists_both_services_only_when_both_differ(self):
        for ruleset in self.rulesets:
            self.resources[ruleset]["source"]["files"][0]["content"] = "anterior"
        self.assertEqual(self.run_check("plan"), 0)
        self.assertEqual(self.outputs.read_text(), "targets=firestore:rules,storage\n")

    def test_incomplete_read_fails_closed_and_other_service_is_checked(self):
        calls = []
        def read(name):
            calls.append(name)
            if name == self.rulesets[0]:
                raise HTTPError(name, 403, "denied", None, None)
            return self.resources[name]
        self.assertEqual(self.run_check("plan", read), 1)
        self.assertIn(self.rulesets[1], calls)
        self.assertFalse(self.outputs.exists())

    def test_unexpected_sources_and_wrong_release_cannot_be_planned(self):
        self.resources[self.rulesets[0]]["source"]["files"].append({"content": "extra"})
        self.resources[f"projects/{rules.PROJECT}/releases/{rules.TARGETS[1][1]}"]["name"] = "wrong"
        self.assertEqual(self.run_check("plan"), 1)
        self.assertFalse(self.outputs.exists())

    def test_delayed_visibility_after_publication(self):
        calls = []
        def read(name):
            if name == self.rulesets[0] and not calls:
                calls.append(name)
                return {"name": name, "source": {"files": [{"content": "anterior"}]}}
            return self.resources[name]
        delays = []
        self.assertEqual(self.run_check("after", read, delays.append), 0)
        self.assertEqual(delays, [5])

    def test_partial_publication_stays_failed(self):
        self.resources[self.rulesets[0]]["source"]["files"][0]["content"] = "anterior"
        self.assertEqual(self.run_check("after"), 1)
