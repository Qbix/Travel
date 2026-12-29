(function (Q, $, window, undefined) {
var Travel = Q.Travel;

/**
 * @module Travel-tools
 */

/**
 * What a rider sees about their request for a seat, and what a driver sees
 * about who is asking. Lives inside a Travel/trip tool.
 * @class Travel/trip/requests
 * @constructor
 * @param {Object} options
 * @param {String} options.publisherId The driver
 * @param {String} options.streamName The trip
 * @param {Number} [options.seconds=15] How often to look for changes while waiting
 */
Q.Tool.define("Travel/trip/requests", function () {
	var tool = this;
	Q.Text.get('Travel/content', function (err, content) {
		tool.state.text = content.trip;
		tool.load();
	});
}, {
	publisherId: null,
	streamName: null,
	seconds: 15
}, {
	/**
	 * Ask the server where things stand, and show it
	 * @method load
	 */
	load: function () {
		var tool = this;
		var state = this.state;
		clearTimeout(tool.timeout);
		if (!state.text) {
			return;
		}
		Q.req('Travel/request', 'data', function (err, response) {
			// the trip may have been drawn again since we asked
			if (tool.removed || !document.body.contains(tool.element)) {
				return;
			}
			var msg = Q.firstErrorMessage(err, response && response.errors);
			if (msg) {
				console.warn('Travel/trip/requests: ' + msg);
				return tool.again();
			}
			var data = response.slots.data;
			state.data = data;
			tool.render(data);
			var box = $(tool.element).closest('.Travel_trip_tool')[0];
			if (box) {
				Travel.Trip.showAsking(box.querySelector('.Travel_trip_people') || box, data.asking);
			}
			if (data.open && (data.status === 'driver' || data.status === 'requested')) {
				tool.again();
			}
		}, {
			method: 'get',
			fields: Q.take(state, ['publisherId', 'streamName'])
		});
	},

	again: function () {
		var tool = this;
		clearTimeout(tool.timeout);
		tool.timeout = setTimeout(function () {
			if (!document.body.contains(tool.element)) {
				return;
			}
			// wait while nobody is looking, and while a question is being answered
			if (document.hidden || !tool.element.getClientRects().length
			|| $('.Q_dialog.Q_confirm, .Q_confirm_dialog').is(':visible')) {
				return tool.again();
			}
			tool.load();
		}, tool.state.seconds * 1000);
	},

	render: function (data) {
		var tool = this;
		var state = this.state;
		var text = state.text;
		var $el = $(tool.element).empty();
		var $trip = $el.closest('.Travel_trip_tool');
		var trip = $trip.length && Q.Tool.from($trip[0], 'Travel/trip');
		var isDriver = (data.status === 'driver');

		if (!isDriver) {
			var seated = (data.status === 'waiting' || data.status === 'riding');
			var was = $trip.attr('data-participantState');
			// the driver may have accepted or removed them since the page was drawn
			var now = was;
			if (seated && (was === 'observing' || was === 'canceled')) {
				now = data.status;
			} else if (!seated && (was === 'waiting' || was === 'riding')) {
				now = 'observing';
			}
			if (now !== was) {
				$trip.attr('data-participantState', now);
				if (trip) {
					trip.state.participantState = now;
					if (seated) {
						trip.showVehicle(trip.state.tripStream.getAttribute('vehicle'));
					}
				}
			}
			$trip.attr('data-request', data.open ? data.status : 'closed');
			$trip.find('button[name=pickMeUp]')
				.text(data.autoAccept ? text.pickMeUp : text.askToJoin);
			if (data.status === 'requested') {
				$('<div class="Travel_requests_status">').text(text.requestSent).appendTo($el);
				tool.button(text.cancelRequest, $el, function () {
					tool.send('cancel');
				});
			} else if (data.status === 'declined' || data.status === 'removed') {
				$('<div class="Travel_requests_status">').text(text[data.status]).appendTo($el);
			}
			return;
		}

		if (!data.open) {
			return;
		}
		var $label = $('<label class="Travel_requests_auto">').appendTo($el);
		var $box = $('<input type="checkbox">').prop('checked', data.autoAccept)
			.appendTo($label)
			.on('change', function () {
				$box.prop('disabled', true);
				tool.send('autoAccept', {autoAccept: $box.prop('checked') ? 1 : 0});
			});
		var $words = $('<span>').appendTo($label);
		$words.append($('<b>').text(text.autoAccept), $('<small>').text(text.autoAcceptHelp));

		tool.showRequests(data.requests, $el);
		tool.showRiders(data.riders, $el);
	},

	showRequests: function (requests, $el) {
		var tool = this;
		var text = this.state.text;
		if (Q.isEmpty(requests)) {
			return;
		}
		$('<h3>').text(text.requests).appendTo($el);
		Q.each(requests, function (i, request) {
			var $row = tool.row(request, $el);
			var parts = [];
			if (request.venue) {
				parts.push(request.venue);
			}
			if (request.minutes !== null) {
				parts.push(text.addsMinutes.interpolate({minutes: request.minutes}));
			}
			if (!request.fits) {
				parts.push(text.tooFar);
			}
			$('<small>').text(parts.join(' · ')).appendTo($row.find('.Travel_requests_who'));
			tool.button(text.accept, $row, function () {
				tool.send('accept', {userId: request.userId});
			});
			tool.button(text.decline, $row, function () {
				tool.send('decline', {userId: request.userId});
			}).addClass('Travel_requests_no');
		});
	},

	showRiders: function (riders, $el) {
		var tool = this;
		var state = this.state;
		var text = state.text;
		if (Q.isEmpty(riders)) {
			return;
		}
		$('<h3>').text(text.riders).appendTo($el);
		Q.each(riders, function (i, rider) {
			var $row = tool.row(rider, $el);
			tool.button(text.removeRider, $row, function () {
				var question = text.removeRiderConfirm.interpolate({name: rider.name.encodeHTML()});
				Q.confirm(question, function (yes) {
					if (!yes) {
						return;
					}
					Travel.Trip.leave(state.publisherId, state.streamName, rider.userId,
						function (err, response) {
							tool.done(err, response);
						});
				}, {ok: text.removeRider, cancel: text.No});
			}).addClass('Travel_requests_no');
		});
	},

	row: function (person, $parent) {
		var $row = $('<div class="Travel_requests_row">').appendTo($parent);
		$('<div class="Travel_requests_who">').append($('<b>').text(person.name)).appendTo($row);
		return $row;
	},

	button: function (label, $parent, handler) {
		return $('<button class="Q_button">').text(label).appendTo($parent)
			.on(Q.Pointer.fastclick, function () {
				var $this = $(this);
				if (!$this.hasClass('Q_working')) {
					handler();
				}
				return false;
			});
	},

	send: function (action, fields) {
		var tool = this;
		var state = this.state;
		// one thing at a time
		$('button', tool.element).addClass('Q_working');
		Q.req('Travel/request', [], function (err, response) {
			tool.done(err, response);
		}, {
			method: 'post',
			fields: Q.extend({action: action}, Q.take(state, ['publisherId', 'streamName']), fields)
		});
	},

	done: function (err, response) {
		var msg = Q.firstErrorMessage(err, response && response.errors);
		if (msg) {
			Q.alert(msg);
		}
		var tool = this;
		Q.Streams.Stream.refresh(tool.state.publisherId, tool.state.streamName, function () {
			tool.load();
		}, {messages: true, evenIfNotRetained: true});
	},

	Q: {
		beforeRemove: function () {
			clearTimeout(this.timeout);
		}
	}
});

})(Q, Q.jQuery, window);
