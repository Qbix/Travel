<?php

/**
 * The license plate of a trip's car, for its driver and riders
 * @class HTTP Travel plate
 * @method get
 * @param {array} $_REQUEST
 * @param {string} $_REQUEST.publisherId The publisher of the trip
 * @param {string} $_REQUEST.streamName The name of the trip
 */
function Travel_plate_response_data($params)
{
	$r = array_merge($_REQUEST, $params);
	Q_Valid::requireFields(array('publisherId', 'streamName'), $r, true);
	$user = Users::loggedInUser(true);
	$trip = Streams_Stream::fetch($user->id, $r['publisherId'], $r['streamName'], true);
	if (!in_array($trip->type, array('Travel/trip')) or !$trip->testReadLevel('content')) {
		throw new Users_Exception_NotAuthorized();
	}
	return array('plate' => Travel_Trip::plate($trip, $user->id));
}
