import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { buildXlsx, buildXlsxFiles, columnName, sheetNames } from "@/lib/xlsx";

describe("xlsx writer", () => {
  it("names columns like Excel", () => {
    expect([0, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
  });

  it("keeps sheet names within Excel's rules and unique", () => {
    expect(sheetNames(["Ойыншылар", "a/b:c", "x".repeat(40), "Ойыншылар", ""]))
      .toEqual(["Ойыншылар", "a b c", "x".repeat(31), "Ойыншылар 2", "Sheet5"]);
  });

  it("writes text as escaped inline strings, numbers as numbers, a bold frozen header and widths", () => {
    const files = buildXlsxFiles([{ name: "Ойыншылар", columnWidths: [10, 30],
      rows: [["Орын", "Лақап ат"], [1, "Ann & <Bob> \"x\""], [2.5, null], [undefined, ""]] }]);
    const sheet = files.get("xl/worksheets/sheet1.xml")!;
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Орын</t></is></c>');
    expect(sheet).toContain('<c r="A2"><v>1</v></c>');
    expect(sheet).toContain("Ann &amp; &lt;Bob&gt; &quot;x&quot;");
    expect(sheet).toContain('<c r="A3"><v>2.5</v></c>');
    expect(sheet).toContain('<row r="4"></row>');
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('<col min="2" max="2" width="30" customWidth="1"/>');
    expect(files.get("xl/workbook.xml")).toContain('<sheet name="Ойыншылар" sheetId="1" r:id="rId1"/>');
    expect(files.get("xl/_rels/workbook.xml.rels")).toContain('Target="styles.xml"');
  });

  it("drops characters XML cannot carry", () => {
    const sheet = buildXlsxFiles([{ name: "S", rows: [["a\u0001b\u000bc"]] }]).get("xl/worksheets/sheet1.xml")!;
    expect(sheet).toContain(">abc<");
  });

  it("zips a package with every part and one worksheet per sheet", async () => {
    const files = unzipSync(await buildXlsx([{ name: "A", rows: [["x"]] }, { name: "B", rows: [[1]] }]));
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml",
      "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml",
    ]);
    expect(strFromU8(files["[Content_Types].xml"])).toContain('PartName="/xl/worksheets/sheet2.xml"');
  });

  it("refuses an empty workbook", () => {
    expect(() => buildXlsxFiles([])).toThrow();
  });
});
