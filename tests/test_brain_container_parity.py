#!/usr/bin/env python3
"""Brain mirror container parity regression (2026-12-06).

Root cause of Hermes re-probe 503: Caddy primary is the API container
(8094), but compose did not mount the Brain vault mirror and the slim
image had no git CLI, so brain.py could not read the mirror HEAD.
Static guard so the parity cannot silently regress again.
Board: brain-mirror-503-fix-20261206.
"""
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
COMPOSE = (ROOT / "deploy" / "docker" / "compose.yaml").read_text()
DOCKERFILE = (ROOT / "deploy" / "docker" / "Dockerfile").read_text()
BRAIN = (ROOT / "api" / "brain.py").read_text()


class BrainContainerParityTest(unittest.TestCase):
    def test_brain_mirror_path_is_the_mounted_path(self):
        self.assertIn("/opt/adiba-backend/brain-vault.git", BRAIN)

    def test_compose_mounts_mirror_read_only(self):
        self.assertIn(
            "/opt/adiba-backend/brain-vault.git:"
            "/opt/adiba-backend/brain-vault.git:ro",
            COMPOSE)

    def test_image_installs_git_cli(self):
        self.assertIn("apt-get install -y --no-install-recommends git",
                      DOCKERFILE)


if __name__ == "__main__":
    unittest.main()
