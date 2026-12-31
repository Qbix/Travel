<?php
/**
 * @module Travel
 */

/**
 * The rides being offered to and from an event. The host, and those who said
 * they are going or might, get details and, where the driver agreed, the route
 * with the home end moved a little. Everyone else gets how many there are.
 * @class HTTP Travel offers
 * @method get
 * @param {array} [$_REQUEST]
 * @param {string} $_REQUEST.publisherId Required. The publisher of the event
 * @param {string} $_REQUEST.streamName Required. The name of the event
 * @param {array} [$_REQUEST.to] Where the viewer would be picked up on the way there,
 *  with latitude and longitude, to sort rides by how little it takes the driver out of the way
 * @param {array} [$_REQUEST.from] Where the viewer would be dropped off on the way back
 * A trip may be given in place of the event, to get the rides of its event.
 */
function Travel_offers_response_data($params)
{
	$r = array_merge($_REQUEST, $params);
	Q_Valid::requireFields(array('publisherId', 'streamName'), $r, true);
	$user = Users::loggedInUser(false, false);
	$userId = $user ? $user->id : '';
	if (Q::startsWith($r['streamName'], 'Travel/trip/')) {
		$trip = Streams_Stream::fetch($userId, $r['publisherId'], $r['streamName'], true);
		$of = $trip->testReadLevel('content') ? Travel_Request::event($trip) : null;
		if (!$of) {
			return array('count' => 0, 'counts' => array(), 'details' => false, 'rides' => array());
		}
		$r['publisherId'] = $of->publisherId;
		$r['streamName'] = $of->name;
	}
	$event = Streams_Stream::fetch($userId, $r['publisherId'], $r['streamName'], true);
	if (!$event->testReadLevel('content')) {
		throw new Users_Exception_NotAuthorized();
	}

	$details = false;
	if ($userId) {
		$details = $event->testWriteLevel('edit') || $userId === $event->publisherId;
		if (!$details) {
			$participant = new Streams_Participant();
			$participant->publisherId = $event->publisherId;
			$participant->streamName = $event->name;
			$participant->userId = $userId;
			$details = $participant->retrieve()
				and in_array($participant->getExtra('going'), array('yes', 'maybe'))
				and !$participant->testRoles('rejected');
		}
	}

	$rows = Streams_RelatedTo::select()->where(array(
		'toPublisherId' => $event->publisherId,
		'toStreamName' => $event->name,
		'type' => array('Travel/to', 'Travel/from')
	))->orderBy('weight', true)->fetchDbRows();

	$location = Places_Location::fromStream($event);
	$venue = array(
		'latitude' => Q::ifset($location, 'latitude', null),
		'longitude' => Q::ifset($location, 'longitude', null)
	);
	$rides = array();
	$count = 0;
	$counts = array('Travel/to' => 0, 'Travel/from' => 0);
	foreach ($rows as $row) {
		$trip = Streams_Stream::fetch($userId, $row->fromPublisherId, $row->fromStreamName);
		if (!$trip or $trip->closedTime or !$trip->testReadLevel('content')
		or in_array($trip->getAttribute('state'), array('started', 'ended', 'discontinued', 'completed'))) {
			continue;
		}
		++$count;
		++$counts[$row->type];
		if (!$details) {
			continue;
		}
		$peopleMax = (int)$trip->getAttribute('peopleMax', 0);
		$riders = count(Travel_Request::riders($trip));
		$status = $userId ? Travel_Request::status($trip, $userId) : null;
		$mine = in_array($status, array('driver', 'waiting', 'riding', 'requested'));
		// a driver sees their own way even if they don't show it to others
		if ($trip->publisherId === $userId and !$route and $directions) {
			$route = Q::ifset(json_decode($directions, true), 'preview', array());
		}
		$driving = ($userId and $trip->publisherId === $userId);
		$shares = (bool)$trip->getAttribute('showRoute');
		// drivers see their own line, whether or not they show it to others
		$route = ($shares or $driving)
			? Travel_Privacy::sharedRoute($trip, $row->type, $venue)
			: array();
		$place = Q::ifset($r, $row->type === 'Travel/to' ? 'to' : 'from', null);
		$estimate = (!$mine and !empty($place['latitude']) and !empty($place['longitude']))
			? Travel_Request::estimate($trip, array(
				'latitude' => (float)$place['latitude'],
				'longitude' => (float)$place['longitude']
			))
			: null;
		$rides[] = array(
			'mine' => $mine,
			'status' => $status,
			// who is waiting for approval, for those who share the ride
			'asking' => in_array($status, array('driver', 'waiting', 'riding'))
				? array_keys(Travel_Request::pending($trip))
				: ($status === 'requested' ? array($userId) : array()),
			'notAttending' => !Travel_Trip::isAttending($event, $trip->publisherId),
			'driving' => $driving,
			'shares' => $shares,
			'minutes' => $estimate ? $estimate['minutes'] : null,
			'fits' => $estimate ? $estimate['fits'] : null,
			'publisherId' => $trip->publisherId,
			'streamName' => $trip->name,
			'type' => $row->type,
			'driverName' => Travel_Request::name($trip->publisherId),
			'icon' => Q::ifset(Users_User::fetch($trip->publisherId), 'icon', null),
			'time' => (int)$trip->getAttribute($row->type === 'Travel/to' ? 'endTime' : 'startTime'),
			'seats' => max(0, $peopleMax - 1 - $riders),
			'seatsTotal' => max(0, $peopleMax - 1),
			'detourMax' => (float)$trip->getAttribute('detourMax', 0),
			'detourType' => $trip->getAttribute('detourType'),
			'autoAccept' => (bool)$trip->getAttribute('autoAccept'),
			'vehicle' => $trip->getAttribute('vehicle'),
			'parking' => $trip->getAttribute('parking'),
			'route' => $route
		);
	}
	// their own rides first, then those likely to work, easiest for the driver
	// first, then those too far, then the full ones
	$groups = $minutes = $order = array();
	foreach ($rides as $i => $ride) {
		$groups[] = $ride['mine'] ? 0 : (!$ride['seats'] ? 3 : ($ride['fits'] === false ? 2 : 1));
		$minutes[] = isset($ride['minutes']) ? $ride['minutes'] : PHP_INT_MAX;
		$order[] = $i;
	}
	array_multisort($groups, $minutes, $order, $rides);
	return array(
		'count' => $count,
		'counts' => $counts,
		'event' => array('publisherId' => $event->publisherId, 'streamName' => $event->name),
		'details' => (bool)$details,
		'started' => time() >= (int)$event->getAttribute('startTime', PHP_INT_MAX),
		// only those attending can ask for a seat
		'attending' => $userId ? (bool)Travel_Trip::isAttending($event, $userId) : false,
		'rides' => $rides,
		'venue' => $details ? $venue : null
	);
}
