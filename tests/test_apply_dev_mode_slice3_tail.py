"""Dev Mode Slice 3 apply script — CSS tail-preserve regression.

Checker verdict condition 1 (2026-12-06): homepage lane dev CSS
block-এর পরে append করায় পুরনো marker→EOF নিয়মে re-apply
চালালে homepage CSS মুছে যেত। Fix: marker→পরের section
marker/EOF পর্যন্ত সীমা, tail verbatim, --check changes none।
Board dev-mode-slice3-css-tail-preserve-20261206, checker
dev-mode-slice3-css-tail-preserve-checker-20261206।
"""
import hashlib
import importlib.util
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "teams/frontend/dev-mode-slice3" \
    / "apply_dev_mode_slice3.py"
BLOCK = (SCRIPT.parent / "dev-block.css").read_text(
    encoding="utf-8")
CSS = ROOT / "backend/api/dashboard.css"

spec = importlib.util.spec_from_file_location(
    "apply_dev_mode_slice3", SCRIPT)
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)

TAIL = ("\n/* ===== Homepage card polish (parallel lane) ===== */\n"
        ".home-card{color:red}\n"
        "\n/* ===== Card archive (parallel lane) ===== */\n"
        ".archive{color:blue}\n")


class TestCssTailPreserve(unittest.TestCase):
    def test_tail_preserved_verbatim_and_idempotent(self):
        text = ".base{color:black}\n" + BLOCK.rstrip("\n") \
            + "\n" + TAIL
        out, changed = mod.replace_css_block(text, BLOCK)
        self.assertFalse(changed)
        self.assertEqual(out, text)
        self.assertTrue(out.endswith(TAIL.lstrip("\n"))
                        or TAIL.strip() in out)

    def test_stale_dev_block_replaced_tail_kept(self):
        stale = mod.MARKER + " old ===== */\n.dev-old{x:1}\n"
        text = ".base{}\n" + stale + TAIL
        out, changed = mod.replace_css_block(text, BLOCK)
        self.assertTrue(changed)
        self.assertNotIn(".dev-old", out)
        self.assertIn(BLOCK.rstrip("\n"), out)
        self.assertIn(".home-card{color:red}", out)
        self.assertIn(".archive{color:blue}", out)
        # দ্বিতীয় apply byte-identical।
        out2, changed2 = mod.replace_css_block(out, BLOCK)
        self.assertFalse(changed2)
        self.assertEqual(out2, out)

    def test_eof_block_still_works(self):
        text = ".base{}\n" + BLOCK
        out, changed = mod.replace_css_block(text, BLOCK)
        self.assertFalse(changed)
        self.assertEqual(out, text)

    def test_refuses_missing_or_duplicate_marker(self):
        with self.assertRaises(SystemExit):
            mod.replace_css_block(".base{}\n", BLOCK)
        with self.assertRaises(SystemExit):
            mod.replace_css_block(BLOCK + BLOCK, BLOCK)

    def test_refuses_block_with_section_marker(self):
        bad = BLOCK + "\n/* ===== Sneaky section ===== */\n.x{}\n"
        with self.assertRaises(SystemExit):
            mod.replace_css_block(".base{}\n" + BLOCK, bad)

    def test_live_css_check_changes_none(self):
        """আসল dashboard.css-এ --check: changes none, file অক্ষত।"""
        before = hashlib.md5(CSS.read_bytes()).hexdigest()
        r = subprocess.run(
            [sys.executable, str(SCRIPT), "--check"],
            capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("changes: none (already applied)",
                      r.stdout)
        self.assertEqual(
            hashlib.md5(CSS.read_bytes()).hexdigest(), before)


if __name__ == "__main__":
    unittest.main()
