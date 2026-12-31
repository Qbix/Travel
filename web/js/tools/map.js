(function (Q, $, window, undefined) {

var Users = Q.Users;
var Streams = Q.Streams;
var Places = Q.Places;
var Travel = Q.Travel;

/**
 * Travel Tools
 * @module Travel-tools
 * @main
 */

/**
 * Used to manage locations, waypoints on a map. For each of the below parameters
 * of type Places.Coordinates, it can be anything that can be passed to
 * Places.Coordinates.from() method.
 * @class Travel map
 * @constructor
 * @param {Object} [options]
 *   @param {Places.Coordinates} options.center Required. Where to center the map
 *   @param {Integer} [options.zoom=12] Initial zoom level of the map
 *   @param {Object} [options.avatarOptions] Default options to provide to Users/avatar tool
 *   @param {Object} [options.avatars] Pairs of {userId: info} where the info has
 *     properties of Places.Coordinates, and possible "avatar" for Users/avatar tool options
 *   @param {Places.Coordinates} [options.from] Start coordinates
 *   @param {Places.Coordinates} [options.to] End coordinates
 *   @param {Number} [options.startTime] Time to start trip. Standard Unix time (seconds from 1970). If set, do not set startTime.
 *   @param {Number} [options.endTime] Time to end trip. Standard Unix time (seconds from 1970). If set, do not set endTime.
 *   @param {DirectionsResult} [options.directions] A saved result from a previous call to the routing service
 *   @param {Array} options.waypoints Array of waypoints (each is a Places.Coordinates)
 *   @param {Q.Event} options.onMap occurs when the map is loaded
 *   @param {Q.Event} options.onAvatarsAdded Q.event execute when all avatars added on map
 *   @param {Q.Event} options.onRouteCreated Q.event execute when route added on map
 *   @param {Object} [options.platform=Places.options.platform]
 *   @param {Object} [options.mapOptions] More options for google.maps.Map,
 *     such as renderingType and mapId
 *   @param {Boolean} [options.upright=false] Don't turn avatars by their heading
 */
Q.Tool.define("Travel/map", function (options) {
	var tool = this;
	var state = this.state;
	if (options.platform !== 'google') {
		throw new Q.Error("Travel/map only works with platform=google for now");
	}
	if (!state.center) {
		throw new Q.Error("Travel/map: please specify the center of the map");
	}
	state.from = state.from || state.driver;
	var pipe = Q.pipe(['styles', 'scripts'], tool.refresh.bind(tool));
	tool.markers = {};
	tool.$avatars = {};
	Q.addStylesheet('{{Travel}}/css/map.css', pipe.fill("styles"), { slotName: 'Travel' });
	Places.loadGoogleMaps(function () {
		Q.addScript('{{Travel}}/js/richmarker.js', pipe.fill("scripts"))
	});
	tool.rendering('avatars', function () {
		tool.renderAvatars();
		tool.renderRoute();
	});
	tool.rendering(['from', 'to', 'waypoints'], function () {
		tool.renderRoute();
	});

	// on tool element height changed - trigger google map resize
	Q.onLayout(tool.element).set(function () {
		if (!state.googleMap) {
			return;
		}

		google.maps.event.trigger(state.googleMap, 'resize');
	}, tool);


},

{
	platform: Places.options.platform,
	avatarOptions: {icon: 40, short: true, reflectChanges: false},
	avatars: {},
	from: null,
	to: null,
	center: null,
	zoom: 12,
	startTime: null,
	endTime: null,
	waypoints: [],
	mapOptions: null,
	upright: false,
	templates: {
		map: {
			name: 'Travel/map',
			fields: {}
		}
	},
	mapEvents: [
		'bounds_changed',
		'center_changed',
		'click',
		'dblclick',
		'drag',
		'dragend',
		'dragstart',
		'heading_changed',
		'idle',
		'maptypeid_changed',
		'mousemove',
		'mouseout',
		'mouseover',
		'projection_changed',
		'resize',
		'rightclick',
		'tilesloaded',
		'tilt_changed',
		'zoom_changed'
	],
	onRefresh: new Q.Event(),
    onMap: new Q.Event(),
	onAvatarsAdded: new Q.Event(),
	onRouteCreated: new Q.Event(),
	onMapEvent: Q.Event.factory()
},

{
	/**
	 * Refresh the display
	 * @method refresh
	 * @param {Function} callback
	 */
	refresh: function (callback) {
		var tool = this;
		var $te = $(tool.element);
		var state = tool.state;

		Q.Tool.clear(tool.element);

		Places.Coordinates.from(state.center, function (err) {
			if (err) {
                return console.warn(err);
			}

			state.googleMap = new google.maps.Map(tool.element, Q.extend({
				zoom: state.zoom,
				center: _position(this),
				mapTypeControl: false
			}, state.mapOptions));

            Q.handle(state.onMap, tool, arguments);

			Q.each(state.mapEvents, function (index, eventName) {
				state.googleMap.addListener(eventName, function() {
					Q.handle(state.onMapEvent(eventName), state.googleMap);
				});
			});

			state.directionsRenderer = null;
			var pipe = new Q.Pipe(['avatars', 'route'], function () {
				Q.handle(callback, tool, arguments);
				Q.handle(state.onRefresh, tool, arguments);
			});
			tool.renderAvatars(pipe.fill('avatars'));
			tool.renderRoute(pipe.fill('route'));
		});
	},
	/**
	 * Change map zoom to area with only some points.
	 * @method resumeZoomToDestination
	 * @param {array} points Array of points need to be zoomed on map
	 * @param {Object} [padding] Pixels to leave free at the top, right, bottom and left
	 */
	resumeZoomToDestination: function (points, padding) {
		var map = this.state.googleMap;

		if (!map) {
			return;
		}

		var bounds = new google.maps.LatLngBounds();
		for (var i = 0; i < points.length; i++) {
			bounds.extend(_position(points[i]));
		}

		map.fitBounds(bounds, padding);
	},
	/**
	 * Renders the route. If state.directions is not set, then
	 * makes a request to the routing service of the platform.
	 * @method renderRoute
	 * @param {object} params
	 * @param {bool} [params.suppressMarkers] whether suppress way points markers or not (false by default)
	 * @param {Function} callback
	 */
	renderRoute: function (params, callback) {
		var tool = this;
		var state = tool.state;

		// if params omitted, try implement it as callback
		if(typeof callback !== "function" && typeof params === "function") {
			callback = params;
		}

		if (state.directions) {
			_typecastRoutes(state.directions.routes);
			_display(state.directions);
			return;
		}
		if (!state.from || !state.to) {
			// run callback even if no route on the map
			Q.handle(callback, tool);
			return;
		}
		var waypoints = [];
		var from = _position(state.from);
		Q.each(state.waypoints, function (i, s) {
			waypoints.push({
				location: _position(s)
			});
		});
		var to = _position(state.to);
		if (state.directions) {
			_display(state.directions);
		} else {
			Places.route(from, to, waypoints, true, function (directions, status) {
				_display(directions);
			}, state);
		}
		function _display(directions) {
			var options = {};

			if (typeof params === "object") {
				for(var param in params){
					options[param] = !!Q.getObject(param, params);
				}
			}

			if (!state.directionsRenderer) {
				state.directionsRenderer = new google.maps.DirectionsRenderer();
				state.directionsRenderer.setMap(state.googleMap);
			}
			state.directionsRenderer.setOptions(options)
			state.directionsRenderer.setDirections(directions);
			state.directions = directions;

			Q.handle(state.onRouteCreated, tool);
			Q.handle(callback, tool);
		}
	},
	
	/**
	 * Remove all avatars from map and add again using state.avatars
	 * @method renderAvatars
	 * @param {Function} callback
	 */
	renderAvatars: function (callback) {
		var tool = this;
		var state = this.state;
		var marker, avatar;

		// remove all markers first
		for (userId in tool.markers) {
			if (!tool.markers.hasOwnProperty(userId)) continue;
			if (typeof tool.markers[userId] !== 'object') continue;
			marker = tool.markers[userId];
			if (typeof marker.onRemove === "function") {
				marker.onRemove(); // for rich marker
			}
			if (typeof marker.setMap === "function") {
				marker.setMap(null); // for standard google markers
			}
			if (marker.avatarTool) {
				marker.avatarTool.remove(true, true);
			}
		}
		tool.markers = {};
		tool.$avatars = {};
		var i = 0;
		var waitFor = Object.keys(state.avatars);
		var pipe = new Q.Pipe(waitFor, function(){
			Q.handle(state.onAvatarsAdded, tool);
			Q.handle(callback, tool);
		});
		for (var userId in state.avatars) {
			avatar = state.avatars[userId];
			Places.Coordinates.from(avatar, function (err) {
				var pos = Q.take(this, ['latitude', 'longitude', 'heading']);
				if (err) {
					return console.warn(err);
				}
				// cache results of geocoding for next time
				avatar.latitude = pos.latitude;
				avatar.longitude = pos.longitude;
				avatar.heading = pos.heading;
				tool.addAvatar(userId, avatar, pipe.fill(userId));
			});
		}
	},
	
	/**
	 * Add a user avatar tool on the map
	 * @method addAvatar
	 * @param {Object} user Object in format {userId: "..."}
	 * @param {Places.Coordinates} coordinates
	 * @param {Function} callback
	 */
	addAvatar: function (userId, coordinates, callback) {
		var tool = this;
		var state = tool.state;
		var toolId = "Users_avatar_" + userId;
		if (Q.isEmpty(coordinates)) {
			Places.Coordinates.from({userId: userId}, _add);
		} else {
			Places.Coordinates.from(coordinates, _add);
		}
		
		function _add(err) {
			if (err) {
				return console.warn(err);
			}
			if (tool.$avatars[userId]) {
				// this avatar was already added
				return;
			}
			var that = this;
			var position = _position(this);
			var $te = $(tool.element);
			var o = Q.extend({userId: userId},
				state.avatarOptions,
				coordinates && coordinates.avatar
			);

			// for cases when this method launch outside
			// check whether this avatar exist in state
			// and add if not
			if(Q.isEmpty(state.avatars[userId])){
				state.avatars[userId] = coordinates;
			}

			tool.$avatars[userId] = $('<div>')
			.appendTo($te)
			.tool('Users/avatar', o, toolId, tool.prefix)
			.activate(function () {
				var avatar = this;
				var marker = new RichMarker({
					map: state.googleMap,
					position: position,
					draggable: false,
					flat: true,
					anchor: RichMarkerPosition.MIDDLE,
					content: this.element
				});
				
				if (that.heading && !state.upright) {
					marker.content.style.transform =
					marker.content.style[Q.info.browser.prefix+'transform'] = 
					'rotate(' + that.heading + 'deg)';
				}

				// show the driver's own kind and color of car
				var car = coordinates && coordinates.avatar && coordinates.avatar.car;
				if (car) {
					var element = this.element;
					Travel.vehicleIcon(car, true, function (src) {
						function _show() {
							$(element).find('img').each(function () {
								if (this.getAttribute('src') !== src) {
									this.setAttribute('src', src);
								}
							});
						}
						_show();
						new MutationObserver(_show).observe(element, {
							childList: true, subtree: true,
							// lazy loading sets the image later
							attributeFilter: ["src"]
						});
					});
				}

				// add marker to global array
				tool.markers[userId] = marker;
				marker.avatarTool = this;

				// sometimes we have to update the marker's position for it to stick
				setTimeout(function () {
					marker.position_changed();
				}, 1000);
				
				Q.handle(callback, tool, [avatar, that]);
			});
			
			if (this.onUpdated) {
				this.onUpdated.set(function () {
					tool.moveAvatar(userId, this);
				}, tool);
			}
		}
	},
	
	/**
	 * Change avatar position on the map
	 * @method moveAvatar
	 * @param {String} userId
	 * @param {Object} coordinates Pass whatever changed
	 * @param {Number} [coordinates.latitude]
	 * @param {Number} [coordinates.longitude]
	 * @param {Number} [coordinates.heading]
	 */
	moveAvatar: function (userId, coordinates) {
		var avatar = this.state.avatars[userId];
		var original = Q.take(avatar, ['latitude', 'longitude', 'heading']);
		coordinates = Q.extend({}, avatar, coordinates);
		var marker = this.markers[userId];
		if (!marker) {
			console.warn("Travel/map: moveAvatar found no marker for " + userId);
			return;
		}
		marker.position = _position(coordinates);
		marker.position_changed();
		if ('heading' in coordinates) {
			if (!this.state.upright) {
				marker.content.style.transform =
				marker.content.style[Q.info.browser.prefix+'transform'] = 
				'rotate(' + coordinates.heading + 'deg)';
			}
			Q.extend(avatar, coordinates);
		}
	},
	/**
	 * remove avatar from map
	 * @method removeAvatar
	 * @param {String} userId
	 */
	removeAvatar: function (userId) {
		var marker = this.markers[userId];
		if (!marker) {
			console.warn("Travel/map: removeAvatar found no marker for " + userId);
			return;
		}
		marker.avatarTool.remove(true, true);
		marker.onRemove();

		// also remove fromstate and markers
		delete this.$avatars[userId];
		delete this.state.avatars[userId];
		delete this.markers[userId];
	},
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
	addMarker: function (markerId, coordinates, options, callback) {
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
	},

	/**
	 * Move an arbitrary marker to new coordinates.
	 * @method moveMarker
	 * @param {String} markerId
	 * @param {Object} coordinates {latitude, longitude}
	 */
	moveMarker: function (markerId, coordinates) {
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
	},

	/**
	 * Remove an arbitrary marker from the map.
	 * @method removeMarker
	 * @param {String} markerId
	 */
	removeMarker: function (markerId) {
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
	},

	/**
	 * Add multiple markers at once.
	 * @method addMarkers
	 * @param {Object} markers Object of {markerId: {coordinates, options}}
	 * @param {Function} callback Called when all markers are placed
	 */
	addMarkers: function (markers, callback) {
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
	},
	Q: {
		beforeRemove: function () {
			// remove all child tools
			var children = this.children('', 1);
			for (var id in children) {
				for (var n in children[id]) {
					children[id][n].remove(true, true);
				}
			}
		}
	}
});

function _position(loc) {
	return (loc.latitude && loc.longitude)
		? new google.maps.LatLng(
			parseFloat(loc.latitude),
			parseFloat(loc.longitude)
		) : loc;
}

function _typecastRoutes(routes){
    Q.each(routes, function(i, route) {
        route.bounds = _asBounds(route.bounds);
        // I don't think `overview_path` is used but it exists on the
        // response of DirectionsService.route()
        route.overview_path = _asPath(route.overview_polyline);
        Q.each(route.legs, function(i, leg){
            leg.start_location = _asLatLng(leg.start_location);
            leg.end_location   = _asLatLng(leg.end_location);
            Q.each(leg.steps, function(i, step){
                step.start_location = _asLatLng(step.start_location);
                step.end_location   = _asLatLng(step.end_location);
                step.path = _asPath(step.polyline);
            });

        });
    });
}

function _asBounds(boundsObject){
    if (!boundsObject || !boundsObject.southwest) {
        return boundsObject; // converted already
    }
    return new google.maps.LatLngBounds(_asLatLng(boundsObject.southwest),
                                   _asLatLng(boundsObject.northeast));
}

function _asLatLng(latLngObject){
    if (!latLngObject || typeof latLngObject.lat === 'function') {
        return latLngObject;
    }
    return new google.maps.LatLng(latLngObject.lat, latLngObject.lng);
}

function _asPath(encodedPolyObject){
    if (!encodedPolyObject || !encodedPolyObject.points) {
        return encodedPolyObject || [];
    }
    return google.maps.geometry.encoding.decodePath( encodedPolyObject.points );
}

})(Q, Q.jQuery, window);