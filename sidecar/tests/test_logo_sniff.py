"""Which files count as an SVG logo; the cases are shared with Rust (`zettel_core::files`)."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from invoice.logo import image_format, is_svg

CASES = json.loads((Path(__file__).parent / "fixtures" / "svg-sniff.json").read_text(encoding="utf-8"))["cases"]


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_an_svg_is_known_by_its_root_element(case):
    data = (case["before"] + "x" * case["pad"] + case["after"]).encode("utf-8")

    assert is_svg(data) is case["svg"]
    assert (image_format(data) == "svg") is case["svg"]
