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
	 *   @param {Q.Event} [options.onNeedRide] Occurs when the user asks for a ride
	 *   @param {Number} [options.maxMiles=10] The map first shows no further than
	 *     this from the event
	 */
	Q.Tool.define("Travel/offers", function () {
		var tool = this;
		Q.addStylesheet('{{Travel}}/css/offers.css', {slotName: 'Travel'});
		tool.refresh();
	},

	{
		publisherId: null,
		streamName: null,
		maxMiles: 10,
		onNeedRide: new Q.Event(),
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
						return $("<p class='Travel_offers_note'>").text(text.None).appendTo($element);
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
					var $ride = $("<div class='Travel_offers_ride' tabindex='0'>")
						.css('border-left-color', ride.route.length ? color : '#ccc')
						.toggleClass('Travel_offers_mine', !!ride.mine)
						.appendTo($panel[type]);
					$cards[key] = $ride;

					$ride.append(ride.vehicle
						? Q.Tool.setUpElement('div', 'Travel/car/preview', {
							vehicle: ride.vehicle, userId: ride.publisherId,
							height: 100, noDrag: true
						}, tool.prefix + 'car_' + index)
						: Q.Tool.setUpElement('div', 'Users/avatar', {
							userId: ride.publisherId, icon: 40, contents: true
						}, tool.prefix + 'avatar_' + index));

					var $time = $("<div class='Travel_offers_time'>")
						.text((type === 'Travel/to' ? text.Arrives : text.Leaves).interpolate({
							time: ride.time ? new Date(ride.time * 1000).toLocaleTimeString([], {
								hour: 'numeric', minute: '2-digit'
							}) : ''
						}))
						.appendTo($ride);
					// how this ride concerns the viewer, ahead of its time, which
					// leaves the driver's picture in the middle of the card
					if (ride.mine) {
						$("<span class='Travel_offers_badge'>")
							.text(ride.driving ? text.YouDrive : (ride.status === 'requested'
								? '\uD83D\uDE4F ' + content.trips.Requested
								: content.trips.YourRide))
							.prependTo($time);
					}
					if (ride.minutes !== null && ride.minutes !== undefined && ride.fits !== false) {
						$("<b>").text(' · ' + content.trips.AddsMinutes.interpolate({minutes: ride.minutes}))
							.toggleClass('Travel_offers_long', ride.detourType === 'minutes'
								&& ride.detourMax > 0 && ride.minutes > ride.detourMax)
							.appendTo($time);
					}

					var facts = [];
					facts.push(ride.seats
						? text.Seats.interpolate({seats: ride.seats, total: ride.seatsTotal})
						: content.trips.Full);
					if (ride.fits === false) {
						facts.push(content.trips.ProbablyTooFar);
					}
					if (ride.detourMax) {
						var unit = text.units[ride.detourType] || ride.detourType;
						facts.push(text.Detour.interpolate({amount: ride.detourMax, unit: unit}));
					}
					// how to get a seat is no news to someone who has one or asked
					if (!ride.mine) {
						facts.push(ride.autoAccept ? content.trips.AutoAccepts : content.trips.NeedsApproval);
					}
					if (ride.parking) {
						facts.push(text.ParksAt.interpolate({name: ride.parking}));
					}
					if (!ride.shares && !ride.driving) {
						facts.push(text.NoRoute);
					}
					var $facts = $("<div class='Travel_offers_facts'>").appendTo($ride);
					Q.each(facts, function (k, fact) {
						$("<span>").text(fact).appendTo($facts);
					});

					$("<button class='Q_button Travel_offers_open'>")
						.text(text.ViewRide)
						.appendTo($ride)
						.on(Q.Pointer.fastclick, function (e) {
							e.stopPropagation();
							Q.handle(tool.state.onOpen, tool, [ride]);
							return false;
						});

					$ride.on(Q.Pointer.fastclick, function () {
						tool.select(tool.selected === key ? null : key);
					});
				});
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

			var $buttons = $("<div class='Travel_offers_buttons'>").appendTo($element);
			data.attending && $("<button class='Q_button Travel_offers_need'>")
				.text(content.trips.NeedRide)
				.appendTo($buttons)
				.on(Q.Pointer.fastclick, function () {
					Q.handle(tool.state.onNeedRide, tool);
					return false;
				});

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
