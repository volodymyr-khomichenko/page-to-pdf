import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { A4, a4Layout, buildPdf, onePageLayout, rasterTiles, PDF_PAGE_LIMIT, PDF_TILE_LIMIT } from "../extension/pdf.js";
import { captureIsIncomplete, isForeignTab } from "../extension/capture-rules.js";

const jpeg = Buffer.from(
  "ffd8ffe000104a46494600010100000100010000ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432ffc0000b080001000101011100ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffda0008010100003f00fb3fd28a28afffd9",
  "hex",
);

const flate = new Blob([deflateSync(Buffer.from([1, 17, 34, 51]))]);
const pdfText = async (pages) => Buffer.from(await buildPdf(pages).arrayBuffer()).toString("latin1");

test("pdf starts at objects and points xref at them", async () => {
  const layout = onePageLayout(1, 1);
  const [tile] = rasterTiles(1, layout);
  const text = await pdfText([
    { ...layout, tiles: [{ ...tile, data: new Blob([jpeg]), jpeg: true }] },
    { ...layout, tiles: [{ ...tile, data: flate }] },
  ]);
  assert.equal(text.startsWith("%PDF-1.4"), true);
  assert.match(text, /\/Count 2/);
  const start = text.match(/startxref\n(\d+)/);
  assert.ok(start);
  const xrefAt = Number(start[1]);
  assert.equal(text.slice(xrefAt, xrefAt + 4), "xref");
  const lines = text.slice(xrefAt).split("\n");
  const count = Number(lines[1].split(" ")[1]);
  assert.equal(count, 9);
  for (let id = 1; id < count; id += 1) {
    const offset = Number(lines[id + 2].slice(0, 10));
    assert.equal(text.slice(offset, offset + `${id} 0 obj`.length), `${id} 0 obj`);
  }
  assert.ok(text.includes("/Filter /DCTDecode"));
  assert.match(text, /\/Filter \/FlateDecode \/DecodeParms << \/Predictor 15 \/Colors 3 \/BitsPerComponent 8 \/Columns 1 >>/);
  assert.equal(jpeg[0], 0xff);
  assert.equal(jpeg[1], 0xd8);
});

test("every A4 sheet uses the same page size, including the last short one", async () => {
  const layout = a4Layout(1200, 5000);
  assert.ok(layout.length > 1);
  for (const page of layout) {
    assert.equal(page.pageW, A4.width);
    assert.equal(page.pageH, A4.height);
  }
  const last = layout[layout.length - 1];
  assert.ok(last.height < layout[0].height);
  assert.ok(last.drawH < A4.height);
  const pdf = await pdfText(layout.map((page) => ({
    ...page,
    tiles: [...rasterTiles(1200, page)].map((tile) => ({ ...tile, data: flate })),
  })));
  const boxes = [...pdf.matchAll(/\/MediaBox \[0 0 ([0-9.]+) ([0-9.]+)\]/g)].map((match) => match.slice(1));
  assert.equal(boxes.length, layout.length);
  for (const box of boxes) {
    assert.equal(box[0], "595.28");
    assert.equal(box[1], "841.89");
  }
  const drawY = (A4.height - last.drawH).toFixed(6).replace(/\.?0+$/, "");
  assert.ok(pdf.includes(`0 ${drawY} cm`));
});

function assertCoverage(width, page) {
  let x = 0;
  let y = page.y;
  let rows = 0;
  for (const tile of rasterTiles(width, page)) {
    if (!x) rows = tile.height;
    assert.deepEqual([tile.x, tile.y, tile.height], [x, y, rows]);
    assert.ok(tile.width * tile.height <= PDF_TILE_LIMIT.maxPixels);
    assert.ok(Math.max(tile.width, tile.height) <= PDF_TILE_LIMIT.maxEdge);
    x += tile.width;
    if (x === width) {
      x = 0;
      y += rows;
    }
  }
  assert.equal(x, 0);
  assert.equal(y, page.y + page.height);
}

test("one-page tiles cover the native image inside the PDF dimensions and working memory limits", () => {
  for (const [width, height] of [[1440, 32767], [32767, 20], [800, 600], [1, 32767]]) {
    const page = onePageLayout(width, height);
    assertCoverage(width, page);
    assert.ok(page.pageH <= PDF_PAGE_LIMIT);
    assert.ok(page.pageW >= 3 && page.pageH >= 3);
    assert.ok(Math.abs(width * page.scale * height - page.drawH * width) < 1e-6);
  }
  assert.equal(onePageLayout(1440, 32767).limited, false);
  assert.equal(onePageLayout(800, 30000).limited, true);
  assert.equal(onePageLayout(1, 32767).limited, true);
});

test("A4 row coverage and scale remain consistent, including an extremely narrow image", () => {
  for (const [width, height] of [[4200, 6000], [1, 32767]]) {
    const pages = a4Layout(width, height);
    assert.ok(pages.length <= 1024);
    let y = 0;
    for (const page of pages) {
      assert.equal(page.y, y);
      assert.equal(page.scale, pages[0].scale);
      assertCoverage(width, page);
      y += page.height;
    }
    assert.equal(y, height);
    assert.equal(pages[0].limited, width === 1);
  }
});

test("a capture is incomplete only when the measured end was not reached", () => {
  assert.equal(captureIsIncomplete(3000, 3000), false);
  assert.equal(captureIsIncomplete(2999, 3000), false);
  assert.equal(captureIsIncomplete(900, 3000), true);
  assert.equal(isForeignTab(4, 4), false);
  assert.equal(isForeignTab(4, 9), true);
  assert.equal(isForeignTab(4, undefined), true);
});
