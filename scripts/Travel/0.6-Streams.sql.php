<?php

/**
 * Travel 0.6: requests for seats move from the attributes of the "Travel/requests/*"
 * streams into Streams_Request rows. The old streams are left as they were.
 */
function Travel_0_6_Streams()
{
	$rows = Streams_Stream::select()->where(array(
		'type' => 'Travel/requests'
	))->fetchDbRows();
	$db = Streams_Request::db();
	foreach ($rows as $stream) {
		$parts = explode('/', $stream->name);
		$streamName = 'Travel/trip/' . end($parts);
		$data = $stream->attributes ? json_decode($stream->attributes, true) : array();
		$requests = Q::ifset($data, 'requests', array());
		$removed = Q::ifset($data, 'removed', array());
		foreach (array_unique(array_merge(array_keys($requests), array_keys($removed))) as $userId) {
			if (Streams::fetchRequest($stream->publisherId, $streamName, $userId)) {
				continue; // already copied
			}
			$old = Q::ifset($requests, $userId, array());
			$request = new Streams_Request();
			$request->publisherId = $stream->publisherId;
			$request->streamName = $streamName;
			$request->userId = $userId;
			$request->writeLevel = Streams_Stream::numericWriteLevel('join');
			$request->state = 'rejected';
			if (isset($removed[$userId])) {
				$request->extra = Q::json_encode(array('removed' => $removed[$userId]));
			} else if (Q::ifset($old, 'state', null) === 'requested') {
				$request->state = 'pending';
				$request->setExtra(Q::take($old, array('latitude', 'longitude', 'venue')));
			}
			if (isset($old['time'])) {
				$request->insertedTime = $db->toDateTime($old['time']);
			}
			$request->save();
			echo '.';
		}
	}
	echo PHP_EOL;
}

Travel_0_6_Streams();
