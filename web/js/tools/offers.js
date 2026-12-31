(function (Q, $, window, undefined) {

	var Users = Q.Users;
	var Streams = Q.Streams;
	var Places = Q.Places;
	var Travel = Q.Travel;

	var colors = ['#1f77b4', '#e4572e', '#2e9e5b', '#8e44ad', '#c98a00', '#0f8b8d', '#c2185b', '#5d4037'];

	function _miles(point, venue) {
		var rad = Math.PI / 180;
		var lat1 = point.lat * rad, lat2 = parseFloat(venue.latitude) * rad;
		var dLng = (parseFloat(venue.longitude) - point.lng) * rad;
		var a = Math.pow(Math.sin((lat2 - lat1) / 2), 2)
			+ Math.cos(lat1) * Math.cos(lat2) * Math.pow(Math.sin(dLng / 2), 2);
		return 3958.8 * 2 * Math.asin(Math.sqrt(a));
	}

	// the lines beside the car, what matters most first
	function _notes(ride, text, content) {
		var t = content.trips;
		var notes = [];
		function _add(words, kind) {
			notes.push({text: words, kind: kind || ''});
		}
		if (ride.mine) {
			_add(ride.driving ? text.YouDrive : (ride.status === 'requested'
				? '\uD83D\uDE4F ' + t.Requested : t.YourRide), 'mine');
		} else if (ride.status === 'removed') {
			_add(t.YouWereRemoved, 'warn');
		}
		var known = (ride.minutes !== null && ride.minutes !== undefined);
		if (known && ride.fits !== false) {
			_add(t.AddsMinutes.interpolate({minutes: ride.minutes}),
				(ride.detourType === 'minutes' && ride.detourMax > 0
					&& ride.minutes > ride.detourMax) ? 'warn' : 'main');
		}
		if (ride.fits === false) {
			_add(t.ProbablyTooFar, 'warn');
		}
		_add(!ride.seats ? t.Full : (ride.seats === 1
			? t.SeatFree : t.SeatsFree.interpolate({count: ride.seats})));
		if (!ride.mine && ride.status !== 'removed') {
			_add(ride.autoAccept ? t.AutoAccepts : t.NeedsApproval);
		}
		// their own address says more than the driver's limit, once it's known
		if (!known && !ride.mine && ride.detourMax) {
			_add(text.Detour.interpolate({
				amount: ride.detourMax,
				unit: text.units[ride.detourType] || ride.detourType
			}));
		}
		if (ride.parking) {
			_add(text.ParksAt.interpolate({name: ride.parking}));
		}
		if (!ride.shares && !ride.driving) {
			_add(text.NoRoute);
		}
		if (ride.notAttending) {
			_add(t.NotAttending, 'warn');
		}
		return notes;
	}

	function _avatar(marker, icon, color) {
		var google = window.google;
		function _set(url) {
			marker.setIcon({
				url: url,
				scaledSize: new google.maps.Size(36, 36),
				anchor: new google.maps.Point(18, 18)
			});
		}
		// not every picture comes in every size, so try the others too
		var sizes = [80, 50, 40];
		function _load(i) {
			var url = Q.url(Users.iconUrl(icon, sizes[i]));
			var img = new Image();
			img.crossOrigin = 'anonymous';
			img.onload = function () {
				var canvas = document.createElement('canvas');
				canvas.width = canvas.height = 80;
				var c = canvas.getContext('2d');
				c.beginPath();
				c.arc(40, 40, 36, 0, 2 * Math.PI);
				c.fillStyle = '#fff';
				c.fill();
				c.save();
				c.clip();
				c.drawImage(img, 0, 0, 80, 80);
				c.restore();
				c.lineWidth = 7;
				c.strokeStyle = color;
				c.stroke();
				try {
					_set(canvas.toDataURL());
				} catch (e) {
					_set(url); // a picture from elsewhere stays square
				}
			};
			img.onerror = function () {
				if (i + 1 < sizes.length) {
					return _load(i + 1);
				}
				// a picture from a site which won't let it be redrawn
				var plain = new Image();
				plain.onload = function () {
					_set(url);
				};
				plain.src = url;
			};
			img.src = url;
		}
		// until then, and if there is no picture at all, the marker is a plain pin
		icon && _load(0);
	}

	/**
	 * The rides being offered to and from an event, with a map of the routes
	 * which their drivers agreed to show
	 * @class Travel offers
	 * @constructor
	 * @param {Object} options
	 *   @param {String} options.publisherId The publisher of the event
	 *   @param {String} options.streamName The name of the event
	 *   @param {String} [options.tripType] "Travel/to" or "Travel/from", the tab to open
	 *   @param {Boolean} [options.subscribed=false] Whether they are told of new rides
	 *   @param {Object} [options.subscribeLocation] Where rides they're told of go
	 *   @param {Number} [options.maxMiles=10] The map first shows no further than
	 *     this from the event
	 */
	Q.Tool.define("Travel/offers", function () {
		var tool = this;
		Q.addStylesheet('{{Travel}}/css/offers.css', {slotName: 'Travel'});
		Q.addStylesheet('{{Travel}}/css/trip.css', {slotName: 'Travel'});
		Q.addStylesheet('{{Travel}}/css/car.css', {slotName: 'Travel'});
		tool.tab = tool.state.tripType;
		tool.refresh();
	},

	{
		publisherId: null,
		streamName: null,
		maxMiles: 10,
		tripType: null,
		subscribed: false,
		subscribeLocation: null,
		onOpen: new Q.Event()
	},

	{
		refresh: function () {
			var tool = this;
			var state = tool.state;
			var fields = {publisherId: state.publisherId, streamName: state.streamName};
			// where they asked to be picked up and dropped off, if they chose that
			Q.each({to: 'Travel/to', from: 'Travel/from'}, function (key, type) {
				var place = Q.getObject('Trip.passengerPlace', Travel) && Travel.Trip.passengerPlace(type);
				if (place && place.latitude) {
					fields[key] = {latitude: place.latitude, longitude: place.longitude};
				}
			});
			Travel.offersText(function (content, text) {
				Q.req('Travel/offers', 'data', function (err, response) {
					var msg = Q.firstErrorMessage(err, response && response.errors);
					var $element = $(tool.element).empty();
					if (msg) {
						return $("<p class='Travel_offers_note'>").text(msg).appendTo($element);
					}
					var data = response.slots.data;
					if (!data.count) {
						$("<p class='Travel_offers_note'>").text(text.None).appendTo($element);
						return tool.subscribeButton(content, data);
					}
					if (!data.details) {
						return $("<p class='Travel_offers_note'>")
							.text(text.OnlyGoing.interpolate({count: data.count}))
							.appendTo($element);
					}
					tool.render(data, text, content, fields);
				}, {method: 'get', fields: fields});
			});
		},

		/**
		 * Where they'd be picked up or dropped off, which sorts the rides.
		 * It is kept on this device, and used again when they ask to join.
		 * @method placeRow
		 * @param {String} type "Travel/to" or "Travel/from"
		 * @param {Object} content Travel/content
		 * @return {jQuery}
		 */
		placeRow: function (type, content) {
			var tool = this;
			var t = content.trips;
			var isTo = (type === 'Travel/to');
			var place = Travel.Trip.passengerPlace(type);
			var $row = $("<div class='Travel_offers_place' role='button' tabindex='0'>")
				.toggleClass('Travel_offers_place_none', !place);
			var $words = $("<span>").appendTo($row);
			$("<b>").text('\uD83D\uDCCD ' + (place
				? (isTo ? t.PickupAt : t.DropOffAt).interpolate({address: place.venue})
				: (isTo ? t.SetPickup : t.SetDropOff)
			)).appendTo($words);
			$("<small>").text(t.AddressHint).appendTo($words);
			if (place) {
				$("<span class='Travel_offers_change'>").text(t.Change).appendTo($row);
				$("<button class='Travel_offers_forget'>").text('\u2715')
					.attr({title: t.RemoveAddress, 'aria-label': t.RemoveAddress})
					.appendTo($row)
					.on(Q.Pointer.fastclick, function (e) {
						e.stopPropagation();
						Travel.Trip.passengerPlace(type, null);
						tool.refresh();
						return false;
					});
			}
			$row.on(Q.Pointer.fastclick, function () {
				Travel.choosePlace(type, function () {
					tool.refresh();
				});
				return false;
			});
			return $row;
		},

		/**
		 * To be told when a ride is offered, or to stop being told
		 * @method subscribeButton
		 */
		subscribeButton: function (content, data) {
			var tool = this;
			var state = tool.state;
			var t = content.trips;
			var location = state.subscribeLocation;
			if (!location || data.attending === false) {
				return;
			}
			var $box = $("<div class='Travel_offers_subscribe'>").appendTo(tool.element);
			var $button = $("<button class='Q_button'>").appendTo($box);
			var $notice = $("<small>").appendTo($box);
			function _label() {
				$button.text(state.subscribed ? t.Unsubscribe : t.Subscribe);
				$notice.text(state.subscribed
					? t.locationUnsubscribeNotice : t.locationSubscribeNotice);
			}
			_label();
			$button.on(Q.Pointer.fastclick, function () {
				var on = !state.subscribed;
				$button.addClass('Q_working');
				Travel.Trip[on ? 'subscribe' : 'unsubscribe'](
					tool.tab || 'Travel/to', location,
					function (err, response) {
						$button.removeClass('Q_working');
						var msg = Q.firstErrorMessage(err, response && response.errors);
						if (msg) {
							return Q.alert(msg);
						}
						state.subscribed = on;
						on && Travel.Trip.registerDevice();
						_label();
					}
				);
				return false;
			});
		},

		render: function (data, text, content, fields) {
			var tool = this;
			var $element = $(tool.element);
			var venue = data.venue;
			// a map with no routes on it would only be taking up room
			var mapped = data.rides.some(function (ride) { return ride.route.length; });
			var $panes = $("<div class='Travel_offers_panes'>").appendTo($element);
			// Google Maps sets the positioning of the element it draws in,
			// so another one around it is what sticks
			var $map = mapped ? $("<div class='Travel_offers_map'>").appendTo($panes) : null;
			var $canvas = mapped ? $("<div class='Travel_offers_canvas'>").appendTo($map) : null;
			var $list = $("<div class='Travel_offers_list'>").appendTo($panes);
			var $cards = {};
			tool.lines = {};
			tool.selected = null;
			tool.data = data;

			// one tab for each direction, the way home first once the event is on
			var types = ['Travel/to', 'Travel/from'];
			var titles = {'Travel/to': text.ToEvent, 'Travel/from': text.FromEvent};
			tool.tab = tool.tab || (data.started ? 'Travel/from' : 'Travel/to');
			var $tabs = $("<div class='Travel_offers_tabs' role='tablist'>").appendTo($list);
			var $tab = {}, $panel = {};
			var draw = null; // set once there is a map to draw on

			function _hasRoutes() {
				return data.rides.some(function (ride) {
					return ride.type === tool.tab && ride.route.length;
				});
			}

			// two panes beside each other wherever there is room for them
			function _fit() {
				$panes.toggleClass('Travel_offers_wide',
					!!$map && _hasRoutes() && $panes.width() >= 600);
			}

			function _show(type) {
				tool.tab = type;
				Q.each(types, function (i, t) {
					$tab[t].toggleClass('Q_selected', t === type).attr('aria-selected', t === type);
					$panel[t].toggle(t === type);
				});
				$map && $map.toggle(_hasRoutes());
				// the dialog is only extra wide while there is a map to put beside the list
				$element.closest('.Travel_offers_dialog')
					.toggleClass('Travel_offers_roomy', !!$map && _hasRoutes());
				_fit();
				tool.select && tool.select(null);
				draw && draw();
			}
			tool.observer && tool.observer.disconnect();
			if (window.ResizeObserver) {
				tool.observer = new ResizeObserver(_fit);
				tool.observer.observe(tool.element);
			}

			Q.each(types, function (i, type) {
				var rides = data.rides.filter(function (ride) { return ride.type === type; });
				$tab[type] = $("<button class='Travel_offers_tab' role='tab'>")
					.attr('data-type', type)
					.text(titles[type] + (rides.length ? ' (' + rides.length + ')' : ''))
					.appendTo($tabs)
					.on(Q.Pointer.fastclick, function () {
						_show(type);
						return false;
					});
				$panel[type] = $("<div class='Travel_offers_panel' role='tabpanel'>")
					.attr('data-type', type)
					.appendTo($list);
				if (!rides.length) {
					$("<p class='Travel_offers_note'>").text(text.None).appendTo($panel[type]);
				}
				Q.each(rides, function (j, ride) {
					var index = data.rides.indexOf(ride);
					var key = ride.publisherId + ' ' + ride.streamName;
					var color = colors[index % colors.length];
					var $ride = $("<div class='Travel_offers_ride'>")
						.css('border-inline-start-color', ride.route.length ? color : '#888')
						.toggleClass('Travel_offers_mine', !!ride.mine)
						.appendTo($panel[type]);
					$cards[key] = $ride;

					var element = Q.Tool.setUpElement('div', 'Travel/trip/preview', {
						publisherId: ride.publisherId,
						streamName: ride.streamName,
						notes: _notes(ride, text, content),
						asking: ride.asking,
						showPlate: ride.mine && ride.status !== 'requested',
						onTap: function () {
							Q.handle(tool.state.onOpen, tool, [ride]);
						}
					}, tool.prefix + 'ride_' + index);
					$ride.append(element);
					if (!ride.vehicle) {
						$ride.addClass('Travel_offers_noCar');
					}
				});
				// after the rides of this direction
				if (rides.length) {
					tool.placeRow(type, content).prependTo($panel[type]);
				}
			});

			tool.select = function (key, fromMap) {
				tool.selected = key;
				Q.each($cards, function (k, $card) {
					$card.toggleClass('Q_selected', k === key);
				});
				Q.each(data.rides, function (i, ride) {
					var k = ride.publisherId + ' ' + ride.streamName;
					var line = tool.lines[k];
					if (!line) {
						return;
					}
					var on = (k === key);
					line.setOptions({
						strokeOpacity: on ? 1 : (key ? 0.15 : (ride.mine ? 1 : 0.75)),
						strokeWeight: on || (!key && ride.mine) ? 8 : 4,
						zIndex: on ? 1000 : (ride.mine ? 500 : i)
					});
				});
				if (key && fromMap && $cards[key]) {
					$cards[key][0].scrollIntoView({block: 'nearest', behavior: 'smooth'});
				}
			};

			tool.subscribeButton(content, data);

			$element.activate();
			_show(tool.tab);

			if (!$map) {
				return;
			}
			Places.loadGoogleMaps(function () {
				var google = window.google;
				var bounds;
				var overlays = []; // of [type, line or marker]
				var map = new google.maps.Map($canvas[0], {
					zoom: 12,
					center: {lat: 0, lng: 0},
					mapTypeControl: false,
					streetViewControl: false,
					fullscreenControl: false,
					gestureHandling: 'cooperative'
				});
				Q.each(data.rides, function (i, ride) {
					if (!ride.route.length) {
						return;
					}
					var path = ride.route.map(function (p) {
						return {lat: p[0], lng: p[1]};
					});
					// the road ends near the event, the line goes all the way to its pin
					if (venue && venue.latitude) {
						path[ride.type === 'Travel/from' ? 'unshift' : 'push']({
							lat: parseFloat(venue.latitude), lng: parseFloat(venue.longitude)
						});
					}
					var key = ride.publisherId + ' ' + ride.streamName;
					var line = tool.lines[key] = new google.maps.Polyline({
						path: path,
						strokeColor: colors[i % colors.length]
					});
					overlays.push([ride.type, line, path]);
					line.addListener && line.addListener('click', function () {
						tool.select(key, true);
					});
				});
				// the event, where every line starts or ends
				if (venue && venue.latitude) {
					var position = {lat: parseFloat(venue.latitude), lng: parseFloat(venue.longitude)};
					new google.maps.Marker({map: map, position: position, zIndex: 0});
				}
				// and each driver at the other end
				Q.each(data.rides, function (i, ride) {
					if (!ride.route.length) {
						return;
					}
					var p = ride.route[ride.type === 'Travel/from' ? ride.route.length - 1 : 0];
					var key = ride.publisherId + ' ' + ride.streamName;
					var marker = new google.maps.Marker({
						position: {lat: p[0], lng: p[1]},
						title: ride.driverName || '',
						zIndex: 10 + i, // above the pin of the event
						optimized: false
					});
					_avatar(marker, ride.icon, colors[i % colors.length]);
					overlays.push([ride.type, marker]);
					marker.addListener && marker.addListener('click', function () {
						tool.select(key, true);
					});
				});
				function _fitBounds() {
					// wide enough a margin that the pictures at the ends are whole
					bounds && map.fitBounds(bounds, 30);
				}
				// only the rides of the open tab
				draw = function () {
					bounds = null;
					overlays.forEach(function (o) {
						var on = (o[0] === tool.tab);
						o[1].setMap(on ? map : null);
						if (on && o[2]) {
							bounds = bounds || new google.maps.LatLngBounds();
							// someone far away shouldn't crowd everyone else onto the
							// event: they are there to see when the map is moved
							o[2].forEach(function (p) {
								if (!venue || !venue.latitude
								|| _miles(p, venue) <= tool.state.maxMiles) {
									bounds.extend(p);
								}
							});
						}
					});
					setTimeout(_fitBounds, 0);
				};
				draw();
				// the map may not have had its final size when the routes were fitted
				// into it: styles still loading, the dialog opening, a phone turned
				if (window.ResizeObserver) {
					var timeout;
					tool.mapObserver && tool.mapObserver.disconnect();
					tool.mapObserver = new ResizeObserver(function () {
						clearTimeout(timeout);
						timeout = setTimeout(_fitBounds, 100);
					});
					tool.mapObserver.observe($canvas[0]);
				}
				// a tap makes the map bigger or smaller, two fingers move and zoom it
				map.addListener && map.addListener('click', function () {
					$map.toggleClass('Travel_offers_expanded');
				});
				tool.select(tool.selected);
			});
		},

		Q: {
			beforeRemove: function () {
				this.observer && this.observer.disconnect();
			this.mapObserver && this.mapObserver.disconnect();
			}
		}
	});

})(Q, Q.jQuery, window);
