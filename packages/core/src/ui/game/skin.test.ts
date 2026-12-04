import { describe, expect, test } from "bun:test";

import { arcBand, cornerPiece, fillFraction, skinLabel, skinTheme, stripEnd } from "./skin";
import { PREVIEW_DINER_SKIN } from "./gameUiPreview.view";

/** Shoelace area of a simple polygon. */
const area = (points: readonly (readonly [number, number])[]) =>
  Math.abs(points.reduce((sum, [x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]!; return sum + x * ny - nx * y; }, 0)) / 2;

describe("game UI geometry", () => {
  test("a chamfer keeps half its corner cell and a notch keeps the square minus a quarter disc", () => {
    expect(area(cornerPiece("chamfer", "tl"))).toBeCloseTo(0.5, 5);
    expect(area(cornerPiece("notch", "br"))).toBeCloseTo(1 - Math.PI / 4, 2);
    expect(area(cornerPiece("square", "bl"))).toBeCloseTo(1, 5);
  });

  test("corners mirror: the top-left chamfer leaves the cell's top-left point empty, the bottom-right its bottom-right", () => {
    const has = (points: readonly (readonly [number, number])[], x: number, y: number) => points.some(([px, py]) => px === x && py === y);
    expect(has(cornerPiece("chamfer", "tl"), 0, 0)).toBe(false);
    expect(has(cornerPiece("chamfer", "tl"), 1, 1)).toBe(true);
    expect(has(cornerPiece("chamfer", "br"), 1, 1)).toBe(false);
    expect(has(cornerPiece("chamfer", "br"), 0, 0)).toBe(true);
  });

  test("a slanted strip's two caps make a parallelogram: each cap keeps half its cell", () => {
    expect(area(stripEnd("slant", "left"))).toBeCloseTo(0.5, 5);
    expect(area(stripEnd("slant", "right"))).toBeCloseTo(0.5, 5);
    expect(stripEnd("arrow", "right")).toContainEqual([1, 0.5]);
    expect(stripEnd("arrow", "left")).toContainEqual([0, 0.5]);
  });

  test("an arc band's area grows with its sweep and an empty sweep draws nothing", () => {
    expect(arcBand(0, 0, 0.7, 1)).toEqual([]);
    const ring = (sweep: number) => area(arcBand(0, sweep, 0.7, 1));
    const full = (Math.PI * (0.5 ** 2 - 0.35 ** 2));
    expect(ring(0.5)).toBeCloseTo(full / 2, 2);
    expect(ring(0.25)).toBeCloseTo(full / 4, 2);
    expect(arcBand(0, 0.25, 0.7, 1)[0]).toEqual([0.5, 0]);
  });

  test("fill fractions clamp and treat a non-positive max as empty", () => {
    expect(fillFraction(5, 10)).toBe(0.5);
    expect(fillFraction(15, 10)).toBe(1);
    expect(fillFraction(-1, 10)).toBe(0);
    expect(fillFraction(3, 0)).toBe(0);
    expect(fillFraction(Number.NaN, 10)).toBe(0);
  });

  test("a skin becomes a Rune theme with its faces, and tracked labels are uppercase", () => {
    const theme = skinTheme(PREVIEW_DINER_SKIN);
    expect(theme.text["heading"]?.family).toBe("Bungee");
    expect(theme.text["body"]?.family).toBe("Baloo 2");
    expect(theme.colors["accent"]).toBe(PREVIEW_DINER_SKIN.colors.accent);
    expect(skinLabel(PREVIEW_DINER_SKIN, "Town hall")).toBe("TOWN HALL");
    expect(skinLabel({ ...PREVIEW_DINER_SKIN, labelTracking: 0 }, "Town hall")).toBe("Town hall");
  });
});
