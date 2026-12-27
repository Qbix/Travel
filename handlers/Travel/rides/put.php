<?php

/**
 * Lets the host of an event decide who may offer rides to it, and remove a ride from it.
 * @class HTTP Travel rides
 * @method put
 * @param {array} [$_REQUEST]
 * @param {string} $_REQUEST.publisherId The publisher of the event
 * @param {string} $_REQUEST.streamName The name of the event
 * @param {boolean} [$_REQUEST.anyoneCanOffer] Let people who aren't attending offer rides
 * @param {array} [$_REQUEST.remove] A ride to remove, with "publisherId", "streamName" and "type"
 */
function Travel_rides_put($params)
{
	$r = array_merge($_REQUEST, $params);
	$user = Users::loggedInUser(true);
	$event = Travel_Trip::managedEvent($user, $r);

	if (isset($r['anyoneCanOffer'])) {
		if (filter_var($r['anyoneCanOffer'], FILTER_VALIDATE_BOOLEAN)) {
			$event->setAttribute('Travel/anyoneCanOffer', true);
		} else {
			$event->clearAttribute('Travel/anyoneCanOffer');
		}
		$event->changed($user->id);
	}

	if (!empty($r['remove'])) {
		Q_Valid::requireFields(array('publisherId', 'streamName', 'type'), $r['remove'], true);
		if (!in_array($r['remove']['type'], array('Travel/to', 'Travel/from'))) {
			throw new Q_Exception_WrongValue(array(
				'field' => 'type',
				'range' => '"Travel/to" or "Travel/from"'
			));
		}
		// the permission to edit the event was checked above
		Streams::unrelate(
			$user->id, $event->publisherId, $event->name, $r['remove']['type'],
			$r['remove']['publisherId'], $r['remove']['streamName'],
			array('skipAccess' => true)
		);
	}
}
