<?php
/**
 * @module Travel
 */

/**
 * Used to create Travel/trip stream.
 * @class HTTP Travel trip
 * @method post
 * @param $_REQUEST
 * @param {string} $_REQUEST.type the type of the trip, should be be "Travel/from" or "Travel/to"
 * @param {array} $_REQUEST.from Required. Must contain "userId", "placeId", or "latitude" and "longitude"
 * @param {array} $_REQUEST.to Required. Must contain "userId", "placeId", or "latitude" and "longitude"
 * @param {string} $_REQUEST.venue Required. The name of the destination venue.
 * @param {integer} $_REQUEST.peopleMax Required. Max amount of people the car can fit, including driver
 * @param {boolean} [$_REQUEST.offerFromToo] Boolean flag indicate if driver offers "from" trip also. Please set "departTime" option in this case.
 * @param {array} $_REQUEST.relateTo
 * @param {string} $_REQUEST.relateTo.publisherId
 * @param {string} $_REQUEST.relateTo.streamName
 * @param {integer} $_REQUEST.arriveTime Unix timestamp. Time when "to" trip should arrive.
 * @param {integer} [$_REQUEST.departTime] Unix timestamp. Time when "from" trip should start.
 * @param {integer} [$_REQUEST.detourMax] Maximum minutes driver can spend driving to pick up passengers.
 * @param {string|array} [$_REQUEST.labels] Labels of the users who can see the trip. If specified, the trip is not accessible to the public.
 */
function Travel_trip_post($params)
{
	$user = Users::loggedInUser(true);
	$r = array_merge($_REQUEST, $params);
	$required = array('from', 'to', 'peopleMax', 'type');
	Q_Valid::requireFields($required, $r, true);

	if(!Q::ifset($r, "to", "venue")){
		throw new Q_Exception_RequiredField(array('field' => 'venue'));
	}

	if (!in_array($r['type'], array('Travel/to', 'Travel/from'))) {
		throw new Q_Exception_WrongValue(array(
			'field' => 'type',
			'range' => '"Travel/to" or "Travel/from"'
		));
	}
	$recurringInfo = Q::ifset($r, 'recurring', null);
	if (is_string($recurringInfo)) {
		$recurringInfo = json_decode($recurringInfo, true);
	}
	// a ride repeats only on the days its driver picked
	$days = array();
	foreach ((array)Q::ifset($recurringInfo, 'days', array()) as $k => $v) {
		$days[] = is_string($v) ? $v : $k;
	}
	if ($days) {
		$recurringInfo['days'] = array_values(array_unique($days));
		$recurringInfo['period'] = Q::ifset($recurringInfo, 'period', 'weekly') ?: 'weekly';
	} else {
		$recurringInfo = null;
	}
	$autoAccept = filter_var(Q::ifset($r, 'autoAccept', false), FILTER_VALIDATE_BOOLEAN);
	$attributes = Q::take($r, array('from', 'to', 'type', 'labels'));
	$attributes["venue"] = $r["to"]["venue"];
	if (isset($r['peopleMax'])) {
		$attributes['peopleMax'] = (int)$r['peopleMax'];
	}
	if (isset($r['detourMax'])) {
		$attributes['detourMax'] = (float)$r['detourMax'];
	}
	if (isset($r['detourType'])) {
		$attributes['detourType'] = $r['detourType'];
	}
	$attributes['autoAccept'] = $autoAccept;
	// whether attendees may see the way the driver goes, only if they say so
	if (filter_var(Q::ifset($r, 'showRoute', false), FILTER_VALIDATE_BOOLEAN)) {
		$attributes['showRoute'] = true;
	}
	// the driver parks at a lot near the event, so the ride ends (or starts) there
	if (!empty($r['parking']['name'])) {
		$attributes['parking'] = mb_substr($r['parking']['name'], 0, 80, 'UTF-8');
		$end = ($r['type'] == "Travel/to") ? 'to' : 'from';
		foreach (array('latitude', 'longitude') as $k) {
			if (isset($r['parking'][$k]) and is_numeric($r['parking'][$k])) {
				$attributes[$end][$k] = (float)$r['parking'][$k];
			}
		}
		// without this, it would be looked up by the event's own address
		unset($attributes[$end]['placeId'], $attributes[$end]['userId']);
	}
	$vehicle = empty($r['vehicle']) ? null : Travel_Trip::vehicle($r['vehicle']);
	if ($vehicle) {
		$attributes['vehicle'] = $vehicle;
	}

	// arriveTime define only for Travel/to, because departTime will calculate after route
	if ($r['type'] == "Travel/to") {
		if (isset($r['arriveTime'])) {
			$attributes['endTime'] = Q_Utils::timestamp($r['arriveTime']);
		}

		$title = "Ride to: ".$r["to"]["venue"];
	}

	// departTime define only for Travel/from, because arriveTime will calculate after route
	if ($r['type'] == "Travel/from") {
		if (isset($r['departTime'])) {
			$attributes["startTime"] = Q_Utils::timestamp($r["departTime"]);
		}

		$title = "Ride from: ".$r["from"]["venue"];
	}

	// People who are going may offer rides to the event, and so may anyone who can
	// see it, if the host allows that. Attending normally also grants permission to
	// relate to the event, but an RSVP can be left without the role which carries it.
	// Check before creating anything, so no orphan trip is left behind.
	$options = array();
	$notAttending = false;
	if (!empty($r['relateTo']['publisherId']) and !empty($r['relateTo']['streamName'])) {
		$category = Streams_Stream::fetch(
			$user->id, $r['relateTo']['publisherId'], $r['relateTo']['streamName'], true
		);
		if (!$category->testWriteLevel('relate')) {
			if (!Travel_Trip::isAttending($category, $user->id)) {
				if (!$category->getAttribute('Travel/anyoneCanOffer')
				or !$category->testReadLevel('content')) {
					throw new Travel_Exception_NotAttending();
				}
				$notAttending = true;
			}
			$options['skipAccess'] = true;
		}
	}

	// someone who has a seat to or from the event has to give it up before driving there
	if (!empty($r['relateTo']['publisherId']) and !empty($r['relateTo']['streamName'])) {
		$types = array($r['type']);
		if (filter_var(Q::ifset($r, 'offerFromToo', false), FILTER_VALIDATE_BOOLEAN)) {
			$types[] = 'Travel/from';
		}
		Travel_Request::checkNotRiding(
			$r['relateTo']['publisherId'], $r['relateTo']['streamName'], $types, $user->id
		);
	}

	$fields = @compact('title', 'attributes', 'recurringInfo');
	$fields['publisherId'] = $user->id;

	if (empty($r['labels'])) { // if labels didn't defined - allow public access
		$fields['readLevel'] = Streams::$READ_LEVEL['max'];
		$fields['writeLevel'] = Streams::$WRITE_LEVEL['relate'];
		$fields['adminLevel'] = Streams::$ADMIN_LEVEL['invite'];
	} else { // if labels defined - refuse public access (granular access for labels selected will be applied later)
		$fields['readLevel'] = Streams::$READ_LEVEL['none'];
		$fields['writeLevel'] = Streams::$WRITE_LEVEL['none'];
		$fields['adminLevel'] = Streams::$ADMIN_LEVEL['none'];
	}

	// a ride from someone who isn't attending doesn't repeat with the event
	if ($notAttending) {
		$fields['recurringInfo'] = null;
	}

	// create trip stream
	$tripTo = Travel_Trip::create($user->id, $fields, Q::ifset($r, 'relateTo', array()), $options);

	if (filter_var(Q::ifset($r, 'offerFromToo', false), FILTER_VALIDATE_BOOLEAN)){
		// driver wants to offer "from" trip too
		$fields["title"] = "Ride from: ".$r["to"]["venue"];
		$attributes = &$fields["attributes"];
		$attributes["type"] = "Travel/from";

		// for Travel/from endTime will calculate route
		unset($attributes['endTime']);
		$attributes["startTime"] = Q_Utils::timestamp($r["departTime"]);
		list($attributes["from"], $attributes["to"])
			= array($attributes["to"], $attributes["from"]);

		// create trip stream
		$tripFrom = Travel_Trip::create(
			$user->id, $fields, Q::ifset($r, 'relateTo', array()), $options
		);
		Travel_Trip::savePlate($tripFrom['stream'], Q::ifset($r, 'plate', null));
		Travel_Request::withdraw($tripFrom['stream'], $user->id);
	}

	Travel_Trip::savePlate($tripTo['stream'], Q::ifset($r, 'plate', null));
	// whoever is driving no longer needs a ride
	Travel_Request::withdraw($tripTo['stream'], $user->id);

	// remember the car for next time
	if ($vehicle) {
		Travel_Trip::saveVehicle(
			$user->id, $vehicle, Q::ifset($r, 'plate', ''), Q::ifset($r, 'vehicle', 'id', null)
		);
	}

	// set just one of the trips in the response
	Q_Response::setSlot('stream', $tripTo["stream"]->exportArray());
	Q_Response::setSlot('participant', $tripTo["participant"]->exportArray());
}
