"""Tests for per-book CEK wrap isolation."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from cryptography.exceptions import InvalidTag

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from ptsb_pack.crypto import unwrap_cek, wrap_cek


@pytest.fixture
def master_secret() -> str:
    return "test-master-secret-for-unit-tests"


def test_per_book_wrap_keys_are_isolated(master_secret: str) -> None:
    cek = os.urandom(32)
    wrap_iv_a, wrapped_a = wrap_cek(master_secret, cek, "book-a")
    wrap_iv_b, wrapped_b = wrap_cek(master_secret, cek, "book-b")

    import base64

    iv_a = base64.b64decode(wrap_iv_a)
    iv_b = base64.b64decode(wrap_iv_b)
    key_a = base64.b64decode(wrapped_a)
    key_b = base64.b64decode(wrapped_b)

    assert unwrap_cek(master_secret, iv_a, key_a, "book-a") == cek
    assert unwrap_cek(master_secret, iv_b, key_b, "book-b") == cek

    with pytest.raises(InvalidTag):
        unwrap_cek(master_secret, iv_a, key_a, "book-b")

    with pytest.raises(InvalidTag):
        unwrap_cek(master_secret, iv_b, key_b, "book-a")


def test_truncated_header_raises() -> None:
    from ptsb_pack.crypto import parse_encrypted_container

    data = b"PTSB" + bytes([1, 1, 0xFF, 0xF0]) + b'{"id":"x"}'
    with pytest.raises(ValueError, match="troncato"):
        parse_encrypted_container(data)


def test_header_is_authenticated(master_secret: str) -> None:
    from ptsb_pack.crypto import build_encrypted_container, unwrap_and_decrypt

    blob = build_encrypted_container(
        b"PK\x03\x04zip",
        header={"id": "book-a", "title": "A", "access": "licensed"},
        master_secret=master_secret,
    )
    assert unwrap_and_decrypt(blob, master_secret) == b"PK\x03\x04zip"
    flipped = blob.replace(b"licensed", b"publicxx")
    with pytest.raises(InvalidTag):
        unwrap_and_decrypt(flipped, master_secret)
