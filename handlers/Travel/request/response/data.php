<?php
/**
 * @module Travel
 */

/**
 * Where the user stands with a trip. The driver also gets who has a seat,
 * and who is asking for one.
 * @class HTTP Travel request
 * @method get
 * @param {array} $_REQUEST
 * @param {string} $_REQUEST.publisherId Required. The driver
 * @param {string} $_REQUEST.streamName Required. The trip
 */
function Travel_request_response_data($params)
{
	$r = array_merge($_REQUEST, $params);
	Q_Valid::requireFields(array('publisherId', 'streamName'), $r, true);
	$userId = Users::loggedInUser(true)->id;
	$trip = Streams_Stream::fetch($userId, $r['publisherId'], $r['streamName'], true);
	if (!$trip->testReadLevel('content')) {
		throw new Users_Exception_NotAuthorized();
	}
	$over = ($trip->closedTime or in_array($trip->getAttribute('state'), array('ended', 'started')));
	$result = array(
		'status' => Travel_Request::status($trip, $userId),
		'autoAccept' => (bool)$trip->getAttribute('autoAccept'),
		'open' => !$over,
		// whose faces to show faded: only those in the ride see who is asking
		'asking' => array()
	);
	$status = $result['status'];
	if (!$over and in_array($status, array('driver', 'waiting', 'riding'))) {
		$result['asking'] = array_keys(Travel_Request::pending($trip));
	} else if ($status === 'requested') {
		$result['asking'] = array($userId);
	}
	if ($userId !== $trip->publisherId) {
		return $result;
	}
	$result['riders'] = array();
	$coordinates = Travel_Trip::getAllCoordinates($trip);
	foreach (Travel_Request::riders($trip) as $riderId) {
		$result['riders'][] = array(
			'userId' => $riderId,
			'name' => Travel_Request::name($riderId)
		);
	}
	$result['requests'] = array();
	if (!$over) {
		foreach (Travel_Request::pending($trip) as $riderId => $request) {
			$estimate = Travel_Request::estimate($trip, $request);
			$result['requests'][] = array(
				'userId' => $riderId,
				'name' => Travel_Request::name($riderId),
				'venue' => $request['venue'],
				'minutes' => $estimate ? $estimate['minutes'] : null,
				'fits' => $estimate ? $estimate['fits'] : true
			);
		}
	}
	return $result;
}
