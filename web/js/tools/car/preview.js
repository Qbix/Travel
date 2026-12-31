(function (Q, window, undefined) {

var document = window.document;
var Travel = Q.Travel = Q.Travel || {};

var VIEW_W = 320, VIEW_H = 200;
var FRAME_RADIUS = 2.9, FRAME_HEIGHT = 2.0; // room for the biggest pickup or SUV
var PITCH = 0.32;              // camera looks down by this many radians
var START_YAW = -0.62;         // three quarter view from behind, so the plate shows
var SPIN = 0.35;               // radians per second
var RESUME_AFTER = 2500;       // ms without rotation after the user lets go
var NEUTRAL = '#9aa0a8';
var GLASS = '#34495c', DARK = '#23262b', TIRE = '#1b1d21', RIM = '#c9cdd4',
	HEAD = '#fff1b0', TAIL = '#d8252c', CHROME = '#b8bdc6';
var LIGHT = normalize([-0.35, -0.75, 0.56]); // in view coordinates, y points down
var SVGNS = 'http://www.w3.org/2000/svg';

/*
 * Car coordinates: x forward, y up from the ground, z to the right side.
 * lower: side profile of the body below the beltline, starting at the rear bottom
 * cab: [rear x at belt, rear x at roof, front x at roof, front x at belt, roof y]
 * panes: x positions of the pillars that split the side glass
 */
function lowerBody(rear, nose, sill, belt, cowl, hood, drop) {
	// a nearly level hood and a tall front face, so the nose doesn't taper to a point
	return [
		[rear, sill], [rear, belt - 0.08], [rear + 0.1, belt], [cowl, belt],
		[nose - 0.16, hood], [nose, hood - drop], [nose, sill]
	];
}

/*
 * Sizes are in metres, taken from a well known car of each kind: sedan like a
 * Toyota Camry, hatchback like a VW Golf, coupe like a BMW 4 Series,
 * convertible like a Mazda MX-5, wagon like a Volvo V60, crossover like a
 * Toyota RAV4, suv like a Chevrolet Tahoe, pickup like a Ford F-150 SuperCrew,
 * minivan like a Honda Odyssey, van like a Ford Transit. The last number of
 * cab is the height of the roof.
 */
var SPECS = {
	sedan: { taper: [0.1, 0.14], crown: 0.05, w: 0.92, wheel: 0.34, axles: [-1.34, 1.46], sill: 0.24, belt: 0.98,
		lower: lowerBody(-2.45, 2.44, 0.24, 0.98, 1.08, 0.84, 0.14),
		cab: [-1.86, -1.05, 0.28, 1.14, 1.44], panes: [-0.25], tuck: 0.15,
		roofRadii: [0.6, 0.55] },
	hatchback: { taper: [0.08, 0.14], crown: 0.05, w: 0.9, wheel: 0.33, axles: [-1.32, 1.30], sill: 0.23, belt: 0.97,
		lower: lowerBody(-2.12, 2.16, 0.23, 0.97, 0.95, 0.83, 0.13),
		cab: [-2.02, -1.6, 0.1, 0.98, 1.47], panes: [-0.55], tuck: 0.13,
		roofRadii: [0.5, 0.55] },
	coupe: { taper: [0.12, 0.16], crown: 0.06, w: 0.93, wheel: 0.34, axles: [-1.38, 1.46], sill: 0.21, belt: 0.91,
		lower: lowerBody(-2.35, 2.42, 0.21, 0.91, 0.8, 0.8, 0.13),
		cab: [-1.85, -0.72, -0.08, 0.86, 1.37], panes: [], tuck: 0.18,
		roofRadii: [0.7, 0.6] },
	convertible: { taper: [0.12, 0.16], w: 0.87, wheel: 0.32, axles: [-1.12, 1.19], sill: 0.2, belt: 0.84,
		lower: lowerBody(-1.95, 1.97, 0.2, 0.84, 0.72, 0.74, 0.12),
		cab: null, mirrorX: 0.38 },
	wagon: { taper: [0.07, 0.13], crown: 0.04, w: 0.92, wheel: 0.34, axles: [-1.45, 1.42], sill: 0.25, belt: 0.96,
		lower: lowerBody(-2.38, 2.38, 0.25, 0.96, 1.02, 0.87, 0.12),
		cab: [-2.36, -2.12, 0.22, 1.08, 1.49], panes: [-1.4, -0.3], rails: true, tuck: 0.12,
		roofRadii: [0.4, 0.55] },
	crossover: { taper: [0.08, 0.13], crown: 0.06, w: 0.94, wheel: 0.37, axles: [-1.3, 1.39], sill: 0.34, belt: 1.12,
		lower: lowerBody(-2.27, 2.33, 0.34, 1.12, 1.04, 1.01, 0.1),
		cab: [-2.2, -1.6, 0.25, 1.08, 1.68], panes: [-1.15, -0.15], cladding: true, tuck: 0.11,
		roofRadii: [0.5, 0.5], grille: [0.27, 0.28, 0.68] },
	suv: { taper: [0.05, 0.09], crown: 0.035, soft: 0.75, w: 1.03, wheel: 0.43, axles: [-1.37, 1.66], sill: 0.42, belt: 1.31,
		lower: lowerBody(-2.67, 2.67, 0.42, 1.31, 1.22, 1.23, 0.08),
		cab: [-2.62, -2.3, 0.48, 1.18, 1.91], panes: [-1.45, -0.28], rails: true, cladding: true,
		tuck: 0.11, roofRadii: [0.26, 0.34], grille: [0.34, 0.07, 0.66], lamps: [0.26, 0.13] },
	pickup: { taper: [0.03, 0.1], crown: 0.035, soft: 0.75, w: 1.03, wheel: 0.44, axles: [-1.63, 2.1], sill: 0.48, belt: 1.42,
		lower: lowerBody(-2.95, 2.94, 0.48, 1.42, 1.64, 1.31, 0.08),
		cab: [-0.9, -0.84, 1.02, 1.62, 1.98], panes: [0.27], bed: [-2.8, -1.02],
		tuck: 0.11, roofRadii: [0.28, 0.36], grille: [0.3, 0.06, 0.68], lamps: [0.48, 0.16] },
	minivan: { taper: [0.07, 0.14], crown: 0.07, w: 1.0, wheel: 0.35, axles: [-1.36, 1.63], sill: 0.26, belt: 1.08,
		lower: lowerBody(-2.6, 2.58, 0.26, 1.08, 1.5, 0.93, 0.14),
		cab: [-2.55, -2.18, 0.55, 1.5, 1.72], panes: [-1.45, -0.25, 0.75], slider: true,
		tuck: 0.1, roofRadii: [0.5, 0.7] },
	van: { taper: [0.02, 0.1], soft: 0.85, w: 1.03, wheel: 0.36, axles: [-1.72, 1.82], sill: 0.38, belt: 1.18,
		lower: lowerBody(-2.75, 2.76, 0.38, 1.2, 1.95, 1.08, 0.14),
		cab: [-2.75, -2.73, 1.25, 1.98, 2.45], panes: [0.75], solidBefore: 0.75, barnDoors: true,
		tuck: 0.06, roofRadii: [0.1, 0.35] },
	bus: { w: 1.2, wheel: 0.52, axles: [-2.7, 2.6], sill: 0.48, belt: 1.5,
		lower: [[-4.2, 0.48], [-4.2, 1.5], [4.2, 1.5], [4.2, 0.48]],
		cab: [-4.2, -4.12, 4.0, 4.2, 3.05], panes: [-3.15, -2.1, -1.05, 0, 1.05, 2.1, 3.05],
		busDoor: [3.15, 3.9], stripe: true },
	truck: { w: 1.05, wheel: 0.47, axles: [-2.35, 2.3], sill: 0.55, belt: 1.12,
		lower: [[-3.3, 0.55], [-3.3, 1.12], [3.05, 1.12], [3.25, 0.95], [3.25, 0.55]],
		cab: [1.5, 1.55, 2.65, 3.05, 2.45], panes: [], cargo: [-3.4, 1.36, 3.35, 1.18] }
};

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function normalize(a) {
	var l = Math.sqrt(dot(a, a)) || 1;
	return [a[0] / l, a[1] / l, a[2] / l];
}
function average(points) {
	var s = [0, 0, 0];
	points.forEach(function (p) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; });
	return [s[0] / points.length, s[1] / points.length, s[2] / points.length];
}
function rgb(hex) {
	var n = parseInt(hex.slice(1), 16);
	return [n >> 16, (n >> 8) & 255, n & 255];
}
function mix(a, b, t) {
	return 'rgb(' + [0, 1, 2].map(function (i) {
		return Math.max(0, Math.min(255, Math.round(a[i] + (b[i] - a[i]) * t)));
	}).join(',') + ')';
}
function lerp(a, b, t) { return a + (b - a) * t; }

/*
 * A convex solid. faces are lists of points in car coordinates.
 * Each face gets an outward normal; decals are attached to a face
 * so that they are painted right after it and hidden with it.
 */
function solid(faces, color) {
	var all = [];
	faces.forEach(function (f) { all = all.concat(f); });
	var center = average(all);
	return {
		center: center,
		faces: faces.map(function (points) {
			var n = [0, 0, 0];
			points.forEach(function (p, i) {
				var c = cross(p, points[(i + 1) % points.length]);
				n = [n[0] + c[0], n[1] + c[1], n[2] + c[2]];
			});
			n = normalize(n);
			if (dot(n, sub(average(points), center)) < 0) {
				n = [-n[0], -n[1], -n[2]];
			}
			return { points: points, normal: n, color: color, decals: [] };
		})
	};
}

var ARC = 5; // points along each rounded corner
var RINGS = 4; // steps in the rounding between the body and its sides
var SPLIT = 6; // pieces of each straight edge, so the sides can curve

// move every edge of a convex polygon inward by d
function inset(points, d) {
	var turn = 0;
	points.forEach(function (p, i) {
		var q = points[(i + 1) % points.length];
		turn += p[0] * q[1] - q[0] * p[1];
	});
	var side = turn > 0 ? 1 : -1;
	var lines = points.map(function (p, i) {
		var q = points[(i + 1) % points.length];
		var dx = q[0] - p[0], dy = q[1] - p[1], l = Math.sqrt(dx * dx + dy * dy);
		return { x: p[0] - side * dy / l * d, y: p[1] + side * dx / l * d, dx: dx / l, dy: dy / l };
	});
	return lines.map(function (b, i) {
		var a = lines[(i + lines.length - 1) % lines.length];
		var den = a.dx * b.dy - a.dy * b.dx;
		if (Math.abs(den) < 1e-6) {
			return [b.x, b.y];
		}
		var t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / den;
		return [a.x + a.dx * t, a.y + a.dy * t];
	});
}

// replace every corner with a curve, reaching radii[i] along both of its edges
function rounded(points, radii, less) {
	var result = [];
	points.forEach(function (v, i) {
		var ends = [points[(i + points.length - 1) % points.length], points[(i + 1) % points.length]]
		.map(function (n) {
			var dx = n[0] - v[0], dy = n[1] - v[1], l = Math.sqrt(dx * dx + dy * dy);
			var t = Math.max(0.004, Math.min((radii[i] || 0) - less, l * 0.46)) / l;
			return [v[0] + dx * t, v[1] + dy * t];
		});
		for (var j = 0; j < ARC; ++j) {
			var k = j / (ARC - 1);
			result.push([0, 1].map(function (c) {
				return lerp(lerp(ends[0][c], v[c], k), lerp(v[c], ends[1][c], k), k);
			}));
		}
	});
	return result;
}

// add points along every edge longer than step
function densify(points, step) {
	var result = [];
	points.forEach(function (p, i) {
		var q = points[(i + 1) % points.length];
		var n = Math.ceil(Math.sqrt(Math.pow(q[0] - p[0], 2) + Math.pow(q[1] - p[1], 2)) / step);
		for (var j = 0; j < Math.max(1, n); ++j) {
			var t = j / Math.max(1, n);
			result.push([lerp(p[0], q[0], t), lerp(p[1], q[1], t)]);
		}
	});
	return result;
}

/*
 * Seen from above a car is widest between its axles and narrows towards
 * both ends. Returns the fraction of the full width at a given x.
 */
function planShape(spec) {
	if (!spec.taper) {
		return function () { return 1; };
	}
	var rear = spec.lower[0][0], nose = spec.lower[spec.lower.length - 1][0];
	var from = spec.axles[0] + 0.35, to = spec.axles[1] - 0.35;
	return function (x) {
		var t = x < from ? (from - x) / (from - rear) : (x > to ? (x - to) / (nose - to) : 0);
		t = Math.min(1, t);
		return 1 - spec.taper[x < from ? 0 : 1] * t * t;
	};
}

// the part of a polygon that lies within a convex one
function clipWithin(points, within) {
	var turn = 0;
	within.forEach(function (p, i) {
		var q = within[(i + 1) % within.length];
		turn += p[0] * q[1] - q[0] * p[1];
	});
	within.forEach(function (a, i) {
		var b = within[(i + 1) % within.length];
		var f = function (p) {
			return (turn > 0 ? 1 : -1) * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
		};
		var result = [];
		points.forEach(function (p, j) {
			var q = points[(j + 1) % points.length];
			var dp = f(p), dq = f(q);
			if (dp >= 0) {
				result.push(p);
			}
			if ((dp < 0) !== (dq < 0)) {
				var t = dp / (dp - dq);
				result.push([lerp(p[0], q[0], t), lerp(p[1], q[1], t)]);
			}
		});
		points = result;
	});
	return points;
}

/*
 * Extrude a convex side profile across the car. width(y) must be linear in y.
 * options.radii rounds the corners of the profile, options.bevel rounds the
 * edges between the body and its sides, options.under colors the underside.
 * faces[0] is the right side, faces[1] the left side.
 */
function prism(profile, widthAt, color, options) {
	options = options || {};
	var plan = options.plan || function () { return 1; };
	var width = function (y, x) { return widthAt(y) * plan(x); };
	var radii = options.radii || [], bevel = options.bevel || 0;
	var rings = [], count = bevel ? RINGS : 1;
	for (var k = 0; k < count; ++k) {
		var angle = count > 1 ? k / (count - 1) * Math.PI / 2 : 0;
		var d = bevel * (1 - Math.cos(angle));
		var curved = rounded(d ? inset(profile, d) : profile, radii, d);
		var split = [];
		curved.forEach(function (p, j) {
			split.push(p);
			if (j % ARC === ARC - 1) { // the straight part up to the next corner
				var q = curved[(j + 1) % curved.length];
				for (var n = 1; n < SPLIT; ++n) {
					split.push([lerp(p[0], q[0], n / SPLIT), lerp(p[1], q[1], n / SPLIT)]);
				}
			}
		});
		rings.push({
			points: split,
			out: bevel ? bevel * (1 - Math.sin(angle)) : 0
		});
	}
	var at = function (ring, j, sign) {
		var p = ring.points[j % ring.points.length];
		return [p[0], p[1], sign * (width(p[1], p[0]) - ring.out)];
	};
	var edge = rings[0], side = rings[count - 1];
	var length = edge.points.length;
	var faces = [1, -1].map(function (sign) {
		return side.points.map(function (p, j) { return at(side, j, sign); });
	});
	var under = [], flat = [];
	// the flat part of edge i of the profile runs between its two curved corners
	var stride = ARC + SPLIT - 1; // points from one corner to the next
	var flatStart = function (i) { return i * stride + ARC - 1; };
	for (var j = 0; j < length; ++j) {
		var i = Math.floor(j / stride);
		if (j === flatStart(i)) {
			flat[i] = faces.length;
		}
		if (options.under && i === profile.length - 1) {
			under.push(faces.length);
		}
		faces.push([at(edge, j, -1), at(edge, j, 1), at(edge, j + 1, 1), at(edge, j + 1, -1)]);
		[1, -1].forEach(function (sign) {
			for (var r = 0; r < count - 1; ++r) {
				faces.push([
					at(rings[r], j, sign), at(rings[r+1], j, sign),
					at(rings[r+1], j + 1, sign), at(rings[r], j + 1, sign)
				]);
			}
		});
	}
	var s = solid(faces, color);
	s.faces.forEach(function (f) { f.smooth = true; });
	under.forEach(function (n) { s.faces[n].color = options.under; });
	// details may reach into the rounded edge, or too much of them would be cut off
	var outline = bevel ? rounded(inset(profile, bevel * 0.25), radii, bevel * 0.25) : side.points;
	s.side = function (sign, points, c) {
		var clipped = clipWithin(points.map(function (p) { return [p[0], p[1]]; }), outline);
		if (clipped.length < 3) {
			return;
		}
		clipped = densify(clipped, 0.2);
		s.faces[sign > 0 ? 0 : 1].decals.push({
			color: c,
			points: clipped.map(function (p) { return [p[0], p[1], sign * width(p[1], p[0])]; })
		});
	};
	// u runs from the left side (0) to the right side (1), v along the edge (0 to 1)
	s.point = function (i, u, v) {
		var p = edge.points[flatStart(i)], q = edge.points[(flatStart(i) + SPLIT) % length];
		var x = lerp(p[0], q[0], v), y = lerp(p[1], q[1], v), w = width(y, x) - edge.out;
		return [x, y, lerp(-w, w, u)];
	};
	s.patch = function (i, u0, v0, u1, v1, c) {
		var points = [], n, N = 8;
		for (n = 0; n <= N; ++n) {
			points.push(s.point(i, u0, lerp(v0, v1, n / N)));
		}
		for (n = N; n >= 0; --n) {
			points.push(s.point(i, u1, lerp(v0, v1, n / N)));
		}
		var d = { color: c, points: points };
		s.faces[flat[i]].decals.push(d);
		return d;
	};
	// draw on top of the flat part of an edge
	s.decal = function (i, d) {
		s.faces[flat[i]].decals.push(d);
	};
	return s;
}

function box(x0, x1, y0, y1, z0, z1, color) {
	var p = function (x, y, z) { return [x, y, z]; };
	return solid([
		[p(x0,y0,z0), p(x1,y0,z0), p(x1,y1,z0), p(x0,y1,z0)],
		[p(x0,y0,z1), p(x1,y0,z1), p(x1,y1,z1), p(x0,y1,z1)],
		[p(x0,y0,z0), p(x0,y0,z1), p(x0,y1,z1), p(x0,y1,z0)],
		[p(x1,y0,z0), p(x1,y0,z1), p(x1,y1,z1), p(x1,y1,z0)],
		[p(x0,y1,z0), p(x1,y1,z0), p(x1,y1,z1), p(x0,y1,z1)],
		[p(x0,y0,z0), p(x1,y0,z0), p(x1,y0,z1), p(x0,y0,z1)]
	], color);
}

function circle(x, y, r, z, n) {
	var points = [];
	for (var i = 0; i < n; ++i) {
		var a = i / n * Math.PI * 2;
		points.push([x + Math.cos(a) * r, y + Math.sin(a) * r, z]);
	}
	return points;
}

function cylinder(x, r, z0, z1, color) {
	var a = circle(x, r, r, z0, 18), b = circle(x, r, r, z1, 18);
	var faces = [a, b];
	a.forEach(function (p, i) {
		var j = (i + 1) % a.length;
		faces.push([p, a[j], b[j], b[i]]);
	});
	return solid(faces, color);
}

// the dark opening around a wheel, on the side of the body
function arch(body, spec, x, sign) {
	var r = spec.wheel, R = r * 1.17, points = [], n = 12;
	var start = Math.asin(Math.max(-1, (spec.sill - r) / R));
	for (var i = 0; i <= n; ++i) {
		var a = lerp(start, Math.PI - start, i / n);
		points.push([x + Math.cos(a) * R, Math.min(r + Math.sin(a) * R, spec.belt - 0.02), 0]);
	}
	body.side(sign, points, DARK);
}

// keep the part of a polygon where sign * (x - at) >= 0
function clipX(points, at, sign) {
	var result = [];
	points.forEach(function (p, i) {
		var q = points[(i + 1) % points.length];
		var dp = sign * (p[0] - at), dq = sign * (q[0] - at);
		if (dp >= 0) {
			result.push(p);
		}
		if ((dp < 0) !== (dq < 0)) {
			var t = dp / (dp - dq);
			result.push([lerp(p[0], q[0], t), lerp(p[1], q[1], t)]);
		}
	});
	return result;
}

function sideGlass(cabin, spec) {
	var c = spec.cab, belt = spec.belt, roof = c[4];
	var y0 = belt + 0.07, y1 = roof - 0.1;
	var rearX = function (y) { return lerp(c[0], c[1], (y - belt) / (roof - belt)) + 0.11; };
	var frontX = function (y) { return lerp(c[3], c[2], (y - belt) / (roof - belt)) - 0.1; };
	var glass = [[rearX(y0), y0], [frontX(y0), y0], [frontX(y1), y1], [rearX(y1), y1]];
	var cuts = [-99].concat(spec.panes || [], [99]);
	for (var i = 0; i < cuts.length - 1; ++i) {
		if (spec.solidBefore !== undefined && cuts[i] < spec.solidBefore) {
			continue;
		}
		var pane = clipX(clipX(glass, cuts[i] + 0.05, 1), cuts[i+1] - 0.05, -1);
		var xs = pane.map(function (p) { return p[0]; });
		if (pane.length < 3 || Math.max.apply(Math, xs) - Math.min.apply(Math, xs) < 0.12) {
			continue;
		}
		[1, -1].forEach(function (s) {
			cabin.side(s, pane, GLASS);
		});
	}
}

/*
 * Build the lists of solids, in the order they must be painted.
 * Because the camera is always above the car, a solid that sits higher
 * can be painted after a lower one; only left/right and front/back
 * order depends on the angle.
 */
function build(type, paint) {
	var spec = SPECS[type] || SPECS.sedan;
	var w = spec.w, belt = spec.belt, sill = spec.sill, r = spec.wheel;
	var model = { inner: [], wheels: [], lower: null, mirrors: [], upper: [], top: [], plate: null };
	var isBus = !!spec.busDoor, isTruck = !!spec.cargo;
	var round = isBus || isTruck ? 0.6 : 1; // the working vehicles are squarer
	// corners, from the rear bottom up over the top to the front bottom
	var soft = spec.soft || 1;
	var radii = (spec.lower.length === 7 ? [0.14, 0.24, 0.3, 0.3, 0.55, 0.14, 0.08].map(function (r) { return r * soft; })
		: [0.14, 0.34, 0.34, 0.14, 0.14]).map(function (r) { return r * round; });
	var plan = planShape(spec);
	var body = model.lower = prism(spec.lower, function () { return w; }, paint, {
		radii: radii, bevel: 0.14 * round * soft, under: DARK, plan: plan
	});
	var rearX = spec.lower[0][0], noseX = spec.lower[spec.lower.length - 1][0];
	var last = spec.lower.length - 1;
	var rearEdge = 0; // edge from the rear bottom to the rear top
	var frontEdge = last - 1; // the vertical face of the nose

	[1, -1].forEach(function (s) {
		if (spec.cladding) {
			body.side(s, [[rearX, sill], [noseX, sill], [noseX, sill + 0.2], [rearX, sill + 0.2]], DARK);
		}
		if (spec.stripe) {
			body.side(s, [[rearX, 1.12], [noseX, 1.12], [noseX, 1.27], [rearX, 1.27]], DARK);
		}
		spec.axles.forEach(function (x) {
			arch(body, spec, x, s);
			model.inner.push(cylinder(x, r, s * (w - 0.32), s * w, TIRE));
			var outer = cylinder(x, r, s * w, s * (w + 0.05), TIRE);
			var face = outer.faces[1];
			face.decals.push({ color: RIM, points: circle(x, r, r * 0.6, s * (w + 0.05), 18) });
			face.decals.push({ color: TIRE, points: circle(x, r, r * 0.17, s * (w + 0.05), 8) });
			model.wheels.push({ sign: s, solid: outer });
		});
		// door seams and handles
		if (!isBus) {
			var doors = isTruck ? [1.55, 2.5]
				: (spec.cab ? [spec.cab[3] - 0.15].concat(spec.panes || [-0.4]) : [0.55, -0.55]);
			doors.forEach(function (x) {
				if (x < spec.axles[0] + r * 1.2 || x > spec.axles[1] - r * 0.8) {
					return;
				}
				var lo = sill + 0.08, hi = belt - 0.04;
				body.side(s, [[x, lo], [x + 0.025, lo], [x + 0.025, hi], [x, hi]], DARK);
				if (x < noseX - 1.8) {
					body.side(s, [[x + 0.12, belt - 0.2], [x + 0.36, belt - 0.2],
						[x + 0.36, belt - 0.14], [x + 0.12, belt - 0.14]], DARK);
				}
			});
		}
		if (spec.slider) {
			body.side(s, [[-2.3, 0.8], [-0.2, 0.8], [-0.2, 0.84], [-2.3, 0.84]], DARK);
		}
		// lamps seen from the side
		if (!isTruck) {
			body.side(s, [[rearX, belt - 0.31], [rearX + 0.42, belt - 0.27],
				[rearX + 0.42, belt - 0.16], [rearX, belt - 0.13]], TAIL);
		}
		var hoodY = spec.lower[frontEdge][1];
		body.side(s, [[noseX - 0.42, hoodY - 0.08], [noseX, hoodY - 0.17],
			[noseX, hoodY - 0.04], [noseX - 0.4, hoodY - 0.02]], HEAD);
	});

	// front: grille, bumper, headlights. v runs downwards on the nose
	var grille = spec.grille || [0.26, 0.4, 0.7]; // half width, top, bottom
	var lamps = spec.lamps || [0.22, 0.24]; // how far down, and how wide
	body.patch(frontEdge, 0.04, 0.05, 0.04 + lamps[1], lamps[0], HEAD);
	body.patch(frontEdge, 0.96 - lamps[1], 0.05, 0.96, lamps[0], HEAD);
	if (!spec.grille) {
		// a narrow slot between the lamps, above the main opening
		body.patch(frontEdge, 0.33, 0.1, 0.67, 0.2, DARK);
	}
	body.patch(frontEdge, 0.5 - grille[0], grille[1], 0.5 + grille[0], grille[2], DARK);
	[0.33, 0.66].forEach(function (k) {
		var v = lerp(grille[1], grille[2], k);
		body.patch(frontEdge, 0.52 - grille[0], v - 0.012, 0.48 + grille[0], v + 0.012, CHROME);
	});
	body.patch(frontEdge, 0, 0.74, 1, 1, DARK);
	// rear: bumper, tail lights. v runs upwards
	body.patch(rearEdge, 0, 0, 1, 0.22, DARK);
	body.patch(rearEdge, 0, 0.42, 0.21, 1, TAIL);
	body.patch(rearEdge, 0.79, 0.42, 1, 1, TAIL);
	if (spec.bed) {
		body.patch(rearEdge, 0.2, 0.86, 0.8, 0.9, DARK);
	}

	// license plate, centred on the rear face of the lower body
	var rearTop = spec.lower[1][1];
	var py = lerp(sill, rearTop, isBus || spec.bed ? 0.5 : 0.56);
	var scale = isBus ? 1.45 : (isTruck ? 1.15 : (type === 'van' ? 1.15 : 1));
	var ph = 0.26 * scale, pw = 0.84 * scale;
	if (isTruck) {
		py = lerp(sill, rearTop, 0.5);
	}
	model.plate = {
		color: '#f7f7f2',
		points: [
			[rearX, py + ph / 2, -pw / 2], [rearX, py + ph / 2, pw / 2],
			[rearX, py - ph / 2, pw / 2], [rearX, py - ph / 2, -pw / 2]
		],
		center: [rearX, py, 0], width: pw, height: ph, isPlate: true
	};

	// the hood seam and, for open beds and open tops, what is seen from above
	var hoodEdge = isBus || isTruck ? null : 3;
	if (hoodEdge !== null) {
		body.patch(hoodEdge, 0.2, 0.05, 0.215, 0.95, DARK);
		body.patch(hoodEdge, 0.785, 0.05, 0.8, 0.95, DARK);
	}
	var deck = function (x0, x1, u0, u1, color) {
		var inner = w - 0.15;
		var z0 = lerp(-inner, inner, u0), z1 = lerp(-inner, inner, u1);
		body.decal(2, { color: color, points: [
			[x0, belt, z0 * plan(x0)], [x1, belt, z0 * plan(x1)],
			[x1, belt, z1 * plan(x1)], [x0, belt, z1 * plan(x0)]
		] });
	};
	if (spec.bed) {
		deck(spec.bed[0], spec.bed[1], 0.08, 0.92, DARK);
		[0.26, 0.42, 0.58, 0.74].forEach(function (u) {
			deck(spec.bed[0] + 0.1, spec.bed[1] - 0.1, u - 0.012, u + 0.012, '#4a4f57');
		});
	}

	if (spec.cab) {
		var c = spec.cab, roof = c[4];
		var wb = w - (isBus ? 0 : 0.04);
		// how far the roof is narrower than the body, more on low sporty cars
		var wt = w - (isBus ? 0.06 : (isTruck ? 0.09 : spec.tuck));
		var corners = spec.roofRadii || [0.45, 0.45];
		// the glass goes on the flat part of an edge, so round its ends only a little
		corners = [Math.min(corners[0], 0.24), Math.min(corners[1], 0.14)];
		var crown = spec.crown || 0;
		var profile = crown
			? [[c[0], belt], [c[1], roof - crown], [lerp(c[1], c[2], 0.55), roof],
				[c[2], roof - crown], [c[3], belt]]
			: [[c[0], belt], [c[1], roof], [c[2], roof], [c[3], belt]];
		var windshield = profile.length - 2;
		var cabin = prism(
			profile,
			function (y) { return lerp(wb, wt, (y - belt) / (roof - belt)); },
			paint,
			{ radii: (crown ? [0.06, corners[0], 0.6, corners[1], 0.06]
					: [0.06, corners[0], corners[1], 0.06]).map(function (r) { return r * round; }),
				bevel: 0.12 * round * soft, plan: plan }
		);
		sideGlass(cabin, spec);
		cabin.patch(windshield, 0.05, 0.03, 0.95, 0.95, GLASS);
		if (spec.barnDoors) {
			cabin.patch(0, 0.492, 0, 0.508, 0.97, DARK);
			cabin.patch(0, 0.14, 0.62, 0.4, 0.86, GLASS);
			cabin.patch(0, 0.6, 0.62, 0.86, 0.86, GLASS);
		} else if (!isTruck) {
			cabin.patch(0, 0.1, isBus ? 0.35 : 0.16, 0.9, 0.86, GLASS); // rear window
		}
		if (isBus) {
			cabin.patch(2, 0.492, 0.08, 0.508, 0.92, DARK);
			cabin.patch(2, 0.22, 0.94, 0.78, 0.99, DARK); // destination sign
			[0.2, 0.5, 0.8].forEach(function (v) {
				cabin.patch(1, 0.3, v - 0.07, 0.7, v + 0.07, CHROME);
			});
			var d = spec.busDoor;
			// the door is on the curb side
			cabin.side(1, [[d[0], belt], [d[1], belt], [d[1], roof - 0.25], [d[0], roof - 0.25]], DARK);
			body.side(1, [[d[0], sill], [d[1], sill], [d[1], belt], [d[0], belt]], DARK);
			var mid = (d[0] + d[1]) / 2;
			[[d[0] + 0.07, mid - 0.04], [mid + 0.04, d[1] - 0.07]].forEach(function (p) {
				cabin.side(1, [[p[0], belt], [p[1], belt], [p[1], roof - 0.34], [p[0], roof - 0.34]], GLASS);
				body.side(1, [[p[0], sill + 0.15], [p[1], sill + 0.15], [p[1], belt], [p[0], belt]], GLASS);
			});
		}
		model.upper.push(cabin);
		if (spec.rails) {
			[1, -1].forEach(function (s) {
				var z = s * (wt - 0.14);
				model.top.push(box(c[1] + 0.2, c[2] - 0.2, roof, roof + 0.09, z - 0.05, z + 0.05, DARK));
			});
		}
	} else {
		// open top: cockpit, seats and a framed windshield
		deck(-0.95, 0.62, 0.1, 0.9, '#5a3d2e');
		deck(-0.95, -0.88, 0.1, 0.9, DARK);
		deck(0.35, 0.62, 0.1, 0.9, DARK);
		[1, -1].forEach(function (s) {
			model.upper.push(box(-0.66, -0.52, belt, belt + 0.27, s * 0.4 - 0.19, s * 0.4 + 0.19, '#7a4e38'));
		});
		var shield = prism([[0.62, belt], [0.24, belt + 0.38], [0.3, belt + 0.38], [0.72, belt]],
			function () { return w - 0.08; }, CHROME);
		shield.patch(0, 0.05, 0.08, 0.95, 0.9, GLASS);
		shield.patch(2, 0.05, 0.1, 0.95, 0.92, GLASS);
		model.upper.push(shield);
		model.upper.push(box(-1.28, -1.02, belt, belt + 0.09, -w + 0.14, w - 0.14, DARK));
	}

	if (spec.cargo) {
		var g = spec.cargo, gw = spec.cargo[3];
		var cargo = prism([[g[0], belt], [g[0], g[2]], [g[1], g[2]], [g[1], belt]],
			function () { return gw; }, paint, { radii: [0.06, 0.2, 0.2, 0.06], bevel: 0.09 });
		[1, -1].forEach(function (s) {
			for (var x = g[0] + 0.55; x < g[1] - 0.3; x += 0.6) {
				cargo.side(s, [[x, belt + 0.1], [x + 0.04, belt + 0.1], [x + 0.04, g[2] - 0.1], [x, g[2] - 0.1]], 'rgba(0,0,0,0.25)');
			}
		});
		// roll up door
		cargo.patch(0, 0.07, 0.04, 0.93, 0.94, 'rgba(255,255,255,0.14)');
		[0.2, 0.36, 0.52, 0.68, 0.84].forEach(function (v) {
			cargo.patch(0, 0.07, v, 0.93, v + 0.012, 'rgba(0,0,0,0.35)');
		});
		cargo.patch(0, 0.44, 0.06, 0.56, 0.1, DARK);
		model.upper.push(cargo);
	}

	// side mirrors
	var mx = spec.mirrorX !== undefined ? spec.mirrorX : (isTruck ? 2.95 : spec.cab[3] - 0.3);
	var my = isBus ? belt + 0.35 : belt, mh = isBus || isTruck ? 0.42 : 0.17;
	[1, -1].forEach(function (s) {
		var z0 = s * (w - 0.04), z1 = s * (w + 0.2);
		model.mirrors.push({ sign: s, solid: box(mx - 0.08, mx + 0.08, my, my + mh, z0, z1, paint) });
	});

	// overall size, for fitting and centring
	var xs = [rearX, noseX], top = 0, zmax = w + 0.2;
	model.upper.concat(model.top).forEach(function (s) {
		s.faces.forEach(function (f) {
			f.points.forEach(function (p) {
				xs.push(p[0]);
				top = Math.max(top, p[1]);
				zmax = Math.max(zmax, Math.abs(p[2]));
			});
		});
	});
	var minX = Math.min.apply(Math, xs), maxX = Math.max.apply(Math, xs);
	model.cx = (minX + maxX) / 2;
	model.height = top;
	model.halfLength = (maxX - minX) / 2;
	model.halfWidth = zmax;
	return model;
}

/**
 * Draws a simple 3D car into an SVG element, using Zdog
 * @method carModel
 * @static
 * @param {SVGElement} svg its contents are replaced
 * @param {String} type one of the body types in Travel's vehicles.json
 * @param {String} color "#rrggbb", anything else gives a neutral gray
 * @param {String} [plate] drawn on the rear of the car
 * @return {Object} with number property "yaw" (radians) and methods render(yaw), destroy()
 */
Travel.carModel = function (svg, type, color, plate) {
	var Zdog = window.Zdog;
	if (!Zdog) {
		throw new Error('Travel.carModel: Zdog is not loaded');
	}
	type = SPECS.hasOwnProperty(type) ? type : 'sedan';
	color = /^#[0-9a-f]{6}$/i.test(color) ? color : NEUTRAL;
	plate = String(plate || '').trim().slice(0, 12);

	var model = build(type, color);
	var p = PITCH, cp = Math.cos(p), sp = Math.sin(p);
	var radius = Math.sqrt(model.halfLength * model.halfLength + model.halfWidth * model.halfWidth);
	// cars are all drawn to one scale, so a big one looks bigger than a small
	// one; only those too big for the frame are shrunk to fit
	var zoom = Math.min(
		VIEW_W / (Math.max(radius, FRAME_RADIUS) * 2.02),
		VIEW_H / ((Math.max(model.height, FRAME_HEIGHT) * cp
			+ Math.max(radius, FRAME_RADIUS) * 2 * sp) * 1.06)
	);

	svg.setAttribute('width', VIEW_W);
	svg.setAttribute('height', VIEW_H);
	var illo = new Zdog.Illustration({ element: svg, zoom: zoom });
	var turn = new Zdog.Anchor({ addTo: illo });
	var shapes = [];

	// car coordinates to Zdog coordinates (y down), centred
	function zpoint(v) {
		return { x: v[0] - model.cx, y: model.height / 2 - v[1], z: v[2] };
	}

	function group() {
		var g = new Zdog.Group({ addTo: turn });
		g.order = 0;
		g.updateSortValue = function () { this.sortValue = this.order; };
		return g;
	}

	// smooth faces are outlined in their own color, so their seams don't show
	function shape(g, points, normal, base, edged, smooth) {
		var s = new Zdog.Shape({
			addTo: g,
			path: points.map(zpoint),
			front: { x: normal[0], y: -normal[1], z: normal[2] },
			backface: false,
			fill: true,
			stroke: edged ? 1.1 / zoom : false,
			color: base
		});
		var record = { shape: s, normal: normal, base: base, edged: edged, smooth: smooth };
		shapes.push(record);
		return record;
	}

	var plateRecord = null;
	function addSolid(s, isLower) {
		var g = group();
		s.faces.forEach(function (f) {
			shape(g, f.points, f.normal, f.color, true, f.smooth);
		});
		s.faces.forEach(function (f) {
			f.decals.forEach(function (d) {
				shape(g, d.points, f.normal, d.color, false);
			});
			if (isLower && plate && f.normal[0] < -0.99 && f.points[0][0] === model.plate.center[0]) {
				plateRecord = shape(g, model.plate.points, f.normal, model.plate.color, true);
			}
		});
		return g;
	}

	// ground shadow
	var shadow = group();
	shadow.order = -1000;
	var oval = [];
	for (var i = 0; i < 32; ++i) {
		var a = i / 32 * Math.PI * 2;
		oval.push([model.cx + Math.cos(a) * (model.halfLength + 0.1), 0, Math.sin(a) * (model.halfWidth + 0.05)]);
	}
	shape(shadow, oval, [0, 1, 0], 'rgba(0,0,0,0.2)', false);

	var inner = model.inner.map(function (s) { return { g: addSolid(s), c: s.center }; });
	var wheels = model.wheels.map(function (o) { return { g: addSolid(o.solid), c: o.solid.center, sign: o.sign }; });
	var lower = addSolid(model.lower, true);
	lower.order = 0;
	var mirrors = model.mirrors.map(function (o) { return { g: addSolid(o.solid), sign: o.sign }; });
	var upper = model.upper.map(function (s) { return { g: addSolid(s), c: s.center }; });
	var top = model.top.map(function (s) { return { g: addSolid(s), c: s.center }; });

	var text = null;
	if (plate && plateRecord) {
		var pl = model.plate;
		text = document.createElementNS(SVGNS, 'text');
		text.setAttribute('class', 'Travel_car_plate_text');
		text.setAttribute('text-anchor', 'middle');
		text.setAttribute('dominant-baseline', 'central');
		text.setAttribute('font-family', 'monospace');
		text.setAttribute('font-weight', 'bold');
		text.setAttribute('fill', '#14213d');
		// text is laid out in a space 100 times larger, to avoid minimum font sizes
		text.setAttribute('font-size', pl.height * 80);
		if (plate.length * pl.height * 48 > pl.width * 90) {
			text.setAttribute('textLength', pl.width * 90);
			text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
		}
		text.textContent = plate.toUpperCase();
	}

	var controller = {
		yaw: START_YAW,
		type: type,
		render: function (yaw) {
			if (yaw !== undefined) {
				this.yaw = yaw;
			}
			var cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
			// direction towards the camera, in car coordinates
			var d = [sy * cp, sp, cy * cp];
			var along = function (c) { return c[0] * d[0] + c[2] * d[2]; };
			inner.forEach(function (o) { o.g.order = -500 + along(o.c); });
			wheels.forEach(function (o) {
				var near = o.sign * d[2] > 0;
				o.g.order = (near ? 100 : -100) + along(o.c);
			});
			mirrors.forEach(function (o) { o.g.order = o.sign * d[2] > 0 ? 400 : 150; });
			upper.forEach(function (o) { o.g.order = 200 + along(o.c); });
			top.forEach(function (o) { o.g.order = 300 + along(o.c); });

			turn.rotate.x = -p;
			turn.rotate.y = this.yaw;

			// normal in view coordinates, matching Zdog's rotation
			var view = function (n) {
				var x = n[0] * cy - n[2] * sy;
				var z = n[2] * cy + n[0] * sy;
				var y = -n[1];
				return [x, y * cp + z * sp, z * cp - y * sp];
			};
			shapes.forEach(function (rec) {
				if (rec.base.charAt(0) !== '#') {
					return;
				}
				var lit = Math.max(0, dot(view(rec.normal), LIGHT));
				var c = rgb(rec.base);
				var k = 0.6 + 0.48 * lit;
				var shaded = [0, 1, 2].map(function (i) {
					return Math.min(255, c[i] * k + 34 * lit * lit);
				});
				rec.shape.color = mix(shaded, shaded, 0);
				var luma = 0.3 * shaded[0] + 0.6 * shaded[1] + 0.1 * shaded[2];
				// outline: lighter on dark paint and darker on light paint
				rec.edge = rec.smooth ? rec.shape.color : luma < 70 ? mix(shaded, [255, 255, 255], 0.28) : mix(shaded, [0, 0, 0], 0.35);
			});
			illo.updateRenderGraph();
			shapes.forEach(function (rec) {
				if (rec.edged && rec.edge && rec.shape.svgElement) {
					rec.shape.svgElement.setAttribute('stroke', rec.edge);
				}
			});

			var el = plateRecord && plateRecord.shape.svgElement;
			if (text && el && el.parentNode === svg) {
				var c = model.plate.center;
				var x = c[0] - model.cx, y = model.height / 2 - c[1];
				var ox = x * cy, oz = x * sy; // plate centre has z = 0
				var originY = y * cp + oz * sp;
				// screen images of the plate's right and down directions
				var ux = -sy, uy = cy * sp;
				text.setAttribute('transform', 'matrix(' + [
					ux / 100, uy / 100, 0, cp / 100, ox, originY
				].join(' ') + ')');
				svg.insertBefore(text, el.nextSibling);
			}
		},
		destroy: function () {
			while (svg.firstChild) {
				svg.removeChild(svg.firstChild);
			}
		}
	};
	controller.render();
	return controller;
};

Travel.carModel.types = Object.keys(SPECS);

function loadZdog(callback) {
	if (window.Zdog) {
		return callback();
	}
	Q.addScript('{{Travel}}/js/zdog.dist.min.js', callback);
}

function element(tag, className, parent) {
	var el = document.createElement(tag);
	el.className = className;
	if (parent) {
		parent.appendChild(el);
	}
	return el;
}

/**
 * Travel/car/preview tool.
 * The driver's face, a rotatable 3D model of their car, and optionally the license plate.
 * @class Travel/car/preview
 * @constructor
 * @param {Object} [options]
 *   @param {Object} [options.vehicle] {make, model, color: "#rrggbb" or "", type}
 *   @param {String} [options.userId] The driver, shown with Users/avatar
 *   @param {String} [options.plate=""] License plate; no plate is shown if empty
 *   @param {Number} [options.height] Maximum height of the car drawing, in pixels
 *   @param {Boolean} [options.stopRotation=false] Don't rotate automatically
 *   @param {Boolean} [options.noDrag=false] Don't let the user rotate the car
 */
Q.Tool.define("Travel/car/preview", function (options) {
	var tool = this;
	Q.addStylesheet('{{Travel}}/css/car.css', { slotName: 'Travel' });
	loadZdog(function () {
		if (tool.element.isConnected) {
			tool.refresh();
		}
	});
}, {
	vehicle: { make: '', model: '', color: '', type: 'sedan' },
	userId: null,
	plate: '',
	height: null,
	stopRotation: false,
	noDrag: false
}, {
	/**
	 * Redraw the tool from its state
	 * @method refresh
	 */
	refresh: function () {
		var tool = this, state = this.state;
		var vehicle = state.vehicle || {};
		var plate = String(state.plate || '').trim().slice(0, 12);

		if (!window.Zdog) {
			return; // the constructor calls refresh again once it has loaded
		}
		tool.stop();
		tool.element.textContent = '';

		var driver = element('div', 'Travel_car_driver', tool.element);
		if (state.userId) {
			var avatar = Q.Tool.setUpElement('div', 'Users/avatar', {
				userId: state.userId,
				icon: '80',
				contents: true
			}, null, tool.prefix);
			driver.appendChild(avatar);
			Q.activate(avatar);
		}

		var stage = element('div', 'Travel_car_stage', tool.element);
		var svg = document.createElementNS(SVGNS, 'svg');
		svg.setAttribute('class', 'Travel_car_svg');
		svg.setAttribute('role', 'img');
		stage.appendChild(svg);
		if (state.height) {
			svg.style.maxHeight = parseInt(state.height, 10) + 'px';
		}

		var caption = element('div', 'Travel_car_caption', tool.element);
		var name = element('div', 'Travel_car_name', caption);
		var label = [vehicle.make, vehicle.model].filter(Boolean).join(' ');
		name.textContent = label;
		if (vehicle.make && !vehicle.model) {
			// "Bus" and "Truck" are listed as makes without models, and are translated
			Q.Text.get('Travel/content', function (err, content) {
				var names = Q.getObject('vehicle', content) || {};
				name.textContent = names[vehicle.make] || vehicle.make;
				svg.setAttribute('aria-label', name.textContent);
			});
		}
		svg.setAttribute('aria-label', label || vehicle.type || 'car');
		if (plate) {
			// follows the car's name, as in: Lexus ES #ABC1234
			caption.appendChild(document.createTextNode(' '));
			element('span', 'Travel_car_plate', caption).textContent = '#' + plate.toUpperCase();
		}

		var car = tool.car = Travel.carModel(svg, vehicle.type, vehicle.color, plate);
		tool.animate(svg, car);
	},

	/**
	 * Start rotation and dragging for a drawn car
	 * @method animate
	 */
	animate: function (svg, car) {
		var tool = this, state = this.state;
		var frame = null, last = 0, visible = true, dragging = null, resumeAt = 0, pending = null;
		var motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
		var observer = null;

		function spinning() {
			return !state.stopRotation && !(motion && motion.matches)
				&& visible && !dragging && tool.element.isConnected;
		}
		function tick(now) {
			frame = null;
			if (!tool.element.isConnected) {
				return;
			}
			if (pending !== null) {
				car.render(pending);
				pending = null;
			} else if (spinning() && now >= resumeAt) {
				// about 30 frames per second is enough for a slow turn
				if (last && now - last < 30) {
					return run();
				}
				car.render(car.yaw + SPIN * Math.min(last ? now - last : 0, 100) / 1000);
			}
			last = now;
			if (spinning()) {
				run();
			}
		}
		function run() {
			if (frame === null) {
				frame = window.requestAnimationFrame(tick);
			}
		}
		function turnTo(yaw) {
			pending = yaw;
			run();
		}

		if (window.IntersectionObserver) {
			observer = new window.IntersectionObserver(function (entries) {
				visible = entries[entries.length - 1].isIntersecting;
				if (visible) {
					last = 0;
					run();
				} else if (frame !== null) {
					window.cancelAnimationFrame(frame);
					frame = null;
				}
			});
			observer.observe(svg);
		}
		var onMotion = function () { last = 0; run(); };
		if (motion && motion.addEventListener) {
			motion.addEventListener('change', onMotion);
		}

		if (!state.noDrag) {
			svg.classList.add('Travel_car_draggable');
			svg.setAttribute('tabindex', '0');
			svg.addEventListener('pointerdown', function (e) {
				if (e.button) {
					return;
				}
				dragging = { id: e.pointerId, x: e.clientX, yaw: pending === null ? car.yaw : pending };
				try { svg.setPointerCapture(e.pointerId); } catch (err) {}
				e.preventDefault();
			});
			svg.addEventListener('pointermove', function (e) {
				if (dragging && e.pointerId === dragging.id) {
					var width = svg.getBoundingClientRect().width || VIEW_W;
					turnTo(dragging.yaw + (e.clientX - dragging.x) / width * Math.PI * 2);
				}
			});
			var release = function (e) {
				if (dragging && e.pointerId === dragging.id) {
					dragging = null;
					resumeAt = window.performance.now() + RESUME_AFTER;
					last = 0;
					run();
				}
			};
			svg.addEventListener('pointerup', release);
			svg.addEventListener('pointercancel', release);
			svg.addEventListener('lostpointercapture', release);
			// keep the page from scrolling, and parents from treating this as a swipe
			['touchstart', 'touchmove'].forEach(function (type) {
				svg.addEventListener(type, function (e) {
					e.stopPropagation();
					if (e.cancelable) {
						e.preventDefault();
					}
				}, { passive: false });
			});
			svg.addEventListener('keydown', function (e) {
				var step = e.key === 'ArrowLeft' ? -0.3 : (e.key === 'ArrowRight' ? 0.3 : 0);
				if (step) {
					e.preventDefault();
					resumeAt = window.performance.now() + RESUME_AFTER;
					turnTo((pending === null ? car.yaw : pending) + step);
				}
			});
		}

		tool.stopAnimation = function () {
			if (frame !== null) {
				window.cancelAnimationFrame(frame);
				frame = null;
			}
			visible = false;
			if (observer) {
				observer.disconnect();
			}
			if (motion && motion.removeEventListener) {
				motion.removeEventListener('change', onMotion);
			}
		};
		run();
	},

	/**
	 * Stop the animation loop
	 * @method stop
	 */
	stop: function () {
		if (this.stopAnimation) {
			this.stopAnimation();
			this.stopAnimation = null;
		}
	},

	Q: {
		beforeRemove: function () {
			this.stop();
		}
	}
});

})(window.Q, window);
