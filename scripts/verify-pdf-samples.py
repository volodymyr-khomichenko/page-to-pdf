"""Verify development samples with Poppler and Pillow. Pass the pdf-comparison output directory."""
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops

A4 = (595.28, 841.89)
FIXTURES = ("dashboard", "long-ledger", "narrow", "redaction")


def run(*args):
    return subprocess.check_output(args, text=True)


def page_sizes(file, count):
    report = run("pdfinfo", "-f", "1", "-l", str(count), str(file))
    return [tuple(map(float, size)) for size in re.findall(
        r"Page\s+\d+ size:\s+([\d.]+) x ([\d.]+) pts", report
    )]


def verify(file, image, a4):
    width, height = image.size
    table = run("pdfimages", "-list", str(file))
    entries = [line.split() for line in table.splitlines()[2:]]
    assert entries and all(row[2] == "image" and row[5:8] == ["rgb", "3", "8"]
                           and row[8] == "image" for row in entries), table
    counts = sorted({int(row[0]) for row in entries})
    sizes = page_sizes(file, len(counts))
    assert counts == list(range(1, len(counts) + 1))
    if a4:
        assert sizes == [A4] * len(counts), sizes
    else:
        assert len(sizes) == 1 and max(sizes[0]) <= 14400, sizes
        assert abs(sizes[0][0] / sizes[0][1] - width / height) < 0.00001, sizes

    with TemporaryDirectory() as temporary:
        prefix = Path(temporary) / "tile"
        run("pdfimages", str(file), str(prefix))
        rasters = sorted(prefix.parent.glob("tile-*.ppm"))
        assert len(rasters) == len(entries), table
        x = y = rows = 0
        page = 1
        page_start = 0
        slice_rows = int(width * A4[1] / A4[0])
        for raster, entry in zip(rasters, entries):
            number = int(entry[0])
            if number != page:
                assert x == 0 and y - page_start == slice_rows, (x, y, page_start, slice_rows)
                page = number
                page_start = y
            with Image.open(raster) as tile:
                w, h = tile.size
                assert (w, h) == tuple(map(int, entry[3:5]))
                if x == 0:
                    rows = h
                assert h == rows and x + w <= width and y + h <= height
                source_region = image.crop((x, y, x + w, y + h))
                assert ImageChops.difference(tile, source_region).getbbox() is None, (file, raster, x, y)
                x += w
                if x == width:
                    x = 0
                    y += rows
        assert x == 0 and y == height
    return {"pages": len(counts), "pageSizesPt": sizes, "rasters": len(entries),
            "pixelExact": True, "pixels": width * height}


def render_detail(file, output, dpi, x, y, width, height):
    run("pdftoppm", "-f", "1", "-l", "1", "-singlefile", "-r", str(dpi), "-png",
        "-x", str(x), "-y", str(y), "-W", str(width), "-H", str(height), str(file), str(output))
    with Image.open(output.with_suffix(".png")) as result:
        assert result.size == (width, height)
        assert result.convert("L").getextrema()[0] < 128


def main(output):
    results = {"poppler": subprocess.run(["pdfimages", "-v"], capture_output=True, text=True,
                                         check=True).stderr.splitlines()[0]}
    for fixture in FIXTURES:
        folder = output / "after" / fixture
        source = output / f"{fixture}-source.png"
        title = fixture
        if fixture == "redaction":
            folder = output / fixture
            title = "verified-redacted"
            source = folder / f"{title}.png"
        with Image.open(source) as png:
            rgb = png.convert("RGB")
            results[fixture] = {
                mode: verify(folder / f"{title}{suffix}.pdf", rgb, mode == "a4")
                for mode, suffix in [("one-page", ""), ("a4", "-a4")]
            }
    for label in ("before", "after"):
        folder = output / label
        for mode, suffix in [("one-page", ""), ("a4", "-a4")]:
            render_detail(folder / "dashboard" / f"dashboard{suffix}.pdf",
                          output / f"detail-{label}-{mode}", 304, 100, 995, 1150, 470)
        render_detail(folder / "long-ledger" / "long-ledger.pdf",
                      output / f"detail-{label}-long-ledger", 152.64, 26, 12000, 1200, 460)
    (output / "reader-verification.json").write_text(json.dumps(results, indent=2) + "\n")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
