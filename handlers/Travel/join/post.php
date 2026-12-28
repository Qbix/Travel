<?php
/**
 * @module Travel
 */

/**
 * Used to ask for a seat on a trip. Sets a "status" slot, which is "waiting" if the
 * user has a seat, or "requested" if the driver has to approve it first.
 * The driver can post the userId of someone who asked, to accept them.
 * @class HTTP Travel join
 * @method post
 * @param $_REQUEST
 * @param {string} $_REQUEST.publisherId Required. The id of the trip's publisher (driver)
 * @param {string} $_REQUEST.streamName Required. The name of the trip's stream
 * @param {array} $coordinates The coordinates of the pickup point
 * @param {double} $coordinates.latitude
 * @param {double} $coordinates.longitude
 * @param {string} [$coordinates.address] Additional address information may be useful
 * @param [$_REQUEST.userId=Users::loggedInUser(true)->id] The id of the passenger.
 * @return void
 */
function Travel_join_post($params)
{
	$r = array_merge($_REQUEST, $params);
	$required = array('coordinates', 'streamName', 'publisherId');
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
	$userId = Q::ifset($r, 'userId', false) ? $r['userId'] : $loggedUserId;
	// you can only join as yourself, unless you are the driver
	if ($userId !== $loggedUserId && $loggedUserId !== $publisherId) {
		throw new Users_Exception_NotAuthorized();
	}
	$stream = Streams_Stream::fetch($loggedUserId, $publisherId, $streamName, true);
	if (!$stream->testReadLevel('content')) {
		throw new Users_Exception_NotAuthorized();
	}
	$status = ($userId === $loggedUserId)
		? Travel_Request::ask($stream, $userId, $r['coordinates'])
		: Travel_Request::accept($stream, $userId);
	Q_Response::setSlot('stream', Streams_Stream::fetch(
		$loggedUserId, $publisherId, $streamName, true, array('refetch' => true)
	));
	Q_Response::setSlot('status', $status);
}
