(function (Q) {
	/**
	 * Turn-by-turn guidance along a route: where the car is on the road,
	 * what comes next, and what should be said now. Has no DOM, so it can be tested.
	 * @class Q.Travel.Guidance
	 * @constructor
	 * @param {Array} legs Each has "steps" of {path: [{lat, lng}], instructions, maneuver}
	 * @param {Object} [options]
	 * @param {Array} [options.pickups] userIds picked up at the end of each leg, in order
	 * @param {Object} [options.said] what was already announced, kept across reroutes
	 */
	function Guidance(legs, options) {
		options = options || {};
		var pickups = options.pickups || [];
		var points = this.points = [];
		var events = this.events = [];
		var total = 0;
		this.said = options.said || {};
		this.along = 0;
		(legs || []).forEach(function (leg, i) {
			(leg.steps || []).forEach(function (step, k) {
				var path = step.path && step.path.length
					? step.path
					: [step.start_location, step.end_location];
				var text = String(step.instructions || '')
					.replace(/<div[^>]*>/g, '. ')
					.replace(/<[^>]+>/g, '')
					.replace(/\s+/g, ' ')
					.trim();
				path.forEach(function (p, j) {
					var point = {lat: _lat(p), lng: _lng(p)};
					var last = points[points.length - 1];
					if (last) {
						total += Guidance.meters(last, point);
					}
					point.d = total;
					points.push(point);
					// "head north" from a pickup isn't a turn, and would be said before it
					if (j === 0 && text && !(i && !k)) {
						events.push({
							type: 'turn',
							d: total,
							text: text,
							maneuver: step.maneuver || '',
							// a route that starts where the car now is says this again otherwise
							key: (i || k) ? text + '@' + point.lat.toFixed(4) + ',' + point.lng.toFixed(4)
								: 'start ' + text
						});
					}
				});
			});
			var userId = pickups[i];
			if (userId || i === legs.length - 1) {
				events.push({
					type: userId ? 'pickup' : 'destination',
					d: total,
					userId: userId,
					maneuver: 'arrive',
					key: userId ? 'pickup ' + userId : 'destination'
				});
			}
		});
		this.total = total;
	}

	/**
	 * Call with every new position of the car
	 * @method update
	 * @param {Object} position {lat, lng}
	 * @param {Number} speed meters per second
	 * @return {Object|null} with "snapped" (the point on the road, or null if off it),
	 *  "next" (the coming event, with "distance" in meters) and "say" (announcements)
	 */
	Guidance.prototype.update = function (position, speed) {
		var points = this.points;
		if (points.length < 2) {
			return null;
		}
		// a jump in GPS must not look like a very fast car
		speed = Math.min(speed || 0, 35);
		var best = null, ahead = null;
		for (var i = 1; i < points.length; i++) {
			var c = _project(position, points[i - 1], points[i]);
			if (!best || c.off < best.off) {
				best = c;
			}
			// roads cross and loop, so prefer where we were already heading
			if (c.along >= this.along - 30 && c.along <= this.along + 500
			&& (!ahead || c.off < ahead.off)) {
				ahead = c;
			}
		}
		var at = (ahead && ahead.off <= Math.max(40, best.off + 10)) ? ahead : best;
		var onRoad = at.off <= 50;
		if (onRoad) {
			this.along = at.along;
		}
		var along = this.along;
		var soon = Math.max(250, speed * 25);
		var now = Math.max(45, speed * 7);
		var say = [];
		var next = null;
		for (var j = 0; j < this.events.length; j++) {
			var e = this.events[j];
			var distance = e.d - along;
			var said = this.said[e.key] || 0;
			// a pickup or the end stays "next" a little past the point
			if (distance < (e.type === 'turn' ? -15 : -40)) {
				continue;
			}
			var here = (e.type === 'turn') ? now : 40;
			if (distance <= here) {
				if (said < 2) {
					say.push({event: e, stage: 'here', distance: Math.max(0, distance)});
					this.said[e.key] = 2;
				}
			} else if (distance <= soon && !said && !next && distance > here * 1.5) {
				say.push({event: e, stage: 'soon', distance: distance});
				this.said[e.key] = 1;
			}
			if (!next && distance > 10) {
				next = Q.copy ? Q.copy(e) : Object.assign({}, e);
				next.distance = distance;
			}
			if (distance > soon) {
				break;
			}
		}
		return {
			snapped: onRoad ? {lat: at.lat, lng: at.lng} : null,
			next: next,
			say: say
		};
	};

	/**
	 * A distance as it would be said or shown: feet and miles, or meters and kilometers
	 * @method format
	 * @static
	 */
	Guidance.format = function (meters, imperial, spoken) {
		if (imperial) {
			var feet = meters * 3.28084;
			if (feet < 1000) {
				return Math.max(50, Math.round(feet / 50) * 50) + (spoken ? ' feet' : ' ft');
			}
			var miles = (meters / 1609.34).toFixed(1);
			return miles + (spoken ? (miles === '1.0' ? ' mile' : ' miles') : ' mi');
		}
		if (meters < 1000) {
			return Math.max(10, Math.round(meters / 10) * 10) + (spoken ? ' meters' : ' m');
		}
		return (meters / 1000).toFixed(1) + (spoken ? ' kilometers' : ' km');
	};

	Guidance.meters = function (a, b) {
		var k = Math.PI / 180;
		var x = (b.lng - a.lng) * k * Math.cos((a.lat + b.lat) * k / 2);
		var y = (b.lat - a.lat) * k;
		return Math.sqrt(x * x + y * y) * 6371000;
	};

	function _project(p, a, b) {
		var scale = Math.cos(a.lat * Math.PI / 180);
		var dx = (b.lng - a.lng) * scale, dy = b.lat - a.lat;
		var n = dx * dx + dy * dy;
		var f = n ? (((p.lng - a.lng) * scale) * dx + (p.lat - a.lat) * dy) / n : 0;
		f = Math.max(0, Math.min(1, f));
		var point = {
			lat: a.lat + (b.lat - a.lat) * f,
			lng: a.lng + (b.lng - a.lng) * f
		};
		point.off = Guidance.meters(p, point);
		point.along = a.d + (b.d - a.d) * f;
		return point;
	}

	function _lat(p) {
		return typeof p.lat === 'function' ? p.lat() : +p.lat;
	}

	function _lng(p) {
		return typeof p.lng === 'function' ? p.lng() : +p.lng;
	}

	if (Q.Travel) {
		Q.Travel.Guidance = Guidance;
	}
	if (typeof module !== 'undefined') {
		module.exports = Guidance;
	}
})(typeof Q !== 'undefined' ? Q : {});
