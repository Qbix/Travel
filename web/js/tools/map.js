/**
 * Drop-in addition to Travel/map tool.
 * Adds addMarker(), moveMarker(), removeMarker() for arbitrary map pins
 * with custom images, onInvoke events, links, and touchlabels.
 *
 * Usage:
 *   tool.addMarker('building-350w42', {latitude: 40.757, longitude: -73.993}, {
 *       src: '/img/building-pin.png',
 *       size: 32,
 *       touchlabel: '350 W 42nd St · 47% canvassed',
 *       onInvoke: new Q.Event(function (markerId, coordinates) {
 *           // open building detail
 *       })
 *   });
 *
 *   tool.addMarker('canvasser-sarah', coords, {
 *       content: '<div class="canvasser-pin">SM</div>',
 *       touchlabel: 'Sarah M · 1,540 pts · 💎',
 *       link: '/canvasser/sarah',
 *       target: '_blank'
 *   });
 *
 * Paste this after the existing Travel/map tool definition,
 * or Q.Tool.define.call() to extend it.
 */

(function (Q, $, undefined) {

var _mapTool = Q.Tool.collection['Travel/map'];
if (!_mapTool) {
	console.warn('Travel/map tool not found — load Travel/map first');
	return;
}

var _proto = _mapTool.prototype;

/**
 * Add an arbitrary marker to the map with custom content.
 * Unlike addAvatar (which renders a Users/avatar tool),
 * this renders any image, HTML, or icon as a marker.
 * @method addMarker
 * @param {String} markerId Unique identifier for this marker
 * @param {Places.Coordinates} coordinates Where to place the marker
 * @param {Object} [options]
 * @param {String} [options.src] Image URL for the marker icon
 * @param {Number} [options.size=32] Pixel size of the marker image
 * @param {String} [options.content] Raw HTML content instead of an image.
 *   If both src and content are set, content wins.
 * @param {String} [options.className] CSS class to add to the marker element
 * @param {String} [options.touchlabel] Text shown as a touchlabel on press
 * @param {Q.Event} [options.onInvoke] Fired on tap/click.
 *   Handler receives (markerId, coordinates, marker, event).
 * @param {String} [options.link] URL to navigate to on tap (if no onInvoke)
 * @param {String} [options.target] Link target, e.g. '_blank'
 * @param {Boolean} [options.draggable=false] Whether the marker is draggable
 * @param {Q.Event} [options.onMove] Fired after drag ends with new coordinates
 * @param {Function} callback Called with (marker, element) after placement
 */
_proto.addMarker = function (markerId, coordinates, options, callback) {
	var tool = this;
	var state = tool.state;

	if (!state.googleMap) {
		// Queue for after map loads
		state.onMap.addOnce(function () {
			tool.addMarker(markerId, coordinates, options, callback);
		}, 'addMarker-' + markerId);
		return;
	}

	options = Q.extend({
		src: null,
		size: 32,
		content: null,
		className: '',
		touchlabel: null,
		onInvoke: null,
		link: null,
		target: '_blank',
		draggable: false,
		onMove: null
	}, options);

	// Remove existing marker with same ID
	if (tool.markers[markerId]) {
		tool.removeMarker(markerId);
	}

	Q.Places.Coordinates.from(coordinates, function (err) {
		if (err) {
			return console.warn('Travel/map addMarker:', err);
		}

		var lat = this.latitude;
		var lng = this.longitude;
		var position = new google.maps.LatLng(
			parseFloat(lat), parseFloat(lng)
		);

		// Build marker element
		var el = document.createElement('div');
		el.className = 'Travel_map_marker ' + (options.className || '');
		el.style.cursor = 'pointer';

		if (options.content) {
			el.innerHTML = options.content;
		} else if (options.src) {
			var img = document.createElement('img');
			img.src = options.src;
			img.style.width = options.size + 'px';
			img.style.height = options.size + 'px';
			img.style.display = 'block';
			img.style.borderRadius = '4px';
			el.appendChild(img);
		} else {
			// Default pin
			el.innerHTML = '<div style="width:12px;height:12px;'
				+ 'background:#c41e3a;border:2px solid white;'
				+ 'border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,.3)"></div>';
		}

		// Touchlabel
		if (options.touchlabel) {
			el.setAttribute('data-touchlabel', options.touchlabel);
		}

		// Click/tap handler
		el.addEventListener('click', function (e) {
			e.stopPropagation();
			if (options.onInvoke) {
				Q.handle(options.onInvoke, tool, [markerId, {
					latitude: lat, longitude: lng
				}, marker, e]);
			} else if (options.link) {
				var w = window.open(options.link, options.target || '_blank');
				if (w) w.focus();
			}
		});

		// Create RichMarker
		var marker = new RichMarker({
			map: state.googleMap,
			position: position,
			draggable: !!options.draggable,
			flat: true,
			anchor: RichMarkerPosition.MIDDLE,
			content: el
		});

		// Drag handler
		if (options.draggable && options.onMove) {
			google.maps.event.addListener(marker, 'dragend', function () {
				var pos = marker.getPosition();
				Q.handle(options.onMove, tool, [markerId, {
					latitude: pos.lat(),
					longitude: pos.lng()
				}, marker]);
			});
		}

		tool.markers[markerId] = marker;
		marker.markerElement = el;
		marker.markerOptions = options;

		// Activate touchlabels on the marker element
		if (options.touchlabel && Q.Visual && Q.Visual.activateTouchlabels) {
			Q.Visual.activateTouchlabels(el);
		}

		Q.handle(callback, tool, [marker, el]);
	});
};

/**
 * Move an arbitrary marker to new coordinates.
 * @method moveMarker
 * @param {String} markerId
 * @param {Object} coordinates {latitude, longitude}
 */
_proto.moveMarker = function (markerId, coordinates) {
	var marker = this.markers[markerId];
	if (!marker) {
		console.warn('Travel/map: moveMarker found no marker for ' + markerId);
		return;
	}
	var position = new google.maps.LatLng(
		parseFloat(coordinates.latitude),
		parseFloat(coordinates.longitude)
	);
	marker.position = position;
	if (typeof marker.position_changed === 'function') {
		marker.position_changed();
	}
};

/**
 * Remove an arbitrary marker from the map.
 * @method removeMarker
 * @param {String} markerId
 */
_proto.removeMarker = function (markerId) {
	var marker = this.markers[markerId];
	if (!marker) {
		return;
	}
	if (typeof marker.onRemove === 'function') {
		marker.onRemove();
	}
	if (typeof marker.setMap === 'function') {
		marker.setMap(null);
	}
	if (marker.markerElement && marker.markerElement.parentNode) {
		marker.markerElement.parentNode.removeChild(marker.markerElement);
	}
	delete this.markers[markerId];
};

/**
 * Add multiple markers at once.
 * @method addMarkers
 * @param {Object} markers Object of {markerId: {coordinates, options}}
 * @param {Function} callback Called when all markers are placed
 */
_proto.addMarkers = function (markers, callback) {
	var tool = this;
	var keys = Object.keys(markers);
	var pipe = new Q.Pipe(keys, function () {
		Q.handle(callback, tool);
	});
	Q.each(markers, function (id, config) {
		tool.addMarker(
			id,
			config.coordinates || config,
			config.options || {},
			pipe.fill(id)
		);
	});
};

})(Q, Q.jQuery);