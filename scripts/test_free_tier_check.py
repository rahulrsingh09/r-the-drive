import contextlib
import importlib.util
import io
import os
from pathlib import Path
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).parent
sys.path.insert(0, str(ROOT))
from test_northflank_deploy import fixture


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# `deploy` also names scripts/deploy.py, so bind the native-release module explicitly.
with mock.patch.dict(sys.modules, {"deploy": load("deploy", ROOT / "native-release/deploy.py")}):
    module = load("free_tier_check", ROOT / "native-release/free_tier_check.py")

REPOSITORY = "example-owner/r-the-drive"
PROJECT = "/v1/projects/synthetic-project"


class Fake(module.Reader):
    def __init__(self):
        cloud = fixture()
        cloud["app"]["vcsData"]["projectUrl"] = "https://github.com/" + REPOSITORY
        self.usage = cloud["billing"]["usage"]
        self.responses = {
            "/v1/projects": {"projects": [{"id": "synthetic-project"}]},
            PROJECT + "/services": cloud["services"],
            PROJECT + "/addons": cloud["addons"],
            PROJECT + "/jobs": cloud["jobs"],
            PROJECT + "/volumes": cloud["volumes"],
            PROJECT + "/services/telemetry-app": cloud["app"],
            PROJECT + "/services/telemetry-redis": cloud["redis"],
            PROJECT + "/addons/telemetry-db": cloud["db"],
            PROJECT + "/services/telemetry-app/build-arguments": cloud["buildArguments"],
        }
        self.more = set()

    def get(self, path, cursor=None):
        if path == "/v1/billing/usage":
            index = int(cursor or 0)
            last = index + 1 >= len(self.usage)
            return {"data": {"usage": self.usage[index:index + 1]},
                    "pagination": {"count": len(self.usage[index:index + 1]), "hasNextPage": not last,
                                   "cursor": str(index + 1)}}
        return {"data": self.responses[path], "pagination": {"hasNextPage": path in self.more}}


class FreeTierTests(unittest.TestCase):
    def halts(self, reader, reason):
        with self.assertRaises(module.Halt) as caught:
            module.check(reader, REPOSITORY)
        self.assertEqual(str(caught.exception), reason)

    def test_approved_allocation_passes(self):
        module.check(Fake(), REPOSITORY)

    def test_growth_and_drift_stop_the_deploy(self):
        app, db = PROJECT + "/services/telemetry-app", PROJECT + "/addons/telemetry-db"
        cases = [
            ("project-budget", lambda r: r["/v1/projects"]["projects"].append({"id": "second"})),
            ("service-budget", lambda r: r[PROJECT + "/services"]["services"].append({"id": "extra"})),
            ("addon-budget", lambda r: r[PROJECT + "/addons"]["addons"].append({"id": "extra"})),
            ("job-budget", lambda r: r[PROJECT + "/jobs"]["jobs"].append({"id": "extra"})),
            ("volume-budget", lambda r: r[PROJECT + "/volumes"][0]["spec"].update(storageSize=10240)),
            ("compute-budget", lambda r: r[app]["billing"].update(deploymentPlan="nf-compute-50")),
            ("compute-budget", lambda r: r[app]["deployment"].update(instances=2)),
            ("build-budget-or-ci-enabled", lambda r: r[app].update(disabledCI=False)),
            ("database-budget-or-exposure",
             lambda r: r[db]["spec"]["config"]["deployment"].update(storageSize=10240)),
        ]
        for reason, mutate in cases:
            with self.subTest(reason=reason):
                reader = Fake()
                mutate(reader.responses)
                self.halts(reader, reason)

    def test_any_charge_or_missing_billing_stops_the_deploy(self):
        reader = Fake()
        reader.usage = [{"currency": "usd", "total": 0}, {"currency": "usd", "total": 0.01}]
        self.halts(reader, "paid-usage")
        reader.usage = []
        self.halts(reader, "billing-unavailable")

    def test_truncated_lists_stop_the_deploy(self):
        reader = Fake()
        reader.more.add(PROJECT + "/services")
        self.halts(reader, "incomplete-response")

    def run_main(self, token, reader):
        output = io.StringIO()
        environment = {"NORTHFLANK_READ_TOKEN": token, "GITHUB_REPOSITORY": REPOSITORY}
        with mock.patch.dict(os.environ, environment), contextlib.redirect_stdout(output), \
                mock.patch.object(module, "Reader", lambda _: reader):
            return module.main(), output.getvalue()

    def test_exit_status_and_output_hide_private_data(self):
        self.assertEqual(self.run_main("synthetic-token", Fake())[0], 0)
        status, output = self.run_main("", Fake())
        self.assertEqual(status, 1)
        self.assertIn("missing-NORTHFLANK_READ_TOKEN-secret", output)
        broken = Fake()
        broken.responses[PROJECT + "/services/telemetry-app"] = {"id": "private-value"}
        status, output = self.run_main("synthetic-token", broken)
        self.assertEqual(status, 1)
        self.assertNotIn("private-value", output)
        self.assertNotIn("synthetic-token", output)


if __name__ == "__main__":
    unittest.main()
