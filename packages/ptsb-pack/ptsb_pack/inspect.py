"""Inspect .ptsb files."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path
from typing import Any

from ptsb_pack.crypto import MAGIC, parse_encrypted_container
from ptsb_pack.pack import MAX_ZIP_FILE_BYTES, MAX_ZIP_FILES


def inspect_file(path: Path) -> dict[str, Any]:
    data = path.read_bytes()
    if data[:2] == b"PK":
        return _inspect_plain_zip(data)
    if data[:4] == MAGIC:
        return _inspect_encrypted(data)
    raise ValueError("Formato .ptsb non riconosciuto")


def _read_json(zf: zipfile.ZipFile, name: str) -> dict[str, Any]:
    # file_size comes from the archive, so the read is capped as well.
    if zf.getinfo(name).file_size > MAX_ZIP_FILE_BYTES:
        raise ValueError(f"{name} troppo grande (max {MAX_ZIP_FILE_BYTES} byte)")
    with zf.open(name) as f:
        raw = f.read(MAX_ZIP_FILE_BYTES + 1)
    if len(raw) > MAX_ZIP_FILE_BYTES:
        raise ValueError(f"{name} troppo grande (max {MAX_ZIP_FILE_BYTES} byte)")
    return json.loads(raw)


def _inspect_plain_zip(data: bytes) -> dict[str, Any]:
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        names = zf.namelist()
        if len(names) > MAX_ZIP_FILES:
            raise ValueError(f"Troppi file nel pacchetto ({len(names)}, max {MAX_ZIP_FILES})")
        ptsb = _read_json(zf, "ptsb.json") if "ptsb.json" in names else {}
        smartbook = _read_json(zf, "smartbook.json") if "smartbook.json" in names else {}
        return {
            "type": "plain_zip",
            "encrypted": False,
            "access": ptsb.get("access", smartbook.get("access", "public")),
            "id": smartbook.get("id"),
            "title": smartbook.get("title"),
            "authors": smartbook.get("authors"),
            "version": smartbook.get("version"),
            "specVersion": smartbook.get("specVersion", "1.0"),
            "formatVersion": ptsb.get("formatVersion"),
            "files": names,
        }


def _inspect_encrypted(data: bytes) -> dict[str, Any]:
    header, _, _ = parse_encrypted_container(data)
    return {
        "type": "encrypted",
        "encrypted": True,
        "access": header.get("access", "licensed"),
        "id": header.get("id"),
        "title": header.get("title"),
        "subject": header.get("subject"),
        "hasWrappedKey": bool(header.get("wrappedKey")),
    }
