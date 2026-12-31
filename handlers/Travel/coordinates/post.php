<?php
/**
 * @module Travel
 */

/**
 * Update the coordinates, heading, speed etc. of a driver or passenger in a trip
 * @class HTTP Travel coordinates
 * @method post
 * @param $_REQUEST
 * @param {string} $_REQUEST.publisherId Required. The id of the trip's publisher (driver)
 * @param {string} $_REQUEST.streamName Required. The streamName of the trip
 * @param {array} $_REQUEST.coordinates The coordinates of the pickup point
 * @param {double} $coordinates.latitude
 * @param {double} $coordinates.longitude
 * @param {double} [$coordinates.heading] useful for a driver, degrees clockwise from true north
 * @param {double} [$coordinates.speed] useful for a driver, meters per second in direction of heading
 * @param {string} [$coordinates.address] additional address information may be useful
 * @param {boolean} [$_REQUEST.live=false] A waiting passenger's current position,
 *  only used to notice that they are in the car. It doesn't move their pickup point.
 * @param [$_REQUEST.userId=Users::loggedInUser(true)->id] The id of the user whose coordinates are being updated.
 * @return void
 */
function Travel_coordinates_post($params)
{
	$r = array_merge($_REQUEST, $params);
	$required = array('publisherId', 'streamName', 'coordinates');
	Q_Valid::requireFields($required, $r, true);
	$publisherId = $r['publisherId'];
	$streamName = $r['streamName'];
	if (!Q::startsWith($streamName, 'Travel/trip/')) {
		throw new Q_Exception_WrongValue(array(
			'field' => 'streamName',
			'range' => 'something starting with Travel/trip/'
		));
	}
	$loggedUserId = Users::loggedInUser(true)->id;
	$userId = !empty($r['userId']) ? $r['userId'] : $loggedUserId;

	// users can change their own coordinates, the driver can change anyone's
	if($userId !== $loggedUserId && $loggedUserId !== $publisherId){
		throw new Users_Exception_NotAuthorized();
	}

	$stream = Streams_Stream::fetch($userId, $publisherId, $streamName, true);

	// only the driver and people currently on the trip have coordinates in it
	if ($userId !== $publisherId) {
		$participant = new Streams_Participant();
		$participant->publisherId = $publisherId;
		$participant->streamName = $streamName;
		$participant->userId = $userId;
		if (!$participant->retrieve()
		or !in_array($participant->getExtra('state'), array('waiting', 'riding'))) {
			throw new Users_Exception_NotAuthorized();
		}
	}
	$coordinates = $r['coordinates'];
	if (!empty($r['live'])) {
		if ($userId !== $loggedUserId or $userId === $publisherId) {
			throw new Users_Exception_NotAuthorized();
		}
		Travel_Request::locked($stream, function ($locked) use (&$stream, $userId, $coordinates) {
			$stream = $locked;
			Travel_Trip::rideAlong($stream, $userId, $coordinates);
		});
		Q_Response::setSlot('stream', $stream);
		return;
	}
	Travel_Request::locked($stream, function ($locked) use (&$stream, $userId, $coordinates) {
		$stream = $locked;
		if ($userId !== $stream->publisherId) {
			Travel_Request::checkMove($stream, $userId, $coordinates);
		}
		Travel_Trip::setCoordinates($stream, $userId, $coordinates);
		$stream->changed();
	});
	Q_Response::setSlot('stream', $stream);
}