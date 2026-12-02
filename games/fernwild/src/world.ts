import { environmentContentFromDocument } from "@jgengine/core/editor/environment";
import { surveyFromDocument, surveyTerrain } from "@jgengine/core/terrain/surveyTerrain";
import { libraryTerrainSurface } from "@jgengine/assets/catalogs/materialLibrary";
import { environment, ocean, sky, terrain } from "@jgengine/core/world/features";

import { editorLayers } from "./editorLayers";
import { HIVE_LAIR } from "./game/data/bosses";

/** Sea level; the survey's shores ease the land down to the sand just above it. */
export const SEA_LEVEL = 0;
/** The map square: the island and its islets, with sea all round. */
const SIZE = 3300;

/**
 * The island lives in editor.scene.json: an original layout, snow along the northern spine and the
 * Cinderforge volcano on the south-east peninsula, with shores, summits, mountain chains, hills, cliffs,
 * rivers, biome outlines, spawn zones and foliage (F2+E). This file only says how the plains roll and
 * how ground, sea and sky are drawn.
 */
const survey = surveyFromDocument(editorLayers);
const authored = environmentContentFromDocument(editorLayers, { minBounds: { w: SIZE, d: SIZE } });
const shaped = surveyTerrain(survey, {
  plains: { height: 7, roll: 5, frequency: 0.0045, seed: "wildwire" },
  shore: { falloff: 70, shoreHeight: 0.8, seaFloor: -28, shelf: 140, wobble: 0.35, seed: "wildwire" },
});

export const world = environment({
  terrain: terrain({
    bounds: authored.bounds,
    cellSize: 8,
    ...shaped,
    // The Hivemind's lair: a flat islet in the sea off the west coast, ringed by its wall.
    flatten: [{ center: HIVE_LAIR.center, radius: HIVE_LAIR.radius + 8, height: HIVE_LAIR.floor, falloff: 30 }],
    material: "grass",
    colors: { low: "#4f7f35", high: "#7d9a4a" },
    waterLevel: SEA_LEVEL,
    // Beaches: a strip of sand about 25 m deep before the ground climbs into the jungle. Snow is painted by the snow biomes.
    detail: {
      waterLevel: 1.6,
      snowHeight: 10_000,
      sandColor: "#d8c58f",
      // ambientCG scans: Ground033 beaches, Grass005 meadows under the biome tints, Rock035 cliffs on steep slopes.
      surfaces: {
        ground: libraryTerrainSurface("foliage/meadow", { tile: 5, tint: 0.55 }),
        sand: libraryTerrainSurface("ground/beach", { tile: 3.5, tint: 0.35 }),
        rock: libraryTerrainSurface("ground/cliff", { tile: 9 }),
      },
    },
  }),
  // A long blue day; dawn and dusk are short. The high cumulus deck that drifts over it and
  // fills in with the weather is authored in editor.scene.json's environment (Lighting panel).
  sky: sky({
    preset: "day",
    timeOfDay: true,
    dayHold: 0.2,
    cloudiness: 0,
    hazeStrength: 0.25,
    gradientExponent: 0.5,
    ...(authored.sky ?? {}),
  }),
  // The sea runs to the horizon; the shelf's clear turquoise shallows fall away to deep blue.
  water: [
    ocean({
      bounds: { w: SIZE * 1.6, d: SIZE * 1.6 },
      level: SEA_LEVEL,
      color: "#3fd0c9",
      // Deep water goes properly dark, the shelf stays a narrow bright band, and the shore wears a wide foam line.
      palette: { deep: "#06304f", crest: "#9fe8ef", foam: "#f4fbff", fresnel: 0.8 },
      depthRange: 4.5,
      shore: { width: 0.45, waves: 0.9 },
      waveHeight: 0.35,
      waveScale: 30,
      waveSpeed: 0.45,
      horizon: true,
      clarity: 1.1,
      bedResolution: 512,
    }),
  ],
  clearings: authored.clearings,
});

/** A day is about an hour of play; the technician wakes late morning. */
export const time = { dayLength: 3600, start: (11 / 24) * 3600 };
