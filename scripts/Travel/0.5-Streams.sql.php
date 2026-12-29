<?php

/**
 * Travel 0.5: rides to events stop being public. They are read through the
 * event, and their riders get access of their own.
 */
function Travel_0_5_Streams()
{
	$rows = Streams_RelatedTo::select()->where(array(
		'type' => array('Travel/to', 'Travel/from'),
		'toStreamName LIKE ' => 'Calendars/event/%'
	))->fetchDbRows();
	foreach ($rows as $row) {
		$trip = Streams_Stream::fetch($row->fromPublisherId, $row->fromPublisherId, $row->fromStreamName);
		$event = Streams_Stream::fetch($row->toPublisherId, $row->toPublisherId, $row->toStreamName);
		if (!$trip or !$event or $trip->getAttribute('labels')
		or $trip->inheritAccess) {
			continue; // shown to chosen people only, or already done
		}
		Travel_Privacy::inheritFromEvent($trip, $event);
		$trip->save();
		foreach (Travel_Request::riders($trip) as $userId) {
			Travel_Privacy::setRider($trip, $userId, true);
		}
		// pickup points were also copied to participant records, which others can see
		$participants = Streams_Participant::select()->where(array(
			'publisherId' => $trip->publisherId,
			'streamName' => $trip->name
		))->fetchDbRows();
		foreach ($participants as $p) {
			if ($p->getExtra('coordinates', null) !== null) {
				$extra = json_decode($p->extra, true);
				unset($extra['coordinates']);
				$p->extra = Q::json_encode($extra);
				$p->save();
			}
		}
		echo '.';
	}
	echo PHP_EOL;
}

Travel_0_5_Streams();
