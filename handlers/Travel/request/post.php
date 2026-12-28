<?php
/**
 * @module Travel
 */

/**
 * The driver accepts or declines requests for seats, or changes whether
 * riders are accepted automatically. A rider can cancel their own request.
 * @class HTTP Travel request
 * @method post
 * @param {array} $_REQUEST
 * @param {string} $_REQUEST.publisherId Required. The driver
 * @param {string} $_REQUEST.streamName Required. The trip
 * @param {string} $_REQUEST.action Required. "accept", "decline", "cancel" or "autoAccept"
 * @param {string} [$_REQUEST.userId] The rider, to accept or decline
 * @param {boolean} [$_REQUEST.autoAccept=false]
 */
function Travel_request_post($params)
{
	$r = array_merge($_REQUEST, $params);
	Q_Valid::requireFields(array('publisherId', 'streamName', 'action'), $r, true);
	if (!Q::startsWith($r['streamName'], 'Travel/trip/')) {
		throw new Q_Exception_WrongValue(array(
			'field' => 'streamName',
			'range' => 'something starting with Travel/trip/'
		));
	}
	$userId = Users::loggedInUser(true)->id;
	$trip = Streams_Stream::fetch($userId, $r['publisherId'], $r['streamName'], true);
	$action = $r['action'];
	if ($action === 'cancel') {
		Travel_Request::cancel($trip, $userId);
		return;
	}
	if ($userId !== $trip->publisherId) {
		throw new Users_Exception_NotAuthorized();
	}
	if ($action === 'autoAccept') {
		Travel_Request::setAutoAccept($trip,
			filter_var(Q::ifset($r, 'autoAccept', false), FILTER_VALIDATE_BOOLEAN)
		);
		return;
	}
	Q_Valid::requireFields(array('userId'), $r, true);
	if ($action === 'accept') {
		Travel_Request::accept($trip, $r['userId']);
	} else if ($action === 'decline') {
		Travel_Request::decline($trip, $r['userId']);
	} else {
		throw new Q_Exception_WrongValue(array(
			'field' => 'action',
			'range' => 'accept, decline, cancel or autoAccept'
		));
	}
}
