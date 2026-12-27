// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BezelScreenDetectionError,
  createBezelGroup,
  createImageElement,
  createScreenshotElement,
  createShapeElement,
  GroupElement,
  MAX_DETECTION_PIXELS,
  type Element,
  type Project,
  type RgbaRaster,
} from "@screenshot-studio/core/model";
import { editorStore } from "./editor-store.js";
import { project as baseProject } from "./editor-store-test-fixtures.js";
import {
  bezelPlacementInBox,
  composeOfficialBezel,
  detectOfficialBezelScreen,
  officialBezelCandidate,
  readBezelRaster,
} from "./editor-official-bezel.js";

vi.mock("./mutate-and-save.js", () => ({ mutateAndSave: (mutate: () => void) => mutate() }));

const BEZEL = { width: 100, height: 200 };
const AREA = { x: 10, y: 12, width: 80, height: 170 };

const bezelImage = createImageElement({
  id: "bezel", assetUrl: "assets/bezels/phone.png", x: 100, y: 200, width: 300, height: 400, fit: "contain",
});
const shot = createScreenshotElement({ id: "shot", assetUrl: "assets/screenshots/home.png", x: 5, y: 6, width: 50, height: 90 });
const below = { ...createShapeElement({}), id: "below" };
const above = { ...createShapeElement({}), id: "above" };

function withElements(elements: Element[], second: Element[] = []): Project {
  const base = baseProject();
  const [hero, other] = base.layouts[0]!.screens;
  return {
    ...base,
    layouts: [{ ...base.layouts[0]!, screens: [{ ...hero!, elements }, { ...other!, elements: second }] }],
  };
}

function sequentialIds() {
  let next = 0;
  return () => `id-${(next += 1)}`;
}

/** An opaque frame on a transparent canvas with a transparent screen hole at `AREA`. */
function bezelRaster(): RgbaRaster {
  const data = new Uint8Array(BEZEL.width * BEZEL.height * 4);
  for (let y = 0; y < BEZEL.height; y += 1) {
    for (let x = 0; x < BEZEL.width; x += 1) {
      const frame = x >= 2 && y >= 2 && x < BEZEL.width - 2 && y < BEZEL.height - 2;
      const hole = x >= AREA.x && y >= AREA.y && x < AREA.x + AREA.width && y < AREA.y + AREA.height;
      data[(y * BEZEL.width + x) * 4 + 3] = frame && !hole ? 255 : 0;
    }
  }
  return { ...BEZEL, data };
}

describe("officialBezelCandidate", () => {
  const project = withElements([below, bezelImage, shot, above], [{ ...bezelImage, id: "bezel-2" }]);
  const ref = (elementId: string, screenId = "hero") => ({ screenId, elementId });

  it("accepts one top-level image and one top-level screenshot on the same screen, in either order", () => {
    expect(officialBezelCandidate(project, "default", [ref("shot"), ref("bezel")])).toEqual({
      screenId: "hero", bezel: bezelImage, screenshot: shot,
    });
    expect(officialBezelCandidate(project, "default", [ref("bezel"), ref("shot")])?.bezel.id).toBe("bezel");
  });

  it("rejects other selections", () => {
    expect(officialBezelCandidate(project, "default", [ref("bezel")])).toBeNull();
    expect(officialBezelCandidate(project, "default", [ref("bezel"), ref("below")])).toBeNull();
    expect(officialBezelCandidate(project, "default", [ref("bezel"), ref("shot"), ref("above")])).toBeNull();
    expect(officialBezelCandidate(project, "default", [ref("bezel-2", "second"), ref("shot")])).toBeNull();
    expect(officialBezelCandidate(project, "default", [ref("bezel"), ref("gone")])).toBeNull();
    const grouped = withElements([{
      id: "group", type: "group", name: "Group", x: 0, y: 0, width: 400, height: 600,
      rotation: 0, opacity: 1, locked: false, visible: true, children: [bezelImage, shot],
    }]);
    expect(officialBezelCandidate(grouped, "default", [ref("bezel"), ref("shot")])).toBeNull();
  });
});

describe("bezelPlacementInBox", () => {
  it("is the bezel's contain rectangle in the layer box, centred", () => {
    expect(bezelPlacementInBox(bezelImage, BEZEL)).toEqual({ x: 150, y: 200, width: 200 });
    expect(bezelPlacementInBox({ x: 0, y: 0, width: 100, height: 400 }, BEZEL)).toEqual({ x: 0, y: 100, width: 100 });
  });

  it("turns the contained corner with a rotated box, so the bezel keeps its centre", () => {
    const box = { x: 100, y: 200, width: 300, height: 400, rotation: 30 };
    const placement = bezelPlacementInBox(box, BEZEL);
    const turn = (x: number, y: number) => {
      const radians = (box.rotation * Math.PI) / 180;
      return [x * Math.cos(radians) - y * Math.sin(radians), x * Math.sin(radians) + y * Math.cos(radians)] as const;
    };
    const [boxDx, boxDy] = turn(box.width / 2, box.height / 2);
    const [groupDx, groupDy] = turn(placement.width / 2, (placement.width * BEZEL.height) / BEZEL.width / 2);
    expect(placement.width).toBe(200);
    expect(placement.x + groupDx).toBeCloseTo(box.x + boxDx, 9);
    expect(placement.y + groupDy).toBeCloseTo(box.y + boxDy, 9);
  });
});

describe("composeOfficialBezel", () => {
  const screen = withElements([below, bezelImage, shot, above]).layouts[0]!.screens[0]!;
  const candidate = { screenId: "hero", bezel: bezelImage, screenshot: shot };

  it("builds exactly the group screenshots element bezel writes for the same placement", () => {
    const { group } = composeOfficialBezel(screen, candidate, {
      bezelSize: BEZEL, screenArea: AREA, createId: sequentialIds(),
    });
    expect(group).toEqual(createBezelGroup({
      bezel: { assetUrl: bezelImage.assetUrl, ...BEZEL },
      screen: AREA,
      screenshotAssetUrl: shot.assetUrl,
      placement: { x: 150, y: 200, width: 200 },
      createId: sequentialIds(),
    }));
    expect(GroupElement.parse(group)).toEqual(group);
    expect(group).toMatchObject({ x: 150, y: 200, width: 200, height: 400, name: "Device bezel" });
    expect(group.children.map((child) => [child.name, child.type, child.x, child.y, child.width, child.height]))
      .toEqual([["Screen", "screenshot", 20, 24, 160, 340], ["Bezel", "image", 0, 0, 200, 400]]);
  });

  it("rounds the screen with the radius screenshots element bezel takes as --screen-radius", () => {
    const { group } = composeOfficialBezel(screen, candidate, {
      bezelSize: BEZEL, screenArea: AREA, screenRadius: 12, createId: sequentialIds(),
    });
    expect(group).toEqual(createBezelGroup({
      bezel: { assetUrl: bezelImage.assetUrl, ...BEZEL },
      screen: AREA,
      screenshotAssetUrl: shot.assetUrl,
      screenRadius: 12,
      placement: { x: 150, y: 200, width: 200 },
      createId: sequentialIds(),
    }));
    expect(group.children[0]).toMatchObject({ name: "Screen", cornerRadius: 24 });
  });

  it("keeps the image layer's rotation, opacity, visibility, and lock on the group, and the screenshot's on its Screen", () => {
    const styledBezel = { ...bezelImage, rotation: 30, opacity: 0.5, visible: false, locked: true };
    const styledShot = { ...shot, rotation: 12, opacity: 0.8, locked: true };
    const styledScreen = { ...screen, elements: [below, styledBezel, styledShot, above] };
    const { group } = composeOfficialBezel(styledScreen, { screenId: "hero", bezel: styledBezel, screenshot: styledShot }, {
      bezelSize: BEZEL, screenArea: AREA, createId: sequentialIds(),
    });

    expect(group).toMatchObject({
      ...bezelPlacementInBox(styledBezel, BEZEL), rotation: 30, opacity: 0.5, visible: false, locked: true,
    });
    expect(group.children.map((child) => [child.name, child.rotation, child.opacity, child.visible, child.locked])).toEqual([
      ["Screen", 0, 0.8, true, true],
      ["Bezel", 0, 1, true, false],
    ]);
    expect(GroupElement.parse(group)).toEqual(group);
  });

  it("replaces both layers at the upper one's stacking position", () => {
    const { screen: next, group } = composeOfficialBezel(screen, candidate, { bezelSize: BEZEL, screenArea: AREA });
    expect(next.elements.map((element) => element.id)).toEqual(["below", group.id, "above"]);
    const reversed = { ...screen, elements: [shot, above, bezelImage] };
    expect(composeOfficialBezel(reversed, candidate, { bezelSize: BEZEL, screenArea: AREA }).screen.elements
      .map((element) => element.type)).toEqual(["shape", "group"]);
  });
});

describe("readBezelRaster", () => {
  it("draws the decoded image once and returns its RGBA pixels", () => {
    const data = new Uint8ClampedArray(3 * 2 * 4).fill(7);
    const drawImage = vi.fn();
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage, getImageData: vi.fn(() => ({ data })) })),
    };
    const image = { naturalWidth: 3, naturalHeight: 2 };
    expect(readBezelRaster(image, () => canvas)).toEqual({ width: 3, height: 2, data });
    expect(canvas).toMatchObject({ width: 3, height: 2 });
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0);
  });

  it("refuses images detection cannot take before allocating a canvas", () => {
    const createCanvas = vi.fn();
    expect(() => readBezelRaster({ naturalWidth: 0, naturalHeight: 10 }, createCanvas))
      .toThrow(BezelScreenDetectionError);
    expect(() => readBezelRaster({ naturalWidth: MAX_DETECTION_PIXELS, naturalHeight: 2 }, createCanvas))
      .toThrow(/too large for automatic screen detection/);
    expect(createCanvas).not.toHaveBeenCalled();
  });
});

describe("detectOfficialBezelScreen", () => {
  it("finds the transparent screen with the core detector", () => {
    expect(detectOfficialBezelScreen(bezelRaster())).toEqual(AREA);
  });

  it("names the next action when the bezel has no transparent screen", () => {
    const opaque = { ...BEZEL, data: new Uint8Array(BEZEL.width * BEZEL.height * 4).fill(255) };
    expect(() => detectOfficialBezelScreen(opaque)).toThrow(
      /no transparent screen area.*Use a PNG bezel with a transparent screen, or run screenshots element bezel with --screen-area\.$/,
    );
  });
});

describe("composeSelectedBezel", () => {
  const elementIds = () => editorStore.getState().project!.layouts[0]!.screens[0]!.elements.map((element) => element.id);

  beforeEach(() => {
    editorStore.setState({ project: null, activeScreenId: null, selectedItems: [], applyScopeChoice: null });
    editorStore.getState().load(withElements([below, bezelImage, shot, above]));
    editorStore.getState().setSelection([
      { screenId: "hero", elementId: "bezel" },
      { screenId: "hero", elementId: "shot" },
    ]);
  });

  it("replaces the selection with the bezel group as one undo step and selects the group", () => {
    editorStore.getState().composeSelectedBezel({ bezelAssetUrl: bezelImage.assetUrl, bezelSize: BEZEL, screenArea: AREA });
    const state = editorStore.getState();
    const group = state.project!.layouts[0]!.screens[0]!.elements[1]!;
    expect(group).toMatchObject({ type: "group", name: "Device bezel", x: 150, y: 200, width: 200, height: 400 });
    expect(elementIds()).toEqual(["below", group.id, "above"]);
    expect(state.selectedItems).toEqual([{ screenId: "hero", elementId: group.id }]);
    expect(state.historyPast).toHaveLength(1);

    state.undo();
    expect(elementIds()).toEqual(["below", "bezel", "shot", "above"]);
  });

  it("passes the screen radius through to the group", () => {
    editorStore.getState().composeSelectedBezel({
      bezelAssetUrl: bezelImage.assetUrl, bezelSize: BEZEL, screenArea: AREA, screenRadius: 5,
    });
    const group = editorStore.getState().project!.layouts[0]!.screens[0]!.elements[1]!;
    expect(group.type === "group" && group.children[0]).toMatchObject({ name: "Screen", cornerRadius: 10 });
  });

  it("does nothing when the selection or the decoded image changed meanwhile", () => {
    editorStore.getState().composeSelectedBezel({ bezelAssetUrl: "assets/bezels/other.png", bezelSize: BEZEL, screenArea: AREA });
    expect(elementIds()).toEqual(["below", "bezel", "shot", "above"]);
    editorStore.getState().setSelection([{ screenId: "hero", elementId: "bezel" }]);
    editorStore.getState().composeSelectedBezel({ bezelAssetUrl: bezelImage.assetUrl, bezelSize: BEZEL, screenArea: AREA });
    expect(elementIds()).toEqual(["below", "bezel", "shot", "above"]);
    expect(editorStore.getState().historyPast).toHaveLength(0);
  });
});
