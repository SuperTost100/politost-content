"""Bundle validation — asset cross-check (BF-16, mirrors BF-11)."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from ptsb_pack.validate import load_smartbook_config


def _write_bundle(
    bundle_dir: Path,
    *,
    chapter_md: str,
    assets: dict[str, bytes] | None = None,
    extras: dict[str, str] | None = None,
    meta: dict | None = None,
) -> None:
    config = {
        "id": "test-book",
        "title": "Test",
        "chapters": [{"file": "ch01.md", "number": 1}],
        **(meta or {}),
    }
    (bundle_dir / "chapters").mkdir(parents=True, exist_ok=True)
    (bundle_dir / "smartbook.json").write_text(json.dumps(config), encoding="utf-8")
    (bundle_dir / "chapters" / "ch01.md").write_text(chapter_md, encoding="utf-8")
    for name, raw in (extras or {}).items():
        (bundle_dir / name).write_text(raw, encoding="utf-8")
    for rel, data in (assets or {}).items():
        path = bundle_dir / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)


def test_fails_when_chapter_refs_missing_asset(tmp_path: Path) -> None:
    _write_bundle(
        tmp_path,
        chapter_md='## p1 | Intro\n\n:::image{src="assets/foo.png" alt="Fig"}\n:::\n',
    )
    with pytest.raises(ValueError, match=r"ch01\.md: asset mancante: assets/foo\.png"):
        load_smartbook_config(tmp_path)


def test_passes_when_referenced_asset_exists(tmp_path: Path) -> None:
    _write_bundle(
        tmp_path,
        chapter_md='## p1 | Intro\n\n:::image{src="assets/foo.png" alt="Fig"}\n:::\n',
        assets={"assets/foo.png": b"\x89PNG"},
    )
    config = load_smartbook_config(tmp_path)
    assert config["id"] == "test-book"


def test_fails_when_esercizi_refs_missing_asset(tmp_path: Path) -> None:
    _write_bundle(
        tmp_path,
        chapter_md="## p1 | Intro\n\nNo images here.\n",
        extras={
            "esercizi.md": '## Esercizi\n\n:::image{src="assets/missing.png" alt="Fig"}\n:::\n',
        },
    )
    with pytest.raises(ValueError, match=r"esercizi\.md: asset mancante: assets/missing\.png"):
        load_smartbook_config(tmp_path)


def test_cli_validate_exits_one_on_missing_asset(tmp_path: Path) -> None:
    _write_bundle(
        tmp_path,
        chapter_md='## p1 | Intro\n\n:::image{src="assets/foo.png" alt="Fig"}\n:::\n',
    )
    result = subprocess.run(
        [sys.executable, "-m", "ptsb_pack.cli", "validate", str(tmp_path)],
        check=False,
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    assert result.returncode == 1
    assert "asset mancante: assets/foo.png" in result.stderr


def test_rejects_markdown_image(tmp_path: Path) -> None:
    _write_bundle(tmp_path, chapter_md="## p1 | Intro\n\n![](assets/missing.png)\n")
    with pytest.raises(ValueError, match=":::image"):
        load_smartbook_config(tmp_path)


def test_rejects_prose_that_only_contains_the_letters(tmp_path: Path) -> None:
    _write_bundle(tmp_path, chapter_md="This mentions ## p but has no header.\n")
    with pytest.raises(ValueError, match="nessun paragrafo"):
        load_smartbook_config(tmp_path)


def test_rejects_chapter_path_escape(tmp_path: Path) -> None:
    _write_bundle(tmp_path, chapter_md="## p1 | Intro\n")
    outside = tmp_path / "outside.md"
    outside.write_text("## p1 | Secret\n", encoding="utf-8")
    config_path = tmp_path / "smartbook.json"
    config = json.loads(config_path.read_text(encoding="utf-8"))
    config["chapters"][0]["file"] = "../outside.md"
    config_path.write_text(json.dumps(config), encoding="utf-8")
    with pytest.raises(ValueError, match="non valido"):
        load_smartbook_config(tmp_path)


def test_rejects_orphan_chapter(tmp_path: Path) -> None:
    _write_bundle(tmp_path, chapter_md="## p1 | Intro\n")
    (tmp_path / "chapters" / "orphan.md").write_text("## p1 | Extra\n", encoding="utf-8")
    with pytest.raises(ValueError, match="non elencato"):
        load_smartbook_config(tmp_path)


def test_rejects_bad_grafico_type(tmp_path: Path) -> None:
    _write_bundle(
        tmp_path,
        chapter_md="## p1 | Intro\n",
        extras={"grafici.json": json.dumps([{"id": "g", "title": "G", "type": "not-a-real-type", "config": {}}])},
    )
    with pytest.raises(ValueError, match="type non valido"):
        load_smartbook_config(tmp_path)


def test_pack_writes_access_into_smartbook_json(tmp_path: Path) -> None:
    import io
    import zipfile

    from ptsb_pack.pack import pack_plain

    bundle = tmp_path / "bundle"
    _write_bundle(bundle, chapter_md="## p1 | Intro\n")
    source = json.loads((bundle / "smartbook.json").read_text(encoding="utf-8"))
    assert "access" not in source
    blob = pack_plain(bundle, access="licensed")
    with zipfile.ZipFile(io.BytesIO(blob)) as zf:
        packed = json.loads(zf.read("smartbook.json"))
        manifest = json.loads(zf.read("ptsb.json"))
    assert packed["access"] == "licensed"
    assert manifest["access"] == "licensed"
    assert "access" not in json.loads((bundle / "smartbook.json").read_text(encoding="utf-8"))


def test_accepts_book_metadata(tmp_path: Path) -> None:
    meta = {"authors": ["Ada Rossi"], "version": "1.2.0", "specVersion": "1.1"}
    _write_bundle(tmp_path, chapter_md="## p1 | Intro\n\nTesto.\n", meta=meta)
    assert load_smartbook_config(tmp_path)["authors"] == ["Ada Rossi"]


@pytest.mark.parametrize(
    ("meta", "pattern"),
    [
        ({"authors": "Ada Rossi"}, "authors deve essere una lista"),
        ({"authors": ["Ada", " "]}, "ogni voce di authors"),
        ({"version": 2}, "version deve essere"),
        ({"specVersion": "1"}, "specVersion deve avere"),
    ],
)
def test_rejects_bad_book_metadata(tmp_path: Path, meta: dict, pattern: str) -> None:
    _write_bundle(tmp_path, chapter_md="## p1 | Intro\n\nTesto.\n", meta=meta)
    with pytest.raises(ValueError, match=pattern):
        load_smartbook_config(tmp_path)


@pytest.mark.parametrize("leak", ["</markdown>", "</invoke>", '<parameter name="content">', "</function_calls>"])
def test_rejects_leftover_generator_markup(tmp_path: Path, leak: str) -> None:
    _write_bundle(tmp_path, chapter_md=f"## p1 | Intro\n\nTesto.\n{leak}\n")
    with pytest.raises(ValueError, match=r"ch01\.md, riga 4: markup del generatore"):
        load_smartbook_config(tmp_path)


def test_rejects_generator_markup_in_esami(tmp_path: Path) -> None:
    _write_bundle(
        tmp_path, chapter_md="## p1 | Intro\n\nTesto.\n", extras={"esami.md": "---\ntype: esami\n---\n</invoke>\n"}
    )
    with pytest.raises(ValueError, match=r"esami\.md, riga 4"):
        load_smartbook_config(tmp_path)


def test_allows_angle_brackets_in_prose_and_math(tmp_path: Path) -> None:
    _write_bundle(
        tmp_path, chapter_md="## p1 | Intro\n\nSe $a<b$ e $c>d$, il <markdown-it> parser non conta: <parameters>.\n"
    )
    load_smartbook_config(tmp_path)


@pytest.mark.parametrize(
    ("rel", "size", "pattern"),
    [
        ("assets/fig.gif", 10, "formato immagine non ammesso"),
        ("assets/my fig.png", 10, "percorso immagine non valido"),
        ("assets/big.png", 2 * 1024 * 1024 + 1, "immagine troppo grande"),
    ],
)
def test_rejects_assets_the_reader_refuses(tmp_path: Path, rel: str, size: int, pattern: str) -> None:
    _write_bundle(
        tmp_path,
        chapter_md=f'## p1 | Intro\n\n:::image{{src="{rel}" alt="Fig"}}\n:::\n',
        assets={rel: b"\0" * size},
    )
    with pytest.raises(ValueError, match=pattern):
        load_smartbook_config(tmp_path)


@pytest.mark.parametrize(
    ("chapters", "pattern"),
    [
        ([{"file": "ch01.md", "number": 1}, {"file": "ch01.md", "number": 2}], "file ripetuto"),
        ([{"file": "ch01.md", "number": "1"}], "intero positivo"),
        (["ch01.md"], "non è un oggetto"),
        ([{"file": "ch01.md", "number": 1, "id": []}, {"file": "ch02.md", "number": 2, "id": []}], "id ripetuto"),
    ],
)
def test_rejects_bad_chapter_entries(tmp_path: Path, chapters: list, pattern: str) -> None:
    _write_bundle(tmp_path, chapter_md="## p1 | Intro\n", meta={"chapters": chapters})
    with pytest.raises(ValueError, match=pattern):
        load_smartbook_config(tmp_path)


def test_cli_reports_non_object_config_without_traceback(tmp_path: Path) -> None:
    (tmp_path / "smartbook.json").write_text("[]", encoding="utf-8")
    result = subprocess.run(
        [sys.executable, "-m", "ptsb_pack.cli", "validate", str(tmp_path)],
        check=False,
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    assert result.returncode == 1
    assert "atteso un oggetto JSON" in result.stderr
    assert "Traceback" not in result.stderr


def test_pack_writes_lf_and_the_package_version(tmp_path: Path) -> None:
    import io
    import zipfile

    from ptsb_pack import __version__
    from ptsb_pack.pack import pack_plain

    _write_bundle(tmp_path, chapter_md="## p1 | Intro\n\nTesto.\n")
    (tmp_path / "chapters" / "ch01.md").write_bytes(b"## p1 | Intro\r\n\r\nTesto.\r\n")
    with zipfile.ZipFile(io.BytesIO(pack_plain(tmp_path))) as zf:
        assert zf.read("chapters/ch01.md") == b"## p1 | Intro\n\nTesto.\n"
        assert json.loads(zf.read("ptsb.json"))["producer"] == f"ptsb-pack/{__version__}"


def test_accepts_a_chapter_number_written_as_1_0(tmp_path: Path) -> None:
    _write_bundle(tmp_path, chapter_md="## p1 | Intro\n", meta={"chapters": [{"file": "ch01.md", "number": 1.0}]})
    assert load_smartbook_config(tmp_path)["chapters"][0]["number"] == 1


@pytest.mark.parametrize("name", ["chapters/ch01.md", "esercizi.md", "esami.md"])
def test_rejects_frontmatter_that_swallows_content(tmp_path: Path, name: str) -> None:
    _write_bundle(tmp_path, chapter_md="## p1 | Intro\n\nTesto.\n")
    swallowing = {
        "chapters/ch01.md": "---\nchapter: 1\ntitle: T\n---x\n\n## p1 | Uno\n\nTesto.\n\n---\n\n## p2 | Due\n\nAltro.\n",
        "esercizi.md": '---\ntype: esercizi\n---x\n:::exercise{id="E1" chapter="1"}\nQ\n:::\n\n---\n',
        "esami.md": '---\ntype: esami\n---x\n:::exercise{id="E1" chapter="1"}\nQ\n:::\n\n---\n',
    }
    (tmp_path / name).write_text(swallowing[name], encoding="utf-8")
    with pytest.raises(ValueError, match="frontmatter non si chiude"):
        load_smartbook_config(tmp_path)


@pytest.mark.parametrize("space", ["\ufeff", "\u00a0"])
def test_rejects_swallowing_frontmatter_whose_opening_ends_in_js_whitespace(tmp_path: Path, space: str) -> None:
    # content-core reads "---" followed by any JavaScript whitespace as the opening line, U+FEFF included.
    chapter = f"---{space}\nchapter: 1\ntitle: T\n---x\n\n## p1 | Uno\n\nTesto.\n\n---\n\nAltro.\n"
    _write_bundle(tmp_path, chapter_md=chapter)
    with pytest.raises(ValueError, match="frontmatter non si chiude"):
        load_smartbook_config(tmp_path)


def test_a_python_only_space_does_not_open_a_frontmatter(tmp_path: Path) -> None:
    # Python's \s also matches U+001C, which content-core does not read as a space: no frontmatter, so it stays valid.
    _write_bundle(tmp_path, chapter_md="---\x1c\nchapter: 1\n---x\n\n## p1 | Uno\n\nTesto.\n\n---\n\nAltro.\n")
    load_smartbook_config(tmp_path)


def test_rejects_swallowing_frontmatter_after_a_byte_order_mark(tmp_path: Path) -> None:
    # The reader's TextDecoder drops the BOM, so it sees the frontmatter and refuses the book.
    _write_bundle(
        tmp_path, chapter_md="\ufeff---\nchapter: 1\ntitle: T\n---x\n\n## p1 | Uno\n\nTesto.\n\n---\n\nAltro.\n"
    )
    with pytest.raises(ValueError, match="frontmatter non si chiude"):
        load_smartbook_config(tmp_path)


@pytest.mark.parametrize("sep", ["\u2028", "\u2029"])
def test_a_unicode_line_separator_does_not_start_a_frontmatter_line(tmp_path: Path, sep: str) -> None:
    _write_bundle(tmp_path, chapter_md=f"---\nchapter: 1\ntitle: T{sep}:::note\n---\n\n## p1 | Uno\n\nTesto.\n")
    load_smartbook_config(tmp_path)


def test_a_non_ascii_digit_is_not_a_paragraph_heading(tmp_path: Path) -> None:
    # content-core's JavaScript \d matches only 0-9, so it accepts this frontmatter line.
    _write_bundle(tmp_path, chapter_md="---\nchapter: 1\ntitle: T\n## p\u0661 | nota\n---\n\n## p1 | Uno\n\nTesto.\n")
    load_smartbook_config(tmp_path)


@pytest.mark.parametrize("sep", ["\u2028", "\u2029"])
def test_rejects_a_swallowed_heading_after_a_unicode_line_separator(tmp_path: Path, sep: str) -> None:
    # content-core's PARA_HEADER uses the m flag, so the parser reads a heading after U+2028 or U+2029.
    chapter = f"---\nchapter: 1\ntitle: T\n---x\n{sep}## p1 | Uno\n\nTesto.\n\n---\n\n## p2 | Due\n\nAltro.\n"
    _write_bundle(tmp_path, chapter_md=chapter)
    with pytest.raises(ValueError, match="frontmatter non si chiude"):
        load_smartbook_config(tmp_path)


def test_accepts_closed_frontmatter_before_a_rule(tmp_path: Path) -> None:
    _write_bundle(tmp_path, chapter_md="---\nchapter: 1\ntitle: T\n---\n\n## p1 | Uno\n\nTesto.\n\n---\n\nAltro.\n")
    load_smartbook_config(tmp_path)


SVG_NS = 'xmlns="http://www.w3.org/2000/svg"'


@pytest.mark.parametrize(
    ("svg", "pattern"),
    [
        (f"<svg {SVG_NS}><script>alert(1)</script></svg>", "script"),
        (f'<svg {SVG_NS} onload="alert(1)"/>', "onload"),
        (f'<svg {SVG_NS}><use href="https://example.com/x.svg#p"/></svg>', "fuori dal file"),
        (f'<svg {SVG_NS}><rect fill="url(https://example.com/g)"/></svg>', "carica"),
        (f"<svg {SVG_NS}><style>@import 'x.css';</style></svg>", "@import"),
        (f'<svg {SVG_NS}><rect fill="\\75 rl(x)"/></svg>', "escape"),
        (f"<!DOCTYPE svg><svg {SVG_NS}/>", "DOCTYPE"),
        (f'<?xml-stylesheet href="a.css"?><svg {SVG_NS}/>', "istruzione"),
        ("<svg/>", "<svg"),
        (f"<svg {SVG_NS}><rect></svg>", "ben formato"),
        (f'<svg {SVG_NS}><use href="#x\\y"/></svg>', "escape"),
        # content-core lowercases attribute names, so HREF is a reference too.
        (f'<svg {SVG_NS} xmlns:m="urn:m"><metadata m:HREF="label"/></svg>', "fuori dal file"),
        # JavaScript's trim() keeps U+0085, so content-core reads this reference as "\x85#p".
        (f'<svg {SVG_NS}><use href="&#x85;#p"/></svg>', "fuori dal file"),
    ],
)
def test_rejects_unsafe_svg(tmp_path: Path, svg: str, pattern: str) -> None:
    _write_bundle(
        tmp_path,
        chapter_md='## p1 | Intro\n\n:::image{src="assets/a.svg" alt="Fig"}\n:::\n',
        assets={"assets/a.svg": svg.encode("utf-8")},
    )
    with pytest.raises(ValueError, match=pattern):
        load_smartbook_config(tmp_path)


def test_accepts_a_plain_svg_drawing(tmp_path: Path) -> None:
    svg = f"""<?xml version="1.0" encoding="UTF-8"?>
<svg {SVG_NS} xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">
  <style><![CDATA[ .a {{ fill: url(#g); }} ]]></style>
  <defs><linearGradient id="g"><stop offset="0"/></linearGradient><path id="p" d="M0 0L1 1"/></defs>
  <use xlink:href="#p" filter="url(#f)"/><filter id="f"><feGaussianBlur stdDeviation="1"/></filter>
  <image href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/>
  <text>a &lt; b</text>
</svg>"""
    _write_bundle(
        tmp_path,
        chapter_md='## p1 | Intro\n\n:::image{src="assets/a.svg" alt="Fig"}\n:::\n',
        assets={"assets/a.svg": svg.encode("utf-8")},
    )
    load_smartbook_config(tmp_path)


@pytest.mark.parametrize(
    "markup",
    [
        '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>',
        '<?xml-stylesheet href="https://example.com/a.css"?><svg xmlns="http://www.w3.org/2000/svg"/>',
    ],
)
def test_refuses_utf16_without_a_byte_order_mark(tmp_path: Path, markup: str) -> None:
    # content-core reads a file without a BOM as UTF-8, so neither package may parse these bytes as UTF-16.
    svg = ('<?xml version="1.0" encoding="UTF-16"?>' + markup).encode("utf-16-le")
    _write_bundle(
        tmp_path,
        chapter_md='## p1 | Intro\n\n:::image{src="assets/a.svg" alt="Fig"}\n:::\n',
        assets={"assets/a.svg": svg},
    )
    with pytest.raises(ValueError, match="ben formato"):
        load_smartbook_config(tmp_path)


@pytest.mark.parametrize(
    ("svg", "message"),
    [
        (
            f'<svg {SVG_NS}><rect fill="url(https://example.com/x.svg#g) red"/></svg>',
            "carica una risorsa esterna da url(https://example.com/x.svg#g) in fill=",
        ),
        (
            f'<svg {SVG_NS}><style>rect {{ fill: url( "//example.com/g" ) }}</style></svg>',
            "carica una risorsa esterna da url(//example.com/g) in <style>",
        ),
    ],
)
def test_names_the_external_url_alone_in_the_message(svg: str, message: str) -> None:
    from ptsb_pack.validate import _svg_errors

    assert _svg_errors(svg.encode()) == [message]


def test_checks_an_svg_used_many_times_once(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from ptsb_pack import validate

    calls = []
    monkeypatch.setattr(validate, "_svg_errors", lambda data: calls.append(data) or [])
    _write_bundle(
        tmp_path,
        chapter_md="## p1 | Intro\n\n" + ':::image{src="assets/a.svg" alt="Fig"}\n:::\n\n' * 3,
        assets={"assets/a.svg": f"<svg {SVG_NS}/>".encode()},
    )
    load_smartbook_config(tmp_path)
    assert len(calls) == 1


def test_svg_check_is_linear_in_local_url_references() -> None:
    import time

    from ptsb_pack.validate import _svg_errors

    # Just under the 2 MiB asset limit. Copying the rest of the CSS at each url( took 5 s here.
    style = "url(#g)" * (1900 * 1024 // 7)
    svg = f'<svg {SVG_NS}><rect style="{style}"/></svg>'.encode()
    start = time.perf_counter()
    assert _svg_errors(svg) == []
    assert time.perf_counter() - start < 1.0
