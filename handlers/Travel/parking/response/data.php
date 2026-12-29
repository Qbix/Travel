<?php
/**
 * @module Travel
 */

/**
 * Parking near an event, so a driver can end their ride at a lot
 * @class HTTP Travel parking
 * @method get
 * @param {array} [$_REQUEST]
 * @param {string} $_REQUEST.publisherId Required. The publisher of the event
 * @param {string} $_REQUEST.streamName Required. The name of the event
 */
function Travel_parking_response_data($params)
{
	$r = array_merge($_REQUEST, $params);
	Q_Valid::requireFields(array('publisherId', 'streamName'), $r, true);
	$user = Users::loggedInUser(true);
	$event = Streams_Stream::fetch($user->id, $r['publisherId'], $r['streamName'], true);
	if (!$event->testReadLevel('content')) {
		throw new Users_Exception_NotAuthorized();
	}
	$location = Places_Location::fromStream($event);
	if (!isset($location['latitude']) or !isset($location['longitude'])) {
		return array('lots' => array());
	}
	$lots = Travel_Parking::near($location['latitude'], $location['longitude']);
	return array('lots' => $lots ? $lots : array(), 'failed' => ($lots === null));
}
