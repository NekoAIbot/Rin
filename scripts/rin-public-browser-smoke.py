#!/usr/bin/env python3
"""One public browser smoke check for a dedicated, disposable CI runner."""
from html.parser import HTMLParser
import os
from pathlib import Path
import subprocess
import tempfile

FIXTURE = "https://example.com/"
BROWSER = "/usr/bin/google-chrome"


class PageTitle(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.inside = False

    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self.inside = True

    def handle_endtag(self, tag):
        if tag == "title":
            self.inside = False

    def handle_data(self, data):
        if self.inside:
            self.parts.append(data)


def run():
    if (os.environ.get("GITHUB_ACTIONS") != "true"
            or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
            or os.geteuid() == 0 or not os.access(BROWSER, os.X_OK)):
        print("BLOCKED: this smoke test needs a non-root GitHub-hosted Chrome runner.")
        return 1
    with tempfile.TemporaryDirectory(prefix="rin-public-smoke-") as temporary:
        root = Path(temporary)
        profile = root / "profile"
        # Pass no Actions token, proxy settings, personal profile, or repo CWD.
        # Chrome's sandbox is left enabled and there is no fallback mode.
        try:
            p = subprocess.run(
                [BROWSER, "--headless", "--disable-gpu", "--disable-background-networking",
                 "--no-first-run", "--no-default-browser-check", "--disable-extensions",
                 "--disable-sync", f"--user-data-dir={profile}", "--dump-dom", FIXTURE],
                cwd=root, env={"PATH":"/usr/bin:/bin","HOME":str(root),"LANG":"C.UTF-8"},
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, close_fds=True,
                timeout=20, check=True,
            )
        except (OSError,subprocess.SubprocessError):
            print("BLOCKED: Chrome could not render the fixture; no unsafe retry was attempted.")
            return 1
        if len(p.stdout) > 64 * 1024:
            print("FAIL: response exceeded the smoke test size limit.")
            return 1
        parser = PageTitle()
        parser.feed(p.stdout.decode("utf-8",errors="replace"))
        if "".join(parser.parts).strip() != "Example Domain" or not profile.is_dir():
            print("FAIL: expected fixture title and fresh browser profile were not verified.")
            return 1
    print("PASS: the disposable runner rendered Example Domain with a fresh profile.")
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
