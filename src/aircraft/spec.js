/**
 * F-35A reference geometry (metres). The model coordinate frame:
 *   +Z = forward (nose), +Y = up, +X = port (left wing).
 * Fuselage stations `s` are measured aft from the nose tip; sz() maps a
 * station to model Z so the aircraft is roughly centred on the platform.
 */
export const SPEC = {
  length: 15.67,
  span: 10.70,
  height: 4.38,
  Z0: 7.75,          // z of the nose tip
  groundY: -2.02,    // wheel contact plane when resting on the gear (fuselage datum y = 0 = engine axis)
  displayLift: 1.15, // extra hover height when the gear is retracted (display stand mode)
  cg: { s: 8.2, y: 0.1 },

  // cockpit
  cockpit: { s0: 2.72, s1: 5.72, floorY: 0.55, bowS: 3.72, topS: 4.35, topY: 1.92 },

  // wing planform (port side, +x)
  wing: {
    rootX: 0.95, tipX: 5.35,
    leRootS: 6.55, leSweepDeg: 34,
    teRootS: 11.85, teSweepDeg: -12,
    rootThickness: 0.56, tipThickness: 0.11,
    rootYMid: 0.22, tipYMid: 0.18,
    leFlapChord: 0.15,      // fraction of local chord
    flaperonChordRoot: 0.22, flaperonChordTip: 0.30,
    flaperonX0: 1.62, flaperonSplitX: 3.55, flaperonX1: 5.05,
    leFlapX0: 1.62, leFlapX1: 5.05,
  },

  // horizontal stabilator
  hstab: { rootX: 1.25, tipX: 3.55, leRootS: 12.55, leSweepDeg: 34, teRootS: 15.62, teSweepDeg: -12, rootThickness: 0.16, tipThickness: 0.05, yRoot: -0.04, pivotS: 13.95 },

  // vertical fins
  fin: { baseX: 1.32, baseY: 0.62, rootLeS: 11.35, rootTeS: 14.55, height: 2.05, cantDeg: 15, leSweepDeg: 41, tipChord: 1.25, rootThickness: 0.22, tipThickness: 0.07, rudderFrac: 0.31 },

  // engine / nozzle
  nozzle: { collarS0: 14.70, collarS1: 15.12, petalS0: 15.12, petalLen: 0.55, baseRadius: 0.62, petals: 15, aftFaceS: 14.95 },
  intake: { lipTopS: 4.72, lipBottomS: 5.48, endS: 7.4, fanS: 9.9, fanRadius: 0.56 },

  // landing gear
  gear: {
    nose: { s: 4.02, bayS0: 3.30, bayS1: 4.72, bayHalfW: 0.26, wheelR: 0.245, wheelW: 0.17, pivotS: 4.65 },
    main: { s: 9.45, bayS0: 7.55, bayS1: 9.75, bayX0: 0.98, bayX1: 1.52, wheelX: 1.78, wheelR: 0.36, wheelW: 0.24, pivotS: 9.62 },
  },

  // weapons bays (port; mirrored)
  bay: { s0: 7.05, s1: 10.95, x0: 0.40, x1: 1.34, ceilingY: -0.08, floorY: -0.90 },
};

export const sz = (s) => SPEC.Z0 - s;
export const zs = (z) => SPEC.Z0 - z;
export const deg = (d) => (d * Math.PI) / 180;
