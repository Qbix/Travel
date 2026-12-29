<?php
	
function Travel_trips_response_list($params)
{
	$r = array_merge($_REQUEST, $params);
	$required = array('publisherId', 'streamName', 'tripType', 'location');
	Q_Valid::requireFields($required, $r, true);

	// user id from server-side params or logged in user, never from the client
	$user = Users::loggedInUser();
	$userId = Q::ifset($params, 'userId', $user ? $user->id : '');
	list($publisherId, $streamName, $tripType, $location) = array_values(Q::take($r, array('publisherId', 'streamName', 'tripType', 'location')));
	$point = array(
		'x' => $location["latitude"],
		'y' => $location["longitude"]
	);

	// resulting array
	$res = array();

	// subsidiary arrays to sort $res by
	$groups = $minutes = $distances = array();

	$category = Streams_Stream::fetch($userId, $publisherId, $streamName, true);
	$isEvent = ($category->type === 'Calendars/event');

	// get all trips related to category stream
	$tripsRelated = Streams::related($userId, $publisherId, $streamName, true, array('type' => $tripType));

	foreach($tripsRelated[0] as $tripRelation){
		$fromPublisherId = $tripRelation->fromPublisherId;
		$fromStreamName = $tripRelation->fromStreamName;

		$stream = Streams_Stream::fetch($userId, $fromPublisherId, $fromStreamName);

		if (!$stream or $stream->closedTime or $stream->getAttribute('state') === 'ended') {
			continue;
		}

		// preload this stream to client
		$stream->addPreloaded();

		// calculate closest distance
		$directions = $stream->directions;
		$directions = $directions ? Q::json_decode($directions, true) : null;
		$distance = INF;
		if (!empty($directions['routes'])) {
			$route = reset($directions['routes']);
			$closest = Places::closest($point, Places::polyline($route));
			$distance = $closest["distance"];
		}

		$status = Travel_Request::status($stream, $userId);
		$riders = count(Travel_Request::riders($stream));
		$peopleMax = (int)$stream->getAttribute('peopleMax', 0);
		$full = ($peopleMax and $riders >= $peopleMax - 1);
		$estimate = Travel_Request::estimate($stream, $location);

		// their own ride first, then those likely to work, easiest for the driver
		// first, then those too far, then the full ones
		$mine = in_array($status, array('driver', 'waiting', 'riding', 'requested'));
		$group = $mine ? 0 : ($status === 'removed' ? 4 : ($full ? 3 : (
			($estimate and !$estimate['fits']) ? 2 : 1
		)));
		$groups[] = $group;
		$minutes[] = $estimate ? $estimate['minutes'] : PHP_INT_MAX;
		$distances[] = $distance;

		$asking = array();
		if (in_array($status, array('driver', 'waiting', 'riding'))) {
			$asking = array_keys(Travel_Request::pending($stream));
		} else if ($status === 'requested') {
			$asking = array($userId);
		}

		$res[] = array(
			"asking" => $asking,
			"publisherId" => $fromPublisherId,
			"streamName" => $fromStreamName,
			"distance" => is_finite($distance) ? $distance : null,
			"status" => $status,
			"full" => $full,
			"seats" => $peopleMax ? max(0, $peopleMax - 1 - $riders) : null,
			"autoAccept" => (bool)$stream->getAttribute('autoAccept'),
			"minutes" => $estimate ? $estimate['minutes'] : null,
			"fits" => $estimate ? $estimate['fits'] : null,
			"vehicle" => $stream->getAttribute('vehicle'),
			"notAttending" => $isEvent && !Travel_Trip::isAttending($category, $fromPublisherId)
		);
	}

	array_multisort($groups, $minutes, $distances, $res);

	return $res;
}
