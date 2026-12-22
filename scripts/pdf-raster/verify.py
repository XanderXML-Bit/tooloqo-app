"""Check captured download bytes against hand-calculated display rectangles."""

import hashlib
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageStat


def compare(image, page, scale, jpeg):
    expected = Image.new("RGB", image.size, "white")
    interior = Image.new("L", image.size, 255)
    for x, y, w, h, color in page["marks"]:
        box = (x * scale, y * scale, (x + w) * scale - 1, (y + h) * scale - 1)
        ImageDraw.Draw(expected).rectangle(box, fill="#" + color)
        if jpeg:
            x0, y0, x1, y1 = box
            ImageDraw.Draw(interior).rectangle(
                (x0 - 2, y0 - 2, x1 + 2, y1 + 2), outline=0, width=4
            )
    diff = ImageChops.difference(image.convert("RGB"), expected)
    peak = max(high for _, high in ImageStat.Stat(diff, interior).extrema)
    mean = max(ImageStat.Stat(diff).mean)
    return (
        peak,
        round(mean, 4),
        peak <= (16 if jpeg else 0) and mean <= (4 if jpeg else 0),
    )


def check(run):
    geometry = json.loads(Path(__file__).with_name("expected.json").read_text())
    results = []
    for input_name, pages in geometry.items():
        for fmt, ext in [("png", "png"), ("jpeg", "jpg")]:
            for scale in (1, 2):
                folder = run / f"{input_name}-{fmt}-{scale}"
                anchors = json.loads((folder / "anchors.json").read_text())
                if len(anchors) != 2 * len(pages):
                    raise ValueError(
                        f"{folder.name}: expected six anchor downloads, got {len(anchors)}"
                    )
                for i, anchor in enumerate(anchors):
                    n = i % len(pages) + 1
                    page = pages[n - 1]
                    path = folder / anchor["path"]
                    name = f"{Path(input_name).stem}_page_{n}.{ext}"
                    errors = []
                    if anchor["name"] != name:
                        errors.append(f"name: expected {name}, got {anchor['name']}")
                    if anchor["type"] != f"image/{fmt}":
                        errors.append(f"blob type: {anchor['type']}")
                    with Image.open(path) as image:
                        image.load()
                        width, height = image.size
                        if image.format != fmt.upper():
                            errors.append(f"codec: {image.format}")
                        if image.size != tuple(k * scale for k in page["size"]):
                            errors.append(f"size: {image.size}")
                        if image.convert("RGBA").getchannel("A").getextrema() != (
                            255,
                            255,
                        ):
                            errors.append("nonopaque page")
                        peak, mean, match = compare(image, page, scale, fmt == "jpeg")
                        if not match:
                            errors.append(f"pixels: peak {peak}, mean {mean}")
                        results.append(
                            {
                                "case": folder.name,
                                "page": n,
                                "action": "single" if i < len(pages) else "all",
                                "name": anchor["name"],
                                "mime": anchor["type"],
                                "codec": image.format,
                                "width": width,
                                "height": height,
                                "peak": peak,
                                "mean": mean,
                                "errors": errors,
                                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                            }
                        )
    failures = [r for r in results if r["errors"]]
    (run / "decoded.json").write_text(json.dumps(results, indent=2) + "\n")
    print(f"{len(results)} downloads decoded, {len(failures)} failed")
    for r in failures:
        print(f"{r['case']} {r['action']} page {r['page']}: {', '.join(r['errors'])}")
    return bool(failures)


if __name__ == "__main__":
    sys.exit(check(Path(sys.argv[1])))
