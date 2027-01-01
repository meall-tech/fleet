"""Offline regression tests for deployed documentation URL resolution."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("check_docs", Path(__file__).with_name("check-docs.py"))
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


class LocalTargetTests(unittest.TestCase):
    site = Path("/tmp/documentation-site")
    page = site / "guide/index.html"

    def target(self, href, prefix="/fleet/"):
        return checker.local_target(self.page, href, self.site, prefix)

    def test_root_relative_deployment_prefix(self):
        self.assertEqual(self.target("/fleet/assets/logo.svg"), self.site / "assets/logo.svg")
        self.assertEqual(self.target("/fleet/"), self.site)
        self.assertEqual(self.target("/fleet"), self.site)

    def test_prefix_boundary_is_not_a_string_prefix(self):
        self.assertEqual(self.target("/fleet-other/missing"), self.site / "fleet-other/missing")

    def test_relative_and_anchor_links(self):
        self.assertEqual(self.target("../assets/logo.svg"), self.site / "assets/logo.svg")
        self.assertEqual(self.target(""), self.page)

    def test_root_deployment(self):
        self.assertEqual(self.target("/assets/logo.svg", "/"), self.site / "assets/logo.svg")

    def test_traversal_stays_visible_to_containment_check(self):
        self.assertFalse(self.target("/fleet/../../outside").is_relative_to(self.site))
        self.assertFalse(self.target("../../../outside").is_relative_to(self.site))


if __name__ == "__main__":
    unittest.main()
