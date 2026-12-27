<?php

/**
 * Rides attached to an event, for its host. Given tripPublisherId and tripStreamName instead,
 * says whether that trip's driver is attending the event it is attached to.
 * @class HTTP Travel rides
 * @method get
 * @param {array} [$_REQUEST]
 * @param {string} [$_REQUEST.publisherId] The publisher of the event
 * @param {string} [$_REQUEST.streamName] The name of the event
 * @param {string} [$_REQUEST.tripPublisherId]
 * @param {string} [$_REQUEST.tripStreamName]
 */
function Travel_rides_response_data($params)
{
	$r = array_merge($_REQUEST, $params);
	$user = Users::loggedInUser(true);

	if (!empty($r['tripStreamName'])) {
		Q_Valid::requireFields(array('tripPublisherId', 'tripStreamName'), $r, true);
		$trip = Streams_Stream::fetch($user->id, $r['tripPublisherId'], $r['tripStreamName'], true);
		if (!$trip->testReadLevel('content')) {
			throw new Users_Exception_NotAuthorized();
		}
		$rows = Streams_RelatedTo::select()->where(array(
			'fromPublisherId' => $trip->publisherId,
			'fromStreamName' => $trip->name,
			'type' => array('Travel/to', 'Travel/from')
		))->fetchDbRows();
		foreach ($rows as $row) {
			$event = Streams_Stream::fetch($user->id, $row->toPublisherId, $row->toStreamName);
			if ($event and $event->type === 'Calendars/event') {
				return array('notAttending' => !Travel_Trip::isAttending($event, $trip->publisherId));
			}
		}
		return array('notAttending' => false);
	}

	$event = Travel_Trip::managedEvent($user, $r);
	$related = Streams::related($user->id, $event->publisherId, $event->name, true, array(
		'type' => array('Travel/to', 'Travel/from')
	));
	$rides = array();
	foreach ($related[0] as $relation) {
		$trip = Streams_Stream::fetch($user->id, $relation->fromPublisherId, $relation->fromStreamName);
		if (!$trip or in_array($trip->getAttribute('state'), array('ended', 'discontinued'))) {
			continue;
		}
		$avatar = Streams_Avatar::fetch($user->id, $trip->publisherId);
		$rides[] = array(
			'publisherId' => $trip->publisherId,
			'streamName' => $trip->name,
			'type' => $relation->type,
			'driverName' => $avatar ? $avatar->displayName() : '',
			'notAttending' => !Travel_Trip::isAttending($event, $trip->publisherId)
		);
	}
	return array(
		'anyoneCanOffer' => (bool)$event->getAttribute('Travel/anyoneCanOffer'),
		'rides' => $rides
	);
}
