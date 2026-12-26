"""Read-only gate: stop an automatic deploy unless Northflank is still on the free allocation."""
import json
import os
from pathlib import Path
import re
import sys
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

sys.path.append(str(Path(__file__).resolve().parent.parent))
from deploy import NoRedirect, read_billing_usage
from northflank_deploy import Halt, free_policy, items, require

HOST = "https://api.northflank.com"
LIMIT = 2 * 1024 * 1024


class Reader:
    def __init__(self, token):
        self.opener, self.token = build_opener(ProxyHandler({}), NoRedirect()), token

    def get(self, path, cursor=None):
        url = HOST + path + ("?cursor=" + cursor if cursor else "")
        request = Request(url, headers={"Authorization": "Bearer " + self.token}, method="GET")
        try:
            with self.opener.open(request, timeout=30) as response:
                payload = response.read(LIMIT + 1)
            require(len(payload) <= LIMIT, "response-too-large")
            return json.loads(payload)
        except Halt:
            raise
        except HTTPError as error:
            raise Halt("northflank-read-http-" + str(error.code)) from None
        except Exception:
            raise Halt("northflank-read-unavailable") from None

    def data(self, path):
        response = self.get(path)
        require(not response.get("pagination", {}).get("hasNextPage"), "incomplete-response")
        return response["data"]


def check(reader, repository):
    projects = items(reader.data("/v1/projects"), "projects")
    require(len(projects) == 1, "project-budget")
    identifier = projects[0]["id"]
    require(isinstance(identifier, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,200}", identifier), "invalid-project")
    project = "/v1/projects/" + identifier
    paths = {"services": "/services", "addons": "/addons", "jobs": "/jobs", "volumes": "/volumes",
             "app": "/services/telemetry-app", "redis": "/services/telemetry-redis",
             "db": "/addons/telemetry-db",
             "buildArguments": "/services/telemetry-app/build-arguments"}
    snapshot = {name: reader.data(project + path) for name, path in paths.items()}
    snapshot["billing"] = read_billing_usage(lambda cursor: reader.get("/v1/billing/usage", cursor))
    free_policy(snapshot, repository=repository)


def main():
    try:
        token = os.environ.get("NORTHFLANK_READ_TOKEN", "")
        require(bool(token), "missing-NORTHFLANK_READ_TOKEN-secret")
        check(Reader(token), os.environ["GITHUB_REPOSITORY"])
    except Exception as error:
        reason = str(error) if isinstance(error, Halt) else "unexpected-northflank-response"
        print("::error::Deploy stopped by the free tier check: " + reason)
        return 1
    print("Free tier check passed: approved allocation, zero reported usage.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
