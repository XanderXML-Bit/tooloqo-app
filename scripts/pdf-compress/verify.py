"""Inspect the downloaded files, not the objects passed into the compressor."""

import hashlib
import json
import math
import sys
from pathlib import Path

from pypdf import PdfReader, PdfWriter

FIELDS = ("/Title", "/Author", "/Subject", "/Keywords", "/Creator", "/Producer")
BATCHES = [("alder", "birch"), ("cedar", "larch"), ("equal",), ("one-byte",)]
MARKERS = {
    "alder": ["leaf", "seed"],
    "birch": ["bark", "root", "bud"],
    "cedar": ["cone", "ring"],
    "larch": ["needle", "shoot"],
}


def inventory(path):
    pdf = PdfReader(path, strict=True)
    packet = pdf.root_object["/Metadata"]
    pages = []
    for page in pdf.pages:
        links = []
        for ref in page.get("/Annots", []):
            annot = ref.get_object()
            action = annot["/A"]
            link = {
                "subtype": annot["/Subtype"],
                "rect": list(annot["/Rect"]),
                "action": action["/S"],
            }
            if action["/S"] == "/GoTo":
                dest, view = action["/D"]
                link.update(page=1 + pdf.get_page_number(dest.get_object()), view=view)
            else:
                link["uri"] = action["/URI"]
            links.append(link)
        pages.append(
            {"text": page.extract_text(), "box": list(page.mediabox), "links": links}
        )
    return {
        "bytes": path.stat().st_size,
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "info": dict(pdf.metadata),
        "xmp": {
            "title": pdf.xmp_metadata.dc_title,
            "packet_sha256": hashlib.sha256(packet.get_data()).hexdigest(),
        },
        "pages": pages,
    }


def check_source(name, before):
    tag = "cedar" if name in ("equal", "one-byte") else name
    info = {
        "/CreationDate": "D:20010203040506Z",
        "/ModDate": "D:20070809101112Z",
        "/FixtureID": f"{tag} ledger",
    }
    if tag in ("alder", "birch"):
        info.update({k: f"{tag} {k[1:].lower()}" for k in FIELDS})
        info["/Keywords"] = f"{tag} index"
    assert before["info"] == info and before["xmp"]["title"] == {
        "x-default": f"{tag} packet title"
    }
    assert len(before["pages"]) == len(MARKERS[tag])
    for i, (p, marker) in enumerate(zip(before["pages"], MARKERS[tag], strict=True)):
        assert p["text"] == f"{tag} {marker}\nNext page"
        assert p["links"] == [
            {
                "subtype": "/Link",
                "rect": [18, 56, 154, 79],
                "action": "/URI",
                "uri": f"https://example.invalid/{tag}/{marker}",
            },
            {
                "subtype": "/Link",
                "rect": [18, 26, 85, 43],
                "action": "/GoTo",
                "page": 1 + ((i + 1) % len(MARKERS[tag])),
                "view": "/Fit",
            },
        ]
        assert p["box"][0:2] == [0, 0] and p["box"][2] >= 154 and p["box"][3] >= 79


def differences(before, after):
    issues = []
    info = {**before["info"], **dict.fromkeys(FIELDS, "")}
    for key in sorted(info.keys() | after["info"].keys()):
        if (
            key not in info
            or key not in after["info"]
            or after["info"][key] != info[key]
        ):
            issues.append(f"Info {key}")
    if before["xmp"] != after["xmp"]:
        issues.append("XMP")
    if len(before["pages"]) != len(after["pages"]):
        issues.append("page count")
    for i, (p, q) in enumerate(zip(before["pages"], after["pages"]), start=1):
        issues.extend(f"page {i} {key}" for key in p if q[key] != p[key])
    return issues


def shown(n):
    if n < 1024:
        return f"{n} B"
    return f"{math.floor(n / 1024 * 10 + 0.5) / 10:g} KB"


def verify(root):
    report = {"inputs": {}, "downloads": [], "batches": []}
    for batch in BATCHES:
        case = batch[0]
        ui = json.loads((root / case / "ui.json").read_text())
        for name in batch:
            before = inventory(root / "inputs" / f"{name}.pdf")
            check_source(name, before)
            report["inputs"][name] = before
        names = batch * (2 if len(batch) > 1 else 1)
        original = output = 0
        for i, (name, anchor) in enumerate(zip(names, ui["anchors"], strict=True)):
            before = report["inputs"][name]
            path = root / case / f"{i}.pdf"
            after = inventory(path)
            issues = differences(before, after)
            assert not issues, (path, issues)
            assert anchor == {
                "name": f"{name}_compressed.pdf",
                "type": "application/pdf",
                "path": path.name,
            }
            report["downloads"].append(
                {
                    "batch": case,
                    "source": name,
                    "path": f"{case}/{path.name}",
                    "route": "individual" if i < len(batch) else "all",
                    **after,
                }
            )
            if i >= len(batch):
                assert (
                    path.read_bytes()
                    == (path.parent / f"{i - len(batch)}.pdf").read_bytes()
                )
                continue
            n, m = before["bytes"], after["bytes"]
            original += n
            output += m
            pct = math.floor(100 * (n - m) / n + 0.5)
            badge = f"-{pct}%" if pct > 0 else ""
            assert ui["rows"][i] == f"{name}_compressed.pdf{shown(m)}{badge}"
            assert ui["buttons"][i] == f"Download({shown(m)})"
        delta = original - output
        pct = math.floor(100 * delta / original + 0.5)
        summary = (
            [f"{pct}%" if pct else "<1%", f"Saved {shown(delta)}"]
            if delta > 0
            else [
                "Total size stayed the same"
                if not delta
                else f"Total size increased by {shown(-delta)}"
            ]
        )
        summary.append(f"{shown(original)} → {shown(output)}")
        report["batches"].append(
            {
                "batch": case,
                "before": original,
                "after": output,
                "saved": delta,
                "expected": summary,
                "displayed": ui["summary"],
                "advice": ui["advice"],
            }
        )
    deltas = [b["saved"] for b in report["batches"]]
    assert deltas[0] > 0 and deltas[1] < 0 and deltas[2:] == [0, 1], deltas
    return report


def controls(root, report):
    before = report["inputs"]["alder"]
    saved = root / "alder/0.pdf"
    for case, expected in [
        ("removed-link", ["page 1 links"]),
        ("surviving-author", ["Info /Author"]),
    ]:
        writer = PdfWriter(clone_from=saved)
        if case == "removed-link":
            del writer.pages[0]["/Annots"][0]
        else:
            writer.add_metadata({"/Author": before["info"]["/Author"]})
        path = root / f"{case}.pdf"
        writer.write(path)
        actual = differences(before, inventory(path))
        assert actual == expected, (case, actual)
        yield {"control": case, "rejected_for": actual}


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run without Python optimization to enable assertions.")
    root = Path(sys.argv[1])
    report = verify(root)
    report["controls"] = list(controls(root, report))
    (root / "inventory.json").write_text(json.dumps(report, indent=2) + "\n")
    problems = []
    for b in report["batches"]:
        if b["expected"] != b["displayed"]:
            problems.append(f"{b['batch']}: size summary")
        if (
            "XMP" not in b["advice"]
            or "can remain" not in b["advice"]
            or "removes metadata" in b["advice"]
        ):
            problems.append(f"{b['batch']}: metadata claim")
    print(
        json.dumps(
            {
                "captures": len(report["downloads"]),
                "ui_mismatches": problems,
                "negative_controls": report["controls"],
            },
            indent=2,
        )
    )
    sys.exit(int(bool(problems)))
