import { describe, expect, it } from 'vitest';
import type { ControlPoint, DepthLayer, Waypoint } from '../types';
import {
  bearingDegrees,
  computeImageQuadCorners,
  distanceMeters,
  getLayerBoundsAndCenter,
  parseCoordinates,
  searchLocalItems,
  validateCalibrationGeometry
} from './geoMath';
import {
  interpolatePaletteColor,
  scoreBathymetryPixel,
  scoreToMeters
} from './depthColorize';
import { createBaseStyle } from './mapTiles';
import { analyzePressureTrend, hpaToMmHg, windDegToCompassRu } from './weather';

describe('geoMath & homography', () => {
  it('computes distance and bearing accurately', () => {
    const dist = distanceMeters(53.9023, 27.5619, 53.988, 27.35);
    expect(dist).toBeGreaterThan(15000);
    expect(dist).toBeLessThan(18500);

    const brg = bearingDegrees(53.9023, 27.5619, 53.988, 27.35);
    expect(brg).toBeGreaterThan(295);
    expect(brg).toBeLessThan(315);
  });

  it('computes exact quad corners for 2, 3, and 4 control points', () => {
    // 2 points (corners of a square region)
    const pts2: ControlPoint[] = [
      { id: '1', imageNormX: 0, imageNormY: 0, latitude: 54.0, longitude: 27.0 },
      { id: '2', imageNormX: 1, imageNormY: 1, latitude: 53.9, longitude: 27.1 }
    ];
    const q2 = computeImageQuadCorners(pts2);
    expect(q2).not.toBeNull();
    expect(q2![0][0]).toBeCloseTo(27.0, 4);
    expect(q2![0][1]).toBeCloseTo(54.0, 4);
    expect(q2![2][0]).toBeCloseTo(27.1, 4);
    expect(q2![2][1]).toBeCloseTo(53.9, 4);

    // 3 points (affine)
    const pts3: ControlPoint[] = [
      ...pts2,
      { id: '3', imageNormX: 1, imageNormY: 0, latitude: 54.0, longitude: 27.1 }
    ];
    const q3 = computeImageQuadCorners(pts3);
    expect(q3).not.toBeNull();
    expect(q3![1][0]).toBeCloseTo(27.1, 4);
    expect(q3![1][1]).toBeCloseTo(54.0, 4);
    expect(q3![3][0]).toBeCloseTo(27.0, 4);
    expect(q3![3][1]).toBeCloseTo(53.9, 4);

    // 4 points (projective homography)
    const pts4: ControlPoint[] = [
      ...pts3,
      { id: '4', imageNormX: 0, imageNormY: 1, latitude: 53.9, longitude: 27.0 }
    ];
    const q4 = computeImageQuadCorners(pts4);
    expect(q4).not.toBeNull();
    expect(q4![0][0]).toBeCloseTo(27.0, 4);
    expect(q4![0][1]).toBeCloseTo(54.0, 4);
    expect(q4![2][0]).toBeCloseTo(27.1, 4);
    expect(q4![2][1]).toBeCloseTo(53.9, 4);
  });

  it('validates calibration geometry and rejects collinear points', () => {
    const collinear: ControlPoint[] = [
      { id: '1', imageNormX: 0.1, imageNormY: 0.1, latitude: 53.95, longitude: 27.3 },
      { id: '2', imageNormX: 0.5, imageNormY: 0.5, latitude: 53.93, longitude: 27.33 },
      { id: '3', imageNormX: 0.9, imageNormY: 0.9, latitude: 53.91, longitude: 27.36 }
    ];
    expect(validateCalibrationGeometry(collinear)).not.toBeNull();
  });

  it('parses coordinates and searches local items', () => {
    const c = parseCoordinates('54.8567, 26.7543');
    expect(c).toEqual([54.8567, 26.7543]);
    expect(parseCoordinates('Нарочь')).toBeNull();

    const layers: DepthLayer[] = [
      {
        id: 'l1',
        name: 'Озеро Нарочь',
        imageDataUrl: '',
        imageWidth: 1000,
        imageHeight: 1000,
        opacity: 0.7,
        visible: true,
        createdAt: 0,
        controlPoints: [
          { id: '1', imageNormX: 0.1, imageNormY: 0.1, latitude: 54.85, longitude: 26.7 },
          { id: '2', imageNormX: 0.9, imageNormY: 0.9, latitude: 54.8, longitude: 26.8 }
        ]
      }
    ];
    const waypoints: Waypoint[] = [
      {
        id: 'w1',
        name: 'Яма у косы',
        category: 'hole',
        depthMeters: 11,
        note: '',
        latitude: 54.84,
        longitude: 26.75,
        createdAt: 0
      }
    ];

    const res = searchLocalItems('нароч', layers, waypoints);
    expect(res).toHaveLength(1);
    expect(res[0].title).toBe('Озеро Нарочь');
  });

  it('scores shallow vs deep blue pixels and maps thermal bordeaux/orange palette', () => {
    const shallowScore = scoreBathymetryPixel(155, 220, 241);
    const midScore = scoreBathymetryPixel(71, 168, 224);
    const deepScore = scoreBathymetryPixel(28, 105, 152);
    expect(midScore).toBeGreaterThan(shallowScore + 100);
    expect(deepScore).toBeGreaterThan(midScore + 80);

    const shallowCol = interpolatePaletteColor(0.0, 'thermal');
    const midCol = interpolatePaletteColor(0.35, 'thermal');
    const deepCol = interpolatePaletteColor(1.0, 'thermal');
    expect(shallowCol[0]).toBeGreaterThan(240); // warm yellow
    expect(midCol[0]).toBeGreaterThan(midCol[2]); // orange/red warm
    expect(deepCol[0]).toBeLessThan(100); // deep bordeaux
    expect(deepCol[2]).toBeLessThan(60);

    expect(scoreToMeters(39, 35, 230, 10)).toBeCloseTo(1.1, 1);
    expect(scoreToMeters(121, 35, 230, 10)).toBeCloseTo(3.0, 1);
    expect(scoreToMeters(180, 35, 230, 10)).toBeCloseTo(5.0, 1);
    expect(scoreToMeters(237, 35, 230, 10)).toBeCloseTo(7.0, 1);

    const chizCal = { minScore: 18, maxScore: 298, minDepth: 0.3, maxDepth: 4.7, visualMaxScore: 235 };
    expect(scoreToMeters(18, 21, 214, 5, chizCal)).toBeCloseTo(0.3, 1);
    expect(scoreToMeters(158, 21, 214, 5, chizCal)).toBeCloseTo(2.5, 1);
    expect(scoreToMeters(298, 21, 214, 5, chizCal)).toBeCloseTo(4.7, 1);

    const vileykaCal = { minScore: 15, maxScore: 305, minDepth: 0.2, maxDepth: 10.6, visualMaxScore: 305 };
    expect(scoreToMeters(15, 15, 290, 10.6, vileykaCal)).toBeCloseTo(0.2, 1);
    expect(scoreToMeters(160, 15, 290, 10.6, vileykaCal)).toBeCloseTo(5.4, 1);
    expect(scoreToMeters(305, 15, 290, 10.6, vileykaCal)).toBeCloseTo(10.6, 1);

    // Discrete 0.5m relief palette verification (4.5-5.5m cream, 5.5-6.5m ice, 8.0-9.0m blue, 10m+ navy)
    expect(interpolatePaletteColor(5.0 / 10.6, 'relief')).toEqual([254, 253, 206]);
    expect(interpolatePaletteColor(6.0 / 10.6, 'relief')).toEqual([206, 253, 254]);
    expect(interpolatePaletteColor(8.5 / 10.6, 'relief')).toEqual([2, 153, 255]);
    expect(interpolatePaletteColor(10.3 / 10.6, 'relief')).toEqual([0, 3, 245]);
  });

  it('computes reservoir bounds center and framing zoom', () => {
    const chiz: DepthLayer = {
      id: 'builtin-chizhovka-1',
      name: 'Чижовское вдхр. (Минск)',
      imageDataUrl: '',
      imageWidth: 2048,
      imageHeight: 1825,
      opacity: 0.84,
      visible: true,
      createdAt: 0,
      controlPoints: [
        { id: 'c1', imageNormX: 0, imageNormY: 0, latitude: 53.8562, longitude: 27.5998 },
        { id: 'c2', imageNormX: 1, imageNormY: 1, latitude: 53.8378, longitude: 27.6348 }
      ]
    };
    const b = getLayerBoundsAndCenter(chiz);
    expect(b).not.toBeNull();
    expect(b!.latitude).toBeCloseTo(53.847, 3);
    expect(b!.longitude).toBeCloseTo(27.6173, 3);
    expect(b!.zoom).toBeGreaterThan(13);
  });

  it('builds hybrid satellite+vector map style and computes weather/pressure metrics', () => {
    const style = createBaseStyle('hybrid');
    expect(style.sources['base-raster']).toBeDefined();
    expect(style.sources['openmaptiles']).toBeDefined();
    expect(style.layers.some((l) => l.id === 'hybrid-major-roads')).toBe(true);
    expect(style.layers.some((l) => l.id === 'hybrid-place-labels')).toBe(true);

    expect(hpaToMmHg(1013.25)).toBeCloseTo(760.0, 1);
    expect(windDegToCompassRu(0)).toBe('С');
    expect(windDegToCompassRu(135)).toBe('ЮВ');
    expect(windDegToCompassRu(315)).toBe('СЗ');

    const mockHistory = Array.from({ length: 20 }, (_, i) => ({
      timeIso: `2026-12-20T${String(i).padStart(2, '0')}:00`,
      timestampMs: i * 3600_000,
      pressureHpa: 1000 + i * 0.5,
      pressureMmHg: 745 + i * 0.4,
      tempC: 1,
      isForecast: false
    }));
    const trend = analyzePressureTrend(mockHistory, 752.6);
    expect(trend.delta12h).toBeGreaterThan(3);
    expect(trend.status).toContain('Растёт');
  });
});
