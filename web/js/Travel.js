/**
 * Travel plugin's front end code
 *
 * @module Travel
 * @class Travel
 */

(function (Q, $, w) {

	var Users = Q.Users;
	var Streams = Q.Streams;
	var Places = Q.Places;

	var Travel = Q.Travel = Q.plugins.Travel = {};

	Q.text.Travel = {};

	/**
 * The text about offered rides. Falls back to English where it isn't translated.
 * @method offersText
 * @static
 * @param {Function} callback receives all of Travel/content, and its "offers" part
 */
Travel.offersText = function (callback) {
	Q.Text.get('Travel/content', function (err, content) {
		if (content && content.offers) {
			return callback(content, content.offers);
		}
		Q.Text.get('Travel/content', function (err, english) {
			callback(content, english.offers);
		}, {language: 'en'});
	});
};

Q.Tool.define({
		"Travel/trips": "{{Travel}}/js/tools/trips.js",
		"Travel/trip": "{{Travel}}/js/tools/trip.js",
		"Travel/trip/preview": "{{Travel}}/js/tools/trip/preview.js",
		"Travel/trip/related": "{{Travel}}/js/tools/trip/related.js",
		"Travel/trip/requests": "{{Travel}}/js/tools/trip/requests.js",
		"Travel/participants": "{{Travel}}/js/tools/travel/participants.js",
		"Travel/map": "{{Travel}}/js/tools/map.js",
		"Travel/car/preview": "{{Travel}}/js/tools/car/preview.js",
		"Travel/navigation": "{{Travel}}/js/tools/navigation.js",
		"Travel/offers": "{{Travel}}/js/tools/offers.js"
	});

	/**
	 * Travel Streams
	 * @module Travel-streams
	 * @main
	 */
	/**
	 * A Travel/trip stream
	 * @class Travel trip
	 * @constructor
	 * @param {Object} [fields] The fields of the stream
	 */
	Streams.define('Travel/trip', function (fields) {
		var stream = this;
		stream.fields.directions = fields.directions;
		stream.fields.coordinates = fields.coordinates;

		stream.onFieldChanged('coordinates').set(function (fields) {
			var coordinates1 = this.getAllCoordinates();
			var coordinates2 = JSON.parse(fields.coordinates);
			var changed = {};
			for (var userId in coordinates2) {
				var c1 = coordinates1[userId];
				var c2 = coordinates2[userId];
				if (!c1 || c1.latitude !== c2.latitude
					|| c1.longitude !== c2.longitude
					|| c1.heading !== c2.heading
					|| c1.speed !== c2.speed) {
					changed[userId] = coordinates2[userId];
				}
			}
			if (!Q.isEmpty(changed)) {
				Q.handle(Travel.Trip.onCoordinates(
					this.fields.publisherId, this.fields.name
				), this, [changed, c1, c2]);
			}
		}, 'Travel/trip');

		// on trip state changed
		stream.onAttribute('state').set(function (attributes, k) {
			Q.handle(Travel.Trip.onTripState, this, [attributes[k]]);

			if(attributes[k] === "ended"){
				Q.handle(Travel.Trip.onCancel, this);
			}
		}, 'Travel/trip');

		stream.onFieldChanged('directions').set(function (fields) {
			Q.handle(Travel.Trip.onRoute, this, [fields]);
		}, 'Travel/trip');

		stream.onAttribute('startTime').set(function (attributes, k) {
			Q.handle(Travel.Trip.onStartTime, this, [attributes, k]);
		}, 'Travel/trip');

		stream.onAttribute('endTime').set(function (attributes, k) {
			Q.handle(Travel.Trip.onEndTime, this, [attributes, k]);
		}, 'Travel/trip');

		// user state changed
		stream.onMessage('Travel/trip/user/state').set(function (message) {
			Q.handle(Travel.Trip.onUserState, this, [message]);
		}, 'Travel/trip');

		// user join trip
		stream.onMessage('Streams/joined').set(function (message) {
			Q.handle(Travel.Trip.onUserJoin, Travel.Trip, [message]);
		}, 'Travel/trip');

		// user leave trip
		stream.onMessage('Streams/leave').set(function (message) {
			Q.handle(Travel.Trip.onUserLeave, Travel.Trip, [message]);
		}, 'Travel/trip');

		// driver close to passenger
		stream.onMessage('Travel/trip/arriving').set(function (message) {
			Q.handle(Travel.Trip.onPassengerArriving, Travel.Trip, [message]);
		}, 'Travel/trip');

		// driver close to trip finish
		stream.onMessage('Travel/trip/finishing').set(function (message) {
			Q.handle(Travel.Trip.onFinishArriving, Travel.Trip, [message]);
		}, 'Travel/trip');

		// user received a message from chat
		stream.onMessage('Streams/chat/message').set(function (message) {
			Q.handle(Travel.Trip.onChatMessage, Travel.Trip, [message]);
		}, 'Travel/trip');
	}, {

		/**
		 * @method getAllCoordinates
		 * @return {Object} Contains {userId: coordinates} pairs
		 */
		getAllCoordinates: function () {
			return JSON.parse(this.fields.coordinates || '{}');
		},
		/**
		 * @method getCoordinates
		 * @param {String|Object} userId The id of a participant in the trip
		 * @return {Object|null} The coordinates of the user set in the trip
		 */
		getCoordinates: function (userId) {
			var coordinates = this.getAllCoordinates();
			return coordinates[userId];
		},
		/**
		 * @method setCoordinates
		 * @param {String|Object} userId The id of a user, or an array of userId: value pairs
		 * @param {Object} value The coordinates of the driver or the passenger pickup point
		 * @param {Number} value.latitude
		 * @param {Number} value.longitude
		 * @param {Number} value.heading
		 */
		setCoordinates: function (userId, value) {
			var coordinates = this.getAllCoordinates();
			coordinates[userId] = value;
			this.fields.coordinates = JSON.stringify(coordinates);
		},
		/**
		 * @method setUserState
		 * @param {String|Object} userId The id of a user
		 * @param {Function} callback
		 */
		getUserState: function (userId, callback) {
			Travel.Trip.getUserState(
				this.fields.publisherId,
				this.fields.name,
				userId, callback
			);
		},
		/**
		 * @method clearCoordinates
		 * @param {String} userId The name of the cordinates to remove
		 */
		clearCoordinates: function (userId) {
			var coordinates = this.getAllCoordinates();
			delete coordinates[userId];
			this.coordinates = JSON.stringify(coordinates);
		},
		/**
		 * Gets a route from the directions in the stream, if any.
		 * @param {Number} [index=0] Which route to return
		 * @return {Object|null}
		 */
		getRoute: function (index) {
			var directions = this.fields.directions && JSON.parse(this.fields.directions);
			return Q.getObject(['routes', index || 0], directions) || null;
		},

		/**
		 * Start driving in a trip
		 * @method start
		 * @param {Object} coordinates The coordinates of the pickup point
		 * @param {Number} coordinates.latitude
		 * @param {Number} coordinates.longitude
		 * @param {String} [coordinates.address] Additional address information may be useful
		 * @param {Function} [callback] callback
		 */
		start: function (coordinates, callback) {
			return Travel.Trip.start(
				this.fields.publisherId,
				this.fields.name,
				coordinates, callback
			);
		},
		/**
		 * Join some trip as a passenger
		 * @method join
		 * @param {String} userId The passenger's user id
		 * @param {Object} coordinates The coordinates of the pickup point
		 * @param {Number} coordinates.latitude
		 * @param {Number} coordinates.longitude
		 * @param {String} [coordinates.address] Additional address information may be useful
		 * @param {Function} [callback] callback
		 */
		join: function (userId, coordinates, callback) {
			return Travel.Trip.join(
				this.fields.publisherId,
				this.fields.name,
				userId, coordinates, callback
			);
		},
		/**
		 * Leave trip
		 * @method leave
		 * @param {String} userId The passenger's user id
		 * @param {Function} [callback] callback
		 */
		leave: function (userId, callback) {
			return Travel.Trip.leave(
				this.fields.publisherId,
				this.fields.name,
				userId, callback
			);
		},
		/**
		 * Update the coordinates, heading, speed etc. of a driver or passenger in a trip
		 * @method coordinates
		 * @param {String} userId The user id of a driver or passenger
		 * @param {Object} coordinates The coordinates of the pickup point
		 * @param {Number} coordinates.latitude
		 * @param {Number} coordinates.longitude
		 * @param {Number} [coordinates.heading]
		 * @param {Number} [coordinates.speed]
		 * @param {String} [coordinates.address] Additional address information may be useful
		 * @param {Function} [callback] callback
		 */
		coordinates: function (userId, coordinates, callback) {
			return Travel.Trip.coordinates(
				this.fields.publisherId,
				this.fields.name,
				userId, coordinates, callback
			);
		},
		/**
		 * Drivers can call this to indicate they've picked up a passenger.
		 * A passenger can call this to indicate they've been picked up.
		 * Pickups can automatically happen as well, if the plugin automatically
		 * determines a user has been picked up.
		 * @method state
		 * @param {String} userId The passenger's user id
		 * @param {String} state The passenger's new state
		 * @param {Function} [callback] callback
		 */
		state: function (userId, state, callback) {
			return Travel.Trip.state(
				this.fields.publisherId,
				this.fields.name,
				userId, state, callback
			);
		},
		/**
		 * Discontinue the trip, as a driver
		 * @method discontinue
		 */
		discontinue: function (callback) {
			return Travel.Trip.discontinue(
				this.fields.publisherId,
				this.fields.name,
				callback
			);
		},
		/**
		 * Complete the trip, as a driver
		 * @method complete
		 */
		complete: function (callback) {
			return Travel.Trip.complete(
				this.fields.publisherId,
				this.fields.name,
				callback
			);
		}
	});

	/**
	 * A trip taken by a driver and some passengers
	 * @class Trip
	 */
	Travel.Trip = function () {

	};

	// key for passenger location to store in localStorage
	Travel.Trip.passengerLocation = "Q.Travel.Trip.passengerLocation";

	var _onCoordinates = {};

	/**
	 * Returns Q.Event that occurs when the coordinates of one or more participants
	 * in a trip have changed.
	 * @event onCoordinates
	 * @param {String} publisherId
	 * @param {String} streamName
	 * @return {Q.Event}
	 */
	Travel.Trip.onCoordinates = Q.Event.factory(_onCoordinates, ["", ""]);

	/**
	 * Returns Q.Event that occurs when the trip start time changed.
	 * @event onStartTime
	 * @return {Q.Event}
	 */
	Travel.Trip.onStartTime = new Q.Event();

	/**
	 * Returns Q.Event that occurs when the trip end time changed.
	 * @event onEndTime
	 * @return {Q.Event}
	 */
	Travel.Trip.onEndTime = new Q.Event();

	/**
	 * Returns Q.Event that occurs when the trip route changed.
	 * @event onRoute
	 * @return {Q.Event}
	 */
	Travel.Trip.onRoute = new Q.Event();

	/**
	 * Returns Q.Event that occurs when the trip state changed.
	 * @event onTripState
	 * @return {Q.Event}
	 */
	Travel.Trip.onTripState = new Q.Event();

	/**
	 * Returns Q.Event that occurs when the user state changed.
	 * @event onUserState
	 * @return {Q.Event}
	 */
	Travel.Trip.onUserState = new Q.Event();

	/**
	 * Returns Q.Event that occurs when the user join trip.
	 * @event onUserJoin
	 * @return {Q.Event}
	 */
	Travel.Trip.onUserJoin = new Q.Event();

	/**
	 * Returns Q.Event that occurs when the user leave trip.
	 * @event onUserLeave
	 * @return {Q.Event}
	 */
	Travel.Trip.onUserLeave = new Q.Event();

	/**
	 * Returns Q.Event that occurs when the trip discontinued.
	 * @event onCancel
	 * @return {Q.Event}
	 */
	Travel.Trip.onCancel = new Q.Event();

	/**
	 * Returns Q.Event that occurs when the driver close to passenger.
	 * @event onPassengerArriving
	 * @return {Q.Event}
	 */
	Travel.Trip.onPassengerArriving = new Q.Event();

	/**
	 * Returns Q.Event that occurs when the driver close to trip finish.
	 * @event onFinishArriving
	 * @return {Q.Event}
	 */
	Travel.Trip.onFinishArriving = new Q.Event();

	/**
	 * Returns Q.Event that occurs when user receive a message from chat
	 * @event onChatMessage
	 * @return {Q.Event}
	 */
	Travel.Trip.onChatMessage = new Q.Event();

	/**
	 * Create a new trip, as a driver
	 * @method create
	 * @static
	 * @param {String} type The type of the trip, should be be "Travel/from" or "Travel/to"
	 * @param {Object} from The starting location of the trip
	 * @param {Number} from.latitude
	 * @param {Number} from.longitude
	 * @param {String} from.placeId Can be used instead of latitude and longitude
	 * @param {Object} to The destination of the trip
	 * @param {Number} to.latitude
	 * @param {Number} to.longitude
	 * @param {String} to.placeId Can be used instead of latitude and longitude
	 * @param {String} to.venue The name of the venue at the destination
	 * @param {Number} to.peopleMax Required. Max amount of people the car can fit, including driver
	 * @param {Function} callback
	 * @param {Object} options
	 * @param {boolean} [options.offerFromToo] Boolean flag indicate if driver offers "from" trip also. Please set "departTime" option in this case.
	 * @param {Object} options.relateTo
	 * @param {String} options.relateTo.publisherId
	 * @param {String} options.relateTo.streamName
	 * @param {Integer} options.arriveTime Unix timestamp. Time when "to" trip should arrive.
	 * @param {Integer} [options.departTime] Unix timestamp. Time when "from" trip should start.
	 * @param {Integer} [options.detourMax] Maximum minutes driver can spend driving to pick up passengers.
	 * @param {String|Array} [options.labels] Labels of the users who can see the trip. If specified, the trip is not accessible to the public.
	 */
	var _carSvgs = {};

	/**
	 * A picture of the driver's car, seen from above, in its color
	 * @method vehicleIcon
	 * @static
	 * @param {Object} vehicle with "type" and "color"
	 * @param {Boolean} pulse Whether to add the animated ring used on the map
	 * @param {Function} callback receives a data URL
	 */
	Travel.vehicleIcon = function (vehicle, pulse, callback) {
		var type = String(vehicle && vehicle.type || 'sedan').replace(/[^a-z]/g, '');
		var color = /^#[0-9a-f]{6}$/i.test(vehicle && vehicle.color) ? vehicle.color : '#c0c4cc';
		var url = Q.url('{{Travel}}/img/vehicles/' + type + '.svg');
		(_carSvgs[url] || (_carSvgs[url] = fetch(url).then(function (response) {
			if (!response.ok) {
				throw new Error('No picture for ' + type);
			}
			return response.text();
		}))).then(function (svg) {
			svg = svg.split('#BADA55').join(color);
			if (pulse) {
				svg = svg.replace('</svg>', '<style>.r{transform-origin:32px 32px;'
					+ 'animation:r 1.8s ease-out infinite}@keyframes r{from{transform:scale(.55);opacity:.8}'
					+ 'to{transform:scale(1);opacity:0}}@media (prefers-reduced-motion:reduce){.r{animation:none;opacity:0}}</style>'
					+ '<circle class="r" cx="32" cy="32" r="30" fill="none" stroke="#f26b1d" stroke-width="2.5"/></svg>');
			}
			callback('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
		})['catch'](function (e) {
			delete _carSvgs[url];
			console.warn(e);
		});
	};

	/**
	 * A line naming the car, with its picture
	 * @method vehicleElement
	 * @static
	 * @return {jQuery}
	 */
	Travel.vehicleElement = function (vehicle) {
		var $element = Q.jQuery("<div class='Travel_vehicle'>");
		var $img = Q.jQuery("<img alt=''>").appendTo($element);
		var $name = Q.jQuery("<span>").appendTo($element);
		Travel.vehicleIcon(vehicle, false, function (src) {
			$img.attr('src', src);
		});
		Q.Text.get('Travel/content', function (err, content) {
			var names = Q.getObject('vehicle', content) || {};
			$name.text(vehicle.model
				? vehicle.make + ' ' + vehicle.model
				: (names[vehicle.make] || vehicle.make));
		});
		return $element;
	};

	Travel.Trip.create = function (type, from, to, callback, options) {
		var fields = {
			type: type,
			from: from,
			to: to
		};
		Q.extend(fields, options);
		Q.req('Travel/trip', ['stream', 'participant'], function(){
			// last argumant always should be callback
			var args = Array.prototype.slice.call(arguments);
			args.push(callback);
			Q.handle(Travel.Trip.refreshStreams, this, args);
		}, {
			method: 'post',
			fields: fields
		});
	};
	/**
	 * Callback replacement function to call after each request
	 * It refresh all participated streams and execute callback defined in arguments of caller.
	 * Need to work without node
	 * @method refreshStreams
	 * @static
	 */
	Travel.Trip.refreshStreams = function(){
			var context = this;
			var args = Array.prototype.slice.call(arguments);
			var callback = args.pop();
			Streams.refresh(function(){
				Q.handle(callback, context, args);
			}, {
				messages: true,
				unlessSocket: true
			});
	};
	/**
	 * Subscribe user to some direction
	 * @method subscribe
	 * @static
	 * @param {String} type The type of the trip, should be be "Travel/from" or "Travel/to"
	 * @param {Object} location Location to which user want to subscribe
	 * @param {Number} location.latitude
	 * @param {Number} location.longitude
	 * @param {String} location.placeId Can be used instead of latitude and longitude
	 * @param {string} url Current page url
	 * @param {Function} callback
	 */
	Travel.Trip.subscribe = function (type, location, callback) {
		var fields = {
			type: type,
			location: location
		};
		Q.req('Travel/subscribe', [], function(){
			// last argumant always should be callback
			var args = Array.prototype.slice.call(arguments);
			args.push(callback);
			Q.handle(Travel.Trip.refreshStreams, this, args);
		}, {
			method: 'post',
			fields: fields
		});
	};
	/**
	 * UnSubscribe user from some direction
	 * @method unsubscribe
	 * @static
	 * @param {String} type The type of the trip, should be be "Travel/from" or "Travel/to"
	 * @param {Object} location Location to which user want to subscribe
	 * @param {Number} location.latitude
	 * @param {Number} location.longitude
	 * @param {String} location.placeId Can be used instead of latitude and longitude
	 * @param {Function} callback
	 */
	Travel.Trip.unsubscribe = function (type, location, callback) {
		var fields = {
			type: type,
			location: location
		};
		Q.req('Travel/unsubscribe', [], function(){
			// last argumant always should be callback
			var args = Array.prototype.slice.call(arguments);
			args.push(callback);
			Q.handle(Travel.Trip.refreshStreams, this, args);
		}, {
			method: 'post',
			fields: fields
		});
	};
	/**
	 * Start driving in a trip
	 * @method start
	 * @static
	 * @param {String} publisherId
	 * @param {String} streamName
	 * @param {Object} coordinates The coordinates of the pickup point
	 * @param {Number} coordinates.latitude
	 * @param {Number} coordinates.longitude
	 * @param {String} [coordinates.address] Additional address information may be useful
	 * @param {Function} [callback] callback
	 */
	Travel.Trip.start = function (publisherId, streamName, coordinates, callback) {
		var fields = {
			publisherId: publisherId,
			streamName: streamName,
			coordinates: coordinates
		};
		Q.req('Travel/start', 'stream', function(){
			// last argumant always should be callback
			var args = Array.prototype.slice.call(arguments);
			args.push(callback);
			Q.handle(Travel.Trip.refreshStreams, this, args);
		}, {
			method: 'post',
			fields: fields
		});
	};

	/**
	 * Join some trip as a passenger
	 * @method join
	 * @static
	 * @param {String} publisherId
	 * @param {String} streamName
	 * @param {String} userId The passenger's user id
	 * @param {Object} coordinates The coordinates of the pickup point
	 * @param {Number} coordinates.latitude
	 * @param {Number} coordinates.longitude
	 * @param {String} [coordinates.address] Additional address information may be useful
	 * @param {Function} [callback] callback
	 */
	Travel.Trip.join = function (publisherId, streamName, userId, coordinates, callback) {
		var fields = {
			publisherId: publisherId,
			streamName: streamName,
			coordinates: coordinates,
			userId: userId
		};
		Q.req('Travel/join', ['stream', 'status'], function(){
			// last argumant always should be callback
			var args = Array.prototype.slice.call(arguments);
			args.push(callback);
			Q.handle(Travel.Trip.refreshStreams, this, args);
		}, {
			method: 'post',
			fields: fields
		});
	};

	/**
	 * Leave some trip as a passenger
	 * @method leave
	 * @static
	 * @param {String} publisherId
	 * @param {String} streamName
	 * @param {String} userId The passenger's user id
	 * @param {Function} [callback] callback
	 */
	Travel.Trip.leave = function (publisherId, streamName, userId, callback) {
		var fields = {
			publisherId: publisherId,
			streamName: streamName,
			userId: userId
		};
		Q.req('Travel/leave', 'stream', function(){
			// last argumant always should be callback
			var args = Array.prototype.slice.call(arguments);
			args.push(callback);
			Q.handle(Travel.Trip.refreshStreams, this, args);
		}, {
			method: 'post',
			fields: fields
		});
	};

	/**
	 * Update the coordinates, heading, speed etc. of a driver or passenger in a trip
	 * @method coordinates
	 * @param {String} publisherId Trip stream publisherId (driver)
	 * @param {String} streamName Trip stream name
	 * @param {String} userId The user id of a driver or passenger
	 * @param {Object} coordinates The coordinates of the pickup point
	 * @param {Number} coordinates.latitude
	 * @param {Number} coordinates.longitude
	 * @param {Number} [coordinates.heading]
	 * @param {Number} [coordinates.speed]
	 * @param {String} [coordinates.address] Additional address information may be useful
	 * @param {Function} [callback] callback
	 */
	Travel.Trip.coordinates = function (publisherId, streamName, userId, coordinates, callback) {
		var fields = {
			publisherId: publisherId,
			streamName: streamName,
			coordinates: coordinates,
			userId: userId
		};
		Q.req('Travel/coordinates', 'stream', function(){
			// last argumant always should be callback
			var args = Array.prototype.slice.call(arguments);
			args.push(callback);
			Q.handle(Travel.Trip.refreshStreams, this, args);
		}, {
			method: 'post',
			fields: fields
		});
	};

	/**
	 * Drivers can call this to indicate they've picked up a passenger.
	 * A passenger can call this to indicate they've been picked up.
	 * Pickups can automatically happen as well, if the plugin automatically
	 * determines a user has been picked up.
	 * @method state
	 * @static
	 * @param {String} publisherId
	 * @param {String} streamName
	 * @param {String} userId The passenger's user id
	 * @param {String} state The passenger's new state
	 * @param {Function} [callback] callback
	 */
	Travel.Trip.state = function (publisherId, streamName, userId, state, callback) {
		var fields = {
			publisherId: publisherId,
			streamName: streamName,
			userId: userId,
			state: state
		};
		Q.req('Travel/state', 'stream', function () {
			var context = this;
			var args = Array.prototype.slice.call(arguments);
			// this ride only: the general refresh is skipped if one ran moments
			// ago, and a parked car would go on showing the old route
			Streams.Stream.refresh(publisherId, streamName, function () {
				Q.handle(callback, context, args);
			}, {messages: true, evenIfNotRetained: true});
		}, {
			method: 'post',
			fields: fields
		});
	};

	/**
	 * Discontinue the trip, as a driver
	 * @method discontinue
	 * @static
	 * @param {String} publisherId
	 * @param {String} streamName
	 * @param {Function} [callback] callback
	 */
	Travel.Trip.discontinue = function (publisherId, streamName, callback) {
		var fields = {
			publisherId: publisherId,
			streamName: streamName
		};
		Q.req('Travel/discontinue', 'stream', function(){
			// last argumant always should be callback
			var args = Array.prototype.slice.call(arguments);
			args.push(callback);
			Q.handle(Travel.Trip.refreshStreams, this, args);
		}, {
			method: 'post',
			fields: fields
		});
	};
	/**
	 * Complete the trip, as a driver
	 * @method complete
	 * @static
	 * @param {String} publisherId
	 * @param {String} streamName
	 * @param {Function} [callback] callback
	 */
	Travel.Trip.complete = function (publisherId, streamName, callback) {
		var fields = {
			publisherId: publisherId,
			streamName: streamName
		};
		Q.req('Travel/complete', 'stream', function(){
			// last argumant always should be callback
			var args = Array.prototype.slice.call(arguments);
			args.push(callback);
			Q.handle(Travel.Trip.refreshStreams, this, args);
		}, {
			method: 'post',
			fields: fields
		});
	};
	/**
	 * Get user state
	 * @method getUserState
	 * @static
	 * @param {String} publisherId
	 * @param {String} streamName
	 * @param {String} userId
	 * @param {Function} [callback] callback
	 */
	Travel.Trip.getUserState = function(publisherId, streamName, userId, callback) {
		Streams.get(publisherId, streamName, function (err, tripStream, extra) {
			var fem = Q.firstErrorMessage(err);
			if (fem) {
				return console.warn("Travel.Trip.getUserState: " + fem);
			}

			var userState = null;

			extra.participants = extra.participants || [];
			Q.each(extra.participants, function (index, participant) {
				if (participant.state !== 'participating') {
					return;
				}

				// filter by user id
				if(index !== userId){
					return;
				}

				var extra = participant.extra ? JSON.parse(participant.extra) : null;

				userState = Q.isPlainObject(extra) ? extra.state : null;

				Q.handle(callback, this, [userState, extra.timestamp]);
			}, {sort: 'insertedTime', ascending: false});
		}, {participants: 100});
	};

	/**
	 * Register current device to make possible send notifications later
	 * @method registerDevice
	 * @static
	 */
	Travel.Trip.registerDevice = function(){
		// register users device if it didn't registered yet
		Users.Device.subscribe(function(err, subscribed){
			var fem = Q.firstErrorMessage(err);
			if (fem) {
				console.error("Device registration: " + fem);
				return false;
			}

			if(subscribed) {
				console.log("device subscribed");
			} else {
				console.log("device Subscription fail!!!");
			}
		});
	};
	
	/**
	 * The address this person chose to be picked up at (rides TO somewhere)
	 * or dropped off at (rides FROM somewhere). Kept only in this browser,
	 * and sent to a driver when they ask to join that driver's ride.
	 * @method passengerPlace
	 * @static
	 * @param {String} tripType "Travel/to" or "Travel/from"
	 * @param {Object|null} [place] pass an object to save it, or null to forget it
	 * @return {Object|null}
	 */
	Travel.Trip.passengerPlace = function (tripType, place) {
		var key = Travel.Trip.passengerLocation + ':' + tripType;
		if (place === undefined) {
			try {
				return JSON.parse(localStorage.getItem(key)) || null;
			} catch (e) {
				return null;
			}
		}
		if (place) {
			localStorage.setItem(key, JSON.stringify(place));
		} else {
			localStorage.removeItem(key);
		}
		return place;
	};

	/**
	 * Ask where to be picked up or dropped off, and keep it for next time
	 * @method choosePlace
	 * @static
	 * @param {String} tripType "Travel/to" or "Travel/from"
	 * @param {Function} callback receives the place which was chosen
	 */
	Travel.choosePlace = function (tripType, callback) {
		Q.Places.Dialogs.location(function (coordinates) {
			if (!coordinates) {
				return;
			}
			coordinates.geocode(function () {
				var place = Q.take(this, [
					'latitude', 'longitude', 'distance', 'placeId', 'venue'
				]);
				Travel.Trip.passengerPlace(tripType, place);
				Q.handle(callback, Travel, [place]);
			});
		});
	};

	/**
	 * The rides offered to and from an event, in a dialog. Another person's
	 * ride opens on top of it, so that closing it comes back to the list.
	 * @method offeredRides
	 * @static
	 * @param {Object} options
	 *   @param {String} options.publisherId Of the event, or of a trip to it
	 *   @param {String} options.streamName
	 *   @param {String} options.title
	 *   @param {String} [options.emoji]
	 *   @param {Object} [options.tool] Other options of the Travel/offers tool
	 *   @param {Function} [options.onOwn] Receives the stream of their own ride,
	 *     after the dialog closes
	 */
	Travel.offeredRides = function (options) {
		var $content = Q.jQuery('<div>').tool('Travel/offers', Q.extend({
			publisherId: options.publisherId,
			streamName: options.streamName
		}, options.tool));
		Q.Dialogs.push({
			title: options.title,
			emoji: options.emoji || '\uD83D\uDE97',
			className: 'Travel_offers_dialog',
			removeOnClose: true,
			content: $content[0],
			onActivate: function (dialog) {
				var offers = Q.Tool.from($content[0], 'Travel/offers');
				if (!offers) {
					return;
				}
				offers.state.onOpen.set(function (ride) {
					Q.Streams.get(ride.publisherId, ride.streamName, function (err) {
						if (err) {
							return;
						}
						if (ride.mine && options.onOwn) {
							Q.Dialogs.close(dialog);
							return Q.handle(options.onOwn, this, [this]);
						}
						Q.invoke({
							title: this.fields.title,
							className: 'Travel_trip_dialog',
							removeOnClose: true,
							content: Q.jQuery('<div>').tool('Travel/trip', {
								publisherId: ride.publisherId,
								streamName: ride.streamName
							})[0],
							onClose: function () {
								offers.refresh();
							}
						});
					});
				}, offers);
			}
		});
	};

	Q.Users.onLogout.set(function () {
		localStorage.removeItem(Q.Travel.Trip.passengerLocation);
		Travel.Trip.passengerPlace("Travel/to", null);
		Travel.Trip.passengerPlace("Travel/from", null);
	}, 'Travel');

	/**
	 * Register current device to make possible send notifications later
	 * @method registerDevice
	 * @static
	 */
	Travel.Trip.unRegisterDevice = function(){
		// unregister users device
		Users.Device.unsubscribe(function(err){
			var fem = Q.firstErrorMessage(err);
			if (fem) {
				console.error("Device unregistration: " + fem);
				return false;
			}

			console.log("device unsubscribed");
		});
	}

	/**
	 * Speak to someone who is driving. Sentences wait their turn instead of
	 * cutting each other off, and turns go ahead of chat messages.
	 * This speaks even where the app keeps Q.Audio.speak quiet elsewhere.
	 * @method say
	 * @static
	 * @param {String} text
	 * @param {Object} [options]
	 * @param {Boolean} [options.urgent=false] say it next, ahead of the rest
	 * @param {String} [options.gender]
	 */
	/**
	 * Links that open the rest of a route, with its stops, in Google Maps or Apple Maps,
	 * starting from wherever the phone is
	 * @method mapLinks
	 * @static
	 * @param {Object|String} directions The trip stream's "directions"
	 * @return {Object|null} {google, apple, stops, googleStops}
	 */
	Q.Travel.mapLinks = function (directions) {
		if (typeof directions === 'string') {
			try { directions = JSON.parse(directions); } catch (e) { return null; }
		}
		var stops = [];
		Q.each(Q.getObject('routes.0.legs', directions), function (i, leg) {
			var p = leg.end_location;
			if (p) {
				stops.push((+(typeof p.lat === 'function' ? p.lat() : p.lat)).toFixed(6)
					+ ',' + (+(typeof p.lng === 'function' ? p.lng() : p.lng)).toFixed(6));
			}
		});
		if (!stops.length) {
			return null;
		}
		// Google takes at most 3 waypoints in a phone browser, so link to the next 4 stops
		var next = stops.slice(0, 4);
		var google = 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='
			+ encodeURIComponent(next[next.length - 1])
			+ (next.length > 1 ? '&waypoints=' + next.slice(0, -1).map(encodeURIComponent).join('%7C') : '');
		var apple = 'https://maps.apple.com/directions?'
			+ stops.slice(0, -1).map(function (s) { return 'waypoint=' + encodeURIComponent(s) + '&'; }).join('')
			+ 'destination=' + encodeURIComponent(stops[stops.length - 1])
			+ '&mode=driving';
		return {google: google, apple: apple, stops: stops.length, googleStops: next.length};
	};

	Q.Travel.say = function (text, options) {
		options = options || {};
		if (!text || Q.Travel.say.muted()) {
			return;
		}
		_sayQueue[options.urgent ? 'unshift' : 'push']({text: text, options: options});
		_sayNext();
	};
	Q.Travel.say.muted = function (muted) {
		try {
			if (muted !== undefined) {
				localStorage.setItem('Travel/say/muted', muted ? '1' : '');
				if (muted) {
					Q.Travel.stopSaying();
				}
			}
			return !!localStorage.getItem('Travel/say/muted');
		} catch (e) {
			return false;
		}
	};
	Q.Travel.stopSaying = function () {
		_sayQueue.length = 0;
		_saying = null;
		window.speechSynthesis && window.speechSynthesis.cancel();
	};
	var _sayQueue = [], _saying = null;
	function _sayNext() {
		if (_saying || !_sayQueue.length) {
			return;
		}
		var item = _saying = _sayQueue.shift();
		function done() {
			if (_saying === item) {
				clearTimeout(item.timeout);
				_saying = null;
				_sayNext();
			}
		}
		var language = Q.Text.languageLocale || 'en';
		var regions = {en: 'en-US', ru: 'ru-RU', he: 'he-IL', es: 'es-ES', fr: 'fr-FR'};
		var o = {
			mute: false,
			locale: language.indexOf('-') > 0 ? language : (regions[language] || language),
			onEnd: done
		};
		if (item.options.gender) {
			o.gender = item.options.gender;
		}
		// not every browser reports the end, so don't wait for it forever
		item.timeout = setTimeout(done, 2000 + item.text.length * 90);
		Q.Audio.speak(item.text, o);
	}

	/**
	 * Show people who asked for a seat at the end of the participants, faded.
	 * They aren't participants, so they take no seat until approved.
	 * @method showAsking
	 * @static
	 * @param {Element} element Contains a Streams/participants tool
	 * @param {Array} userIds
	 */
	Q.Travel.Trip.showAsking = function (element, userIds) {
		userIds = userIds || [];
		var key = userIds.join(' ');
		var tries = 0;
		clearInterval(element.Travel_asking);
		element.Travel_asking = setInterval(function () {
			var $list = $(element).find('.Streams_participants_avatars').first();
			if (!$list.length || !$list.children().length) {
				if (++tries > 30) {
					clearInterval(element.Travel_asking);
				}
				return;
			}
			clearInterval(element.Travel_asking);
			var $old = $list.children('.Travel_asking');
			if ($old.map(function () {
				return this.getAttribute('data-userId');
			}).get().join(' ') === key) {
				return $list.append($old);
			}
			$old.each(function () {
				Q.Tool.remove(this, true, true);
			});
			Q.each(userIds, function (i, userId) {
				$('<span class="Travel_asking">').attr('data-userId', userId)
					.appendTo($list)
					.tool('Users/avatar', {userId: userId, icon: 40, short: true}, Q.normalize(userId) + '_asking')
					.activate();
			});
			// each takes the place of an empty seat on screen
			var $blanks = $(element).find('.Streams_participants_blanks').children();
			$blanks.show().slice(0, userIds.length).hide();
		}, 300);
	};

	/**
	 * Tell people what's happening with their ride while the app is open.
	 * Emails and push notifications are only sent when it isn't.
	 */
	var _rideNotices = {
		'Calendars/reminders': {
			// "arriving" already has a notice, in the plugin config
			'Travel/trip/approaching': 'Approaching',
			'Travel/trip/leaving': 'Leaving',
			// asking for a seat, and the answers
			'Travel/trip/request': 'Request',
			'Travel/trip/accepted': 'Accepted',
			'Travel/trip/declined': 'Declined',
			'Travel/trip/withdrawn': 'Withdrawn',
			'Travel/trip/removed': 'Removed'
		},
		'Travel/trip': {
			'Travel/trip/started': 'Started',
			'Travel/trip/discontinued': 'Discontinued',
			'Travel/trip/user/state': 'LeftRide',
			'Streams/chat/message': 'Chat'
		}
	};
	Q.each(_rideNotices, function (streamType, types) {
		Q.each(types, function (messageType, key) {
			Q.plugins.Streams.onMessage(streamType, messageType).set(function (message) {
				// not the driver's own actions, and not old news
				if (message.byUserId === Q.plugins.Users.loggedInUserId()
				|| Date.now() - new Date(message.sentTime.replace(' ', 'T')).getTime() > 3600000) {
					return;
				}
				// only the driver needs to hear that someone left
				if (messageType === 'Travel/trip/user/state'
				&& (message.getInstruction('state') !== 'canceled'
				|| message.publisherId !== Q.plugins.Users.loggedInUserId())) {
					return;
				}
				// no need to announce what is already on screen
				if (messageType === 'Streams/chat/message'
				&& $('.Streams_chat_tool:visible').filter(function () {
					var chat = Q.Tool.from(this, 'Streams/chat');
					return chat && chat.state.streamName === message.streamName;
				}).length) {
					return;
				}
				// a page still open on the trip hears it even after they've left
				var riders = message.getInstruction('riders');
				if (riders && riders.indexOf(Q.plugins.Users.loggedInUserId()) < 0) {
					return;
				}
			Q.Text.get('Travel/content', function (err, text) {
					var template = Q.getObject(['messages', key], text);
					if (!template) {
						return;
					}
					var url = message.getInstruction('url');
					// whom the notice is about is whoever caused it, named
					// the way the person reading it is allowed to see them
					Q.plugins.Streams.Avatar.get(message.byUserId, function (err, avatar) {
						var name = !err && avatar && avatar.displayName({short: true});
						_show(name || message.getInstruction('passengerName')
							|| message.getInstruction('driverName'));
					});
					function _show(name) {
						Q.Notices.add({
							key: ['Travel', message.publisherId, message.streamName, messageType, message.ordinal].join(' '),
							content: template.interpolate({
								name: String(name || '').encodeHTML(),
								passenger: String(name || '').encodeHTML(),
								minutes: parseInt(message.getInstruction('minutes')) || '',
								content: String(message.content || '').substr(0, 100).encodeHTML()
							}),
							// while driving, chat is read out, so it needn't linger
							timeout: $(document.body).hasClass('Travel_driving') ? 8 : 30,
							handler: function () {
								url && Q.handle(url);
							}
						});
					}
				});
			}, 'Travel.rideNotices');
		});
	});
})(Q, Q.jQuery, window);