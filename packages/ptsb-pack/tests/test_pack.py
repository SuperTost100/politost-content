"""pack, inspect and the CLI flags that choose the secret and the access level."""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from ptsb_pack.inspect import inspect_file  # noqa: E402
from ptsb_pack.pack import MAX_ZIP_FILE_BYTES, MAX_ZIP_FILES, pack_encrypted, pack_plain  # noqa: E402

# Made-up values: these tests never touch a real secret.
FAKE_SECRET = "fake-secret-for-tests-0123456789abcdef"
OTHER_FAKE_SECRET = "other-fake-secret-for-tests-0123456789"


def _write_book(bundle: Path, **config: object) -> None:
    (bundle / "chapters").mkdir(parents=True, exist_ok=True)
    (bundle / "chapters" / "ch01.md").write_text("## p1 | Intro\n\nTesto.\n", encoding="utf-8")
    full = {"id": "test-book", "title": "Test", "chapters": [{"file": "ch01.md", "number": 1}], **config}
    (bundle / "smartbook.json").write_text(json.dumps(full), encoding="utf-8")


def _cli(*args: str, env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    clean = {k: v for k, v in os.environ.items() if not k.startswith("PTSB_")}
    return subprocess.run(
        [sys.executable, "-m", "ptsb_pack.cli", *args],
        capture_output=True,
        text=True,
        cwd=ROOT,
        env={**clean, **env},
    )


def _packed_access(blob: bytes) -> tuple[str, str]:
    with zipfile.ZipFile(io.BytesIO(blob)) as zf:
        return json.loads(zf.read("ptsb.json"))["access"], json.loads(zf.read("smartbook.json"))["access"]


def test_inspect_refuses_a_member_that_inflates_past_the_limit(tmp_path: Path) -> None:
    path = tmp_path / "bomb.ptsb"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("smartbook.json", b"{" + b" " * MAX_ZIP_FILE_BYTES + b"}")
    with pytest.raises(ValueError, match="troppo grande"):
        inspect_file(path)


def test_inspect_refuses_too_many_files(tmp_path: Path) -> None:
    path = tmp_path / "many.ptsb"
    with zipfile.ZipFile(path, "w") as zf:
        for i in range(MAX_ZIP_FILES + 1):
            zf.writestr(f"f{i}.txt", b"")
    with pytest.raises(ValueError, match="Troppi file"):
        inspect_file(path)


def test_inspect_reads_a_normal_package(tmp_path: Path) -> None:
    bundle = tmp_path / "book"
    _write_book(bundle)
    path = tmp_path / "book.ptsb"
    path.write_bytes(pack_plain(bundle))
    info = inspect_file(path)
    assert info["id"] == "test-book"
    assert info["access"] == "public"


def test_pack_keeps_the_access_the_book_declares(tmp_path: Path) -> None:
    bundle = tmp_path / "book"
    _write_book(bundle, access="licensed")
    assert _packed_access(pack_plain(bundle)) == ("licensed", "licensed")


def test_cli_pack_without_access_flag_keeps_the_book_access(tmp_path: Path) -> None:
    bundle = tmp_path / "book"
    _write_book(bundle, access="licensed")
    out = tmp_path / "book.ptsb"
    result = _cli("pack", str(bundle), "--out", str(out), env={})
    assert result.returncode == 0, result.stderr
    assert _packed_access(out.read_bytes()) == ("licensed", "licensed")


def test_cli_access_flag_overrides_the_book(tmp_path: Path) -> None:
    bundle = tmp_path / "book"
    _write_book(bundle, access="licensed")
    out = tmp_path / "book.ptsb"
    result = _cli("pack", str(bundle), "--out", str(out), "--access", "public", env={})
    assert result.returncode == 0, result.stderr
    assert _packed_access(out.read_bytes()) == ("public", "public")


def test_pack_refuses_an_unknown_access_value(tmp_path: Path) -> None:
    bundle = tmp_path / "book"
    _write_book(bundle, access="private")
    with pytest.raises(ValueError, match="access"):
        pack_plain(bundle)


def test_cli_unset_env_secret_does_not_fall_back(tmp_path: Path) -> None:
    bundle = tmp_path / "book"
    _write_book(bundle)
    out = tmp_path / "book.ptsb"
    result = _cli(
        "pack",
        str(bundle),
        "--out",
        str(out),
        "--encrypt",
        "--master-secret",
        "@env:PTSB_TEST_UNSET_SECRET",
        env={"PTSB_MASTER_SECRET": OTHER_FAKE_SECRET},
    )
    assert result.returncode == 1
    assert "PTSB_TEST_UNSET_SECRET" in result.stderr
    assert OTHER_FAKE_SECRET not in result.stderr + result.stdout
    assert not out.exists()


def test_cli_reads_the_named_variable(tmp_path: Path) -> None:
    bundle = tmp_path / "book"
    _write_book(bundle)
    out = tmp_path / "book.ptsb"
    result = _cli(
        "pack",
        str(bundle),
        "--out",
        str(out),
        "--encrypt",
        "--master-secret",
        "@env:PTSB_TEST_SECRET",
        env={"PTSB_TEST_SECRET": FAKE_SECRET},
    )
    assert result.returncode == 0, result.stderr
    assert inspect_file(out)["encrypted"] is True


def test_cli_falls_back_only_without_the_flag(tmp_path: Path) -> None:
    bundle = tmp_path / "book"
    _write_book(bundle)
    out = tmp_path / "book.ptsb"
    result = _cli("pack", str(bundle), "--out", str(out), "--encrypt", env={"PTSB_MASTER_SECRET": FAKE_SECRET})
    assert result.returncode == 0, result.stderr
    assert out.exists()


def test_pack_refuses_a_short_secret(tmp_path: Path) -> None:
    bundle = tmp_path / "book"
    _write_book(bundle)
    with pytest.raises(ValueError, match="32"):
        pack_encrypted(bundle, master_secret="short-fake-secret")
