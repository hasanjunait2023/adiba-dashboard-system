#!/usr/bin/env python3
"""Brain graph parser test — temp git repo fixture।

চালান: python3 -m unittest backend.tests.test_brain (repo root থেকে)
বা সরাসরি: python3 backend/tests/test_brain.py
"""
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "api"))
import brain  # noqa: E402


def make_repo(files):
    tmp = tempfile.mkdtemp(prefix="brain-test-")
    env = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t",
               GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")
    subprocess.run(["git", "init", "-q", "-b", "main", tmp],
                   check=True, env=env)
    for path, content in files.items():
        full = os.path.join(tmp, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8") as fh:
            fh.write(content)
    subprocess.run(["git", "-C", tmp, "add", "-A"], check=True, env=env)
    subprocess.run(["git", "-C", tmp, "commit", "-qm", "fixture"],
                   check=True, env=env)
    return os.path.join(tmp, ".git")


class BrainGraphTest(unittest.TestCase):
    def setUp(self):
        self._old = brain.BRAIN_GIT_DIR
        brain._cache.update(commit=None, payloads={})

    def tearDown(self):
        brain.BRAIN_GIT_DIR = self._old
        brain._cache.update(commit=None, payloads={})

    def graph(self, files, tenant=None, owner=True):
        brain.BRAIN_GIT_DIR = make_repo(files)
        payload, err = brain.build_graph(tenant=tenant, owner=owner)
        self.assertIsNone(err)
        return payload

    def test_excluded_folders_and_links_dropped(self):
        p = self.graph({
            "00-Home.md": "---\ntitle: Home\ntags: [moc]\n---\n"
                          "[[00-Alex MOC]] [[00-Decisions MOC]] [[Note A]]",
            "01-Alex/00-Alex MOC.md": "personal",
            "06-Decisions/00-Decisions MOC.md": "decision",
            "02-Company/Note A.md": "hello",
            ".obsidian/config.md": "cfg",
        })
        ids = [n["id"] for n in p["nodes"]]
        self.assertEqual(sorted(ids),
                         ["00-Home.md", "02-Company/Note A.md"])
        # 01-Alex + 06-Decisions + .obsidian
        self.assertEqual(p["counts"]["excluded"]["folder"], 3)
        self.assertEqual(p["counts"]["excluded"]["links"], 2)
        self.assertEqual(p["counts"]["ghosts"], 0)

    def test_secret_filename_and_content_excluded(self):
        p = self.graph({
            "00-Home.md": "home [[api-token]] [[Leaky]] [[Clean]]",
            "02-Company/api-token.md": "x",
            "02-Company/Leaky.md": "password: hunter2secret",
            "02-Company/Clean.md": "no secrets in this vault, ever",
        })
        titles = [n["title"] for n in p["nodes"]]
        self.assertIn("Clean", titles)
        self.assertNotIn("Leaky", titles)
        self.assertEqual(p["counts"]["excluded"]["secret"], 2)
        self.assertEqual(p["counts"]["ghosts"], 0)

    def test_ghost_and_alias_heading_links(self):
        p = self.graph({
            "00-Home.md": "[[Missing Note]] [[Note A#Section|alias]]",
            "02-Company/Note A.md": "a",
        })
        self.assertEqual(p["counts"]["ghosts"], 1)
        ghost = [n for n in p["nodes"] if n["ghost"]][0]
        self.assertEqual(ghost["title"], "Missing Note")
        self.assertEqual(p["counts"]["wikilinks"], 2)

    def test_structural_moc_edges_separate_kind(self):
        p = self.graph({
            "03-Mentors/00-Mentors MOC.md": "---\ntags: [moc]\n---\nmoc",
            "03-Mentors/Mentor 01.md": "m1",
        })
        kinds = {(e["source"], e["target"], e["kind"])
                 for e in p["edges"]}
        self.assertIn(("03-Mentors/00-Mentors MOC.md",
                       "03-Mentors/Mentor 01.md", "structural"), kinds)

    def test_missing_mirror_is_honest_error(self):
        brain.BRAIN_GIT_DIR = "/nonexistent/brain.git"
        payload, err = brain.build_graph(owner=True)
        self.assertIsNone(payload)
        self.assertIn("unavailable", err)


TENANT_FILES = {
    "00-Home.md": "adiba home [[Shared Note]]",
    "02-Company/Adiba Legacy.md": "legacy [[Beta Hidden Note]] "
                                 "[[Alpha Own]]",
    "01-Alex/Personal.md": "personal",
    "06-Decisions/Decision.md": "decision",
    "tenants/alpha/Alpha Own.md": "alpha [[Beta Hidden Note]] "
                                  "[[Shared Note]] [[Personal]] "
                                  "[[Decision]] [[Missing]]",
    "tenants/alpha/inbox/Alpha Inbox.md": "inbox",
    "tenants/alpha/01-Alex/Nested Personal.md": "nested personal",
    "tenants/beta/Beta Hidden Note.md": "beta only",
    "tenants/adiba/Adiba Tenant.md": "adiba tenant folder",
    "shared/Shared Note.md": "for everyone [[Beta Hidden Note]]",
}


class BrainTenantScopeTest(BrainGraphTest):
    """A-to-Z ধাপ ৬: tenant শুধু নিজের folder + shared/ দেখবে।"""

    def ids(self, payload):
        return sorted(n["id"] for n in payload["nodes"] if not n["ghost"])

    def test_other_tenant_sees_only_own_and_shared(self):
        p = self.graph(TENANT_FILES, tenant="alpha", owner=False)
        self.assertEqual(self.ids(p), [
            "shared/Shared Note.md",
            "tenants/alpha/Alpha Own.md",
            "tenants/alpha/inbox/Alpha Inbox.md",
        ])
        blob = str(p)
        for leaked in ("Beta Hidden Note", "Adiba Legacy", "00-Home",
                       "Personal", "Decision", "Adiba Tenant",
                       "tenants/beta", "02-Company"):
            self.assertNotIn(leaked, blob)
        self.assertEqual(p["tenant_scope"], "alpha")
        # অন্য tenant-এর সংখ্যাও count-এ নয়।
        self.assertEqual(p["counts"]["excluded"]["folder"], 0)

    def test_adiba_tenant_legacy_plus_own_not_other_tenants(self):
        p = self.graph(TENANT_FILES, tenant="adiba", owner=False)
        self.assertIn("02-Company/Adiba Legacy.md", self.ids(p))
        self.assertIn("tenants/adiba/Adiba Tenant.md", self.ids(p))
        self.assertIn("shared/Shared Note.md", self.ids(p))
        self.assertNotIn("Beta Hidden Note", str(p))
        self.assertNotIn("Alpha Own", str(p))

    def test_owner_sees_all_except_personal_decision(self):
        p = self.graph(TENANT_FILES, owner=True)
        self.assertIn("tenants/beta/Beta Hidden Note.md", self.ids(p))
        self.assertIn("tenants/alpha/Alpha Own.md", self.ids(p))
        self.assertNotIn("Personal", str(p))
        self.assertNotIn("06-Decisions", str(p))

    def test_no_tenant_fail_closed(self):
        p = self.graph(TENANT_FILES, tenant=None, owner=False)
        self.assertEqual(p["counts"]["notes"], 0)
        p = self.graph(TENANT_FILES, tenant="../beta", owner=False)
        self.assertEqual(p["counts"]["notes"], 0)

    def test_cache_is_per_tenant(self):
        brain.BRAIN_GIT_DIR = make_repo(TENANT_FILES)
        a, _ = brain.build_graph(tenant="alpha", owner=False)
        b, _ = brain.build_graph(tenant="beta", owner=False)
        self.assertNotEqual(self.ids(a), self.ids(b))
        self.assertIn("tenants/beta/Beta Hidden Note.md", self.ids(b))
        self.assertNotIn("Alpha Own", str(b))


class BrainWriteInboxTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="brain-inbox-test-")

    def test_write_own_inbox_only(self):
        rel = brain.write_inbox("alpha", "Hello Note.md", "hi",
                                inbox_dir=self.dir)
        self.assertEqual(rel, "tenants/alpha/inbox/Hello Note.md")
        self.assertTrue(os.path.exists(
            os.path.join(self.dir, "alpha", "inbox", "Hello Note.md")))
        self.assertFalse(os.path.exists(os.path.join(self.dir, "beta")))

    def test_traversal_and_bad_names_refused(self):
        for name in ("../beta/Evil.md", "..\\Evil.md", "/abs.md",
                     "sub/Note.md", ".hidden.md", "Note.txt",
                     "api-token.md", "a..b.md", ""):
            with self.assertRaises(brain.InboxWriteError, msg=name):
                brain.write_inbox("alpha", name, "x", inbox_dir=self.dir)
        for tenant in ("../beta", "beta/alpha", "", "ALPHA", "a"):
            with self.assertRaises(brain.InboxWriteError, msg=tenant):
                brain.write_inbox(tenant, "Note.md", "x",
                                  inbox_dir=self.dir)

    def test_no_overwrite_and_no_secret_content(self):
        brain.write_inbox("alpha", "Note.md", "one", inbox_dir=self.dir)
        with self.assertRaises(brain.InboxWriteError) as ctx:
            brain.write_inbox("alpha", "Note.md", "two",
                              inbox_dir=self.dir)
        self.assertEqual(ctx.exception.status, 409)
        with self.assertRaises(brain.InboxWriteError):
            brain.write_inbox("alpha", "Leak.md",
                              "password: hunter2secret",
                              inbox_dir=self.dir)


if __name__ == "__main__":
    unittest.main(verbosity=2)
