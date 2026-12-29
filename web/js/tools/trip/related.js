(function (Q, $, window, undefined) {
	var Streams = Q.Streams;
	var Travel = Q.Travel;
	var Places = Q.Places;

	/**
	 * Travel/trip/related tool.
	 * Renders a tool with related trips list
	 * @method Travel/trip/related
	 * @param {Object} [options] this is an object that contains parameters for this function
	 *   @param {String} options.publisherId The publisher id of category stream
	 *   @param {String} options.streamName The name of the stream of category stream
	 *   @param {String} options.tripType
	 *   @param {String} options.location Location defined by user
	 *   @param {Q.event} options.onLocationActivated Execute when included Places/location tool activated
	 */
	Q.Tool.define("Travel/trip/related", function _Travel_trip_related(options, preview) {
			var tool = this;
			var state = this.state;

			// set text
			Q.Text.get("Travel/content", function(err, result){
				var msg = Q.firstErrorMessage(err);
				if (msg) {
					throw new Q.Error(msg);
				}

				state.text = result;
			});

			//Q.addStylesheet('{{Travel}}/css/tripRelated.css', {slotName: 'Travel'});

			tool.refresh();
		},

		{
			publisherId: null,
			streamName: null,
			tripType: null,
			location: {},
			onLocationActivated: new Q.Event()
		},

		{
			refresh: function(){
				var tool = this;
				var state = this.state;

				// create box for trips list
				state.$tripsListElement = $("<div class='Travel_trip_related_list'>").appendTo(tool.element);

				// create title for Places/location tool
				var text = state.tripType === "Travel/to" ? state.text.trips.WhereToPick : state.text.trips.WhereToDrop;
				$("<h2>").text(text).appendTo(tool.element);

				// shows the chosen address, or that none is chosen
				state.$chosenElement = $("<div class='Travel_trip_chosen'>")
					.appendTo(tool.element)
					.on(Q.Pointer.fastclick, function () {
						if (state.chosen) {
							tool.askToRemove();
						} else if (state.previous) {
							tool.askToUse(state.previous);
						}
					});

				// create Places/location tool
				state.$placesLocationElement = $("<div>").appendTo(tool.element);

				// ste Places/location tool
				tool.setLocation();

				Q.Text.get("Travel/content", function (err, text) {
					state.text = text;
					state.chosen = Travel.Trip.passengerPlace(state.tripType);
					tool.showChosen();
					if (state.chosen) {
						state.location = {
							latitude: state.chosen.latitude,
							longitude: state.chosen.longitude
						};
						tool.refreshTrips();
					}
				});
			},
			/**
			 * Show which address is chosen, with a checkmark, or that none is.
			 * @method showChosen
			 */
			showChosen: function () {
				var tool = this;
				var state = tool.state;
				var text = state.text.trips;
				var isTo = (state.tripType === "Travel/to");
				var place = state.chosen || state.previous;
				var $el = state.$chosenElement.empty()
					.toggleClass("Q_selected", !!state.chosen)
					.toggleClass("Travel_trip_chosen_none", !place)
					.attr("aria-pressed", state.chosen ? "true" : "false");
				var $list = $(tool.element).closest(".Travel_trips_list");
				if (state.chosen) {
					$list.attr("data-locationSelected", 1);
				} else {
					$list.removeAttr("data-locationSelected");
				}
				if (!place) {
					$el.text(isTo ? text.NoPickup : text.NoDropOff);
					return;
				}
				$("<span class='Travel_trip_chosen_mark'>")
					.text(state.chosen ? "\u2713" : "").appendTo($el);
				var $words = $("<span>").appendTo($el);
				$("<small>").text(state.chosen
					? (isTo ? text.PickMeUpAt : text.DropMeOffAt)
					: text.TapToSelect
				).appendTo($words);
				$("<b>").text(place.venue).appendTo($words);
			},
			/**
			 * Explain what choosing this address does, then save it
			 * @method askToUse
			 * @param {Object} place with latitude, longitude, venue
			 */
			askToUse: function (place) {
				var tool = this;
				var state = tool.state;
				var text = state.text.trips;
				var isTo = (state.tripType === "Travel/to");
				var question = (isTo ? text.ConfirmPickup : text.ConfirmDropOff)
					.interpolate({address: place.venue.encodeHTML()});
				Q.confirm(question, function (yes) {
					if (!yes) {
						// undo the highlight in the picker
						state.$placesLocationElement
							.find(".Q_selected").removeClass("Q_selected");
						return;
					}
					state.chosen = state.previous = Travel.Trip.passengerPlace(state.tripType, place);
					state.location = {
						latitude: place.latitude,
						longitude: place.longitude
					};
					tool.showChosen();
					tool.refreshTrips();
				}, {
					title: '📍 ' + (isTo ? text.PickupTitle : text.DropOffTitle),
					ok: text.UseAddress
				});
			},
			/**
			 * Explain what deselecting the address does, then forget it
			 * @method askToRemove
			 */
			askToRemove: function () {
				var tool = this;
				var state = tool.state;
				var text = state.text.trips;
				var isTo = (state.tripType === "Travel/to");
				var question = (isTo ? text.RemovePickup : text.RemoveDropOff)
					.interpolate({address: state.chosen.venue.encodeHTML()});
				Q.confirm(question, function (yes) {
					if (!yes) {
						return;
					}
					state.previous = state.chosen;
					state.chosen = null;
					Travel.Trip.passengerPlace(state.tripType, null);
					state.$placesLocationElement
						.find(".Q_selected").removeClass("Q_selected");
					tool.showChosen();
				}, {
					title: '📍 ' + (isTo ? text.PickupTitle : text.DropOffTitle),
					ok: text.RemoveAddress
				});
			},
			refreshTrips: function () {
				var tool = this;
				var state = tool.state;

				if (Q.isEmpty(state.location)) {
					var place = Travel.Trip.passengerPlace(state.tripType);
					if (!place) {
						return;
					}
					state.location = {
						latitude: place.latitude,
						longitude: place.longitude
					};
				}

				// clean box
				Q.each(Q.Tool.from(state.$tripsListElement), function(){
					console.log(this);
				});

				// add throbber
				state.$tripsListElement.html($("<img />").prop("src", Q.info.imgLoading));

				// request trips list from server and fill preview tools
				Q.req("Travel/trips", "list", function (err, response) {
					var msg;
					if (msg = Q.firstErrorMessage(err, response && response.errors)) {
						throw new Q.Error(msg);
					}

					// clean box
					state.$tripsListElement.empty();

					var slots = response.slots.list;

					// add Travel/trip/preview tool for each trip
					Q.each(slots, function (index, data) {
						var $row = $("<div class='Travel_trip_row'>")
							.appendTo(state.$tripsListElement);
						var text = Q.getObject("text.trips", state) || {};
						var note = [];
						var mine = (data.status === 'waiting' || data.status === 'riding' || data.status === 'driver');
						if (mine) {
							note.push(text.YourRide);
						} else if (data.status === 'removed') {
							note.push(text.YouWereRemoved);
						} else if (data.full) {
							note.push(text.Full);
						} else {
							if (data.minutes !== null && data.minutes !== undefined) {
								note.push(text.AddsMinutes.interpolate({minutes: data.minutes}));
							}
							if (data.status === 'requested') {
								note.push(text.Requested);
							} else {
								note.push(data.autoAccept ? text.AutoAccepts : text.NeedsApproval);
							}
							if (data.fits === false) {
								note.push(text.ProbablyTooFar);
							}
						}
						$("<div>").appendTo($row).tool("Travel/trip/preview", {
								publisherId: data.publisherId,
								streamName: data.streamName,
								note: note.join('. ') + '.',
								showPlate: mine,
								asking: data.asking
						}).activate();
						if (data.notAttending) {
							$("<div class='Travel_trip_notAttending'>")
								.text(Q.getObject("text.trips.NotAttending", state))
								.appendTo($row);
						}
					});
				}, {
					method: 'GET',
					fields: {
						publisherId: state.publisherId,
						streamName: state.streamName,
						tripType: state.tripType,
						location: state.location
					}
				});
			},
			setLocation: function(){
				var tool = this;
				var state = this.state;

				// the picker also reports "nothing chosen" while it's loading,
				// which mustn't be taken for someone tapping their address again
				var touched = 0;
				Q.each(['touchend', 'mouseup', 'keyup'], function (i, type) {
					state.$placesLocationElement[0].addEventListener(type, function () {
						touched = Date.now();
					}, true);
				});

				Q.activate(Q.Tool.setUpElement(state.$placesLocationElement[0], 'Places/location', {
					onChoose: function (geocode, context) {
						if (!state.text) return;
						// The card above the picker is what shows the choice,
						// so the picker itself doesn't stay highlighted.
						$(this.element).find(".Q_selected").removeClass("Q_selected");
						// Choosing the current location also reaches the picker
						// on the hidden tab, which the user didn't choose from.
						if (!this.element.getClientRects().length) return;
						if (!geocode && !context) {
							// tapped the selected address again in the picker
							if (state.chosen && Date.now() - touched < 2000) {
								tool.askToRemove();
							}
							return;
						}

						var latlng = (context && context.lat) ? context : null;
						var latitude = latlng ? latlng.lat() : geocode.latitude;
						var longitude = latlng ? latlng.lng() : geocode.longitude;
						if (latitude == null || longitude == null) return;

						function _ask (venue) {
							tool.askToUse({
								latitude: latitude,
								longitude: longitude,
								venue: venue
							});
						}
						var venue = geocode && (geocode.venue
							|| Q.getObject("stream.fields.title", geocode));
						if (venue) {
							return _ask(venue);
						}
						Places.Coordinates.from({
							latitude: latitude,
							longitude: longitude
						}).geocode(function (err, results) {
							_ask(Q.getObject([0, "formatted_address"], results)
								|| latitude.toFixed(5) + ", " + longitude.toFixed(5));
						});
					}
				}), function(){
					Q.handle(state.onLocationActivated, Q.Tool.from(state.$placesLocationElement[0], 'Places/location'));
				});
			}
		}
	);
})(Q, Q.jQuery, window);