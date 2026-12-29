(function (Q, $, window, undefined) {

	var Users = Q.Users;
	var Streams = Q.Streams;
	var Places = Q.Places;
	var Travel = Q.Travel;

	var colors = ['#1f77b4', '#e4572e', '#2e9e5b', '#8e44ad', '#c98a00', '#0f8b8d', '#c2185b', '#5d4037'];

	/**
	 * The rides being offered to and from an event, with a map of the routes
	 * which their drivers agreed to show
	 * @class Travel offers
	 * @constructor
	 * @param {Object} options
	 *   @param {String} options.publisherId The publisher of the event
	 *   @param {String} options.streamName The name of the event
	 *   @param {Q.Event} [options.onNeedRide] Occurs when the user asks for a ride
	 */
	Q.Tool.define("Travel/offers", function () {
		var tool = this;
		Q.addStylesheet('{{Travel}}/css/offers.css', {slotName: 'Travel'});
		tool.refresh();
	},

	{
		publisherId: null,
		streamName: null,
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
			var mapped = (venue && venue.latitude)
				|| data.rides.some(function (ride) { return ride.route.length; });
			var $panes = $("<div class='Travel_offers_panes'>").appendTo($element);
			var $map = mapped ? $("<div class='Travel_offers_map'>").appendTo($panes) : null;
			var $list = $("<div class='Travel_offers_list'>").appendTo($panes);
			var $cards = {};
			tool.lines = {};
			tool.selected = null;
			tool.data = data;

			// two panes beside each other wherever there is room for them
			function _fit() {
				$panes.toggleClass('Travel_offers_wide', !!$map && $panes.width() >= 600);
			}
			tool.observer && tool.observer.disconnect();
			if (window.ResizeObserver) {
				tool.observer = new ResizeObserver(_fit);
				tool.observer.observe(tool.element);
			}
			_fit();

			Q.each(['Travel/to', 'Travel/from'], function (i, type) {
				var rides = data.rides.filter(function (ride) { return ride.type === type; });
				if (!rides.length) {
					return;
				}
				$("<h3>").text(type === 'Travel/to' ? text.ToEvent : text.FromEvent).appendTo($list);
				Q.each(rides, function (j, ride) {
					var index = data.rides.indexOf(ride);
					var key = ride.publisherId + ' ' + ride.streamName;
					var color = colors[index % colors.length];
					var $ride = $("<div class='Travel_offers_ride' tabindex='0'>")
						.css('border-left-color', ride.route.length ? color : '#ccc')
						.toggleClass('Travel_offers_mine', !!ride.mine)
						.appendTo($list);
					$cards[key] = $ride;

					if (ride.mine) {
						$("<span class='Travel_offers_badge'>")
							.text(ride.driving ? text.YouDrive : content.trips.YourRide)
							.appendTo($ride);
					}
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
					facts.push(ride.autoAccept ? content.trips.AutoAccepts : content.trips.NeedsApproval);
					if (ride.parking) {
						facts.push(text.ParksAt.interpolate({name: ride.parking}));
					}
					if (!ride.route.length) {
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

			if (!$map) {
				return;
			}
			Places.loadGoogleMaps(function () {
				var google = window.google;
				var bounds = new google.maps.LatLngBounds();
				var map = new google.maps.Map($map[0], {
					zoom: 12,
					center: {lat: 0, lng: 0},
					mapTypeControl: false,
					streetViewControl: false,
					gestureHandling: 'cooperative'
				});
				Q.each(data.rides, function (i, ride) {
					if (!ride.route.length) {
						return;
					}
					var path = ride.route.map(function (p) {
						return {lat: p[0], lng: p[1]};
					});
					path.forEach(function (p) { bounds.extend(p); });
					var key = ride.publisherId + ' ' + ride.streamName;
					var line = tool.lines[key] = new google.maps.Polyline({
						map: map,
						path: path,
						strokeColor: colors[i % colors.length]
					});
					line.addListener && line.addListener('click', function () {
						tool.select(key, true);
					});
				});
				if (venue && venue.latitude) {
					var position = {lat: parseFloat(venue.latitude), lng: parseFloat(venue.longitude)};
					bounds.extend(position);
					new google.maps.Marker({map: map, position: position, label: '★'});
				}
				// the viewer's own pickup and drop-off
				Q.each(['to', 'from'], function (i, k) {
					if (!fields[k]) {
						return;
					}
					var position = {
						lat: parseFloat(fields[k].latitude),
						lng: parseFloat(fields[k].longitude)
					};
					bounds.extend(position);
					new google.maps.Marker({map: map, position: position, label: '🙋'});
				});
				map.fitBounds(bounds);
				tool.select(tool.selected);
			});
		},

		Q: {
			beforeRemove: function () {
				this.observer && this.observer.disconnect();
			}
		}
	});

})(Q, Q.jQuery, window);
