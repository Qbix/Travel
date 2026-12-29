<?php

function Travel_after_Streams_Stream_exportArray($params, &$result)
{
	$trip = $params['stream'];
	if ($trip->type !== 'Travel/trip' or empty($result)) {
		return;
	}
	$userId = $trip->get('asUserId', null);
	if (!isset($userId)) {
		$userId = Users::loggedInUser(false, false);
		$userId = $userId ? $userId->id : '';
	}
	if (!Travel_Privacy::knowsAll($trip, $userId)) {
		$result = Travel_Privacy::redact($result, $trip->getAttribute('type'));
	}
}
