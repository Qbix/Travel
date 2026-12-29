<?php
/**
 * handler for event Calendars/recurring/Travel/trip
 * Check whether new trip need to create and create if yes.
 * Also participate users to new trip.
 * @method Calendars_recurring_Travel_trip
 * @param {array} $params
 * @param {Streams_Stream} $params.relatedStream Recurring Trip stream
 * @param {Streams_Stream} $params.recurringStream Recurring category stream
 * @param {array} $params.relateTo Info about category stream for new trip created array(publisherId => ..., streamName => ...)
 * @return Streams_Stream|null New trip stream or null if error
 */
function Calendars_recurring_Travel_trip($params) {
	$tripStream = $params["relatedStream"];
	$recurringStream = $params["recurringStream"];
	$relateToEvent = Q::ifset($params, "relateToEvent", null);

	if (!$tripStream instanceof Streams_Stream) {
		throw new Exception("Calendars_recurring_Travel_trip: relatedStream not a stream");
	}

	if (!$recurringStream instanceof Streams_Stream) {
		throw new Exception("Calendars_recurring_Travel_trip: recurringStream not a stream");
	}

	if (!$relateToEvent and Travel_Trip::getEventByTrip($tripStream)) {
		// a ride to an event is made only along with the event's next occurrence
		return $tripStream;
	}

	$tripType = $tripStream->getAttribute("type");
	// get start time for UTC timezone
	$startTime = (int)$tripStream->getAttribute("startTime");
	$endTime = (int)$tripStream->getAttribute("endTime");

	// get current timestamp for UTC timezone
	$date_utc = (new DateTime(null, new DateTimeZone("UTC")))->getTimestamp();

	// if relateTo event defined, check whether last trip related to some event
	// and if not (for example because trip created first) - relate this trip to this event
	// else create new trip and relate to this event
	if (!$relateToEvent and $recurringStream->getAttribute('parentRecurring')) {
		// rides of a recurring event are made along with its next occurrence
		return $tripStream;
	}

	if ($relateToEvent instanceof Streams_Stream) {
		// if last trip doesn't related to some event - this is trip we looking for
		// else create new trip and return one
		if (!Travel_Trip::getEventByTrip($tripStream) instanceof Streams_Stream) {
			return $tripStream;
		}
	} elseif ($date_utc < $startTime) {
		// check if time to create new trip
		// if not - this trip is next recurring trip
		return $tripStream;
	}

	/************ CREATE NEW TRIP **********/

	// recurring info
	// IMPORTANT: recurringCategory should be inside this attribute
	// otherwise new recurring category will be created
	$recurringInfo = $recurringStream->getAllAttributes();
	// IMPORTANT: set current recurring category info. Otherwise new recurring category will created.
	$recurringInfo['recurringCategory']['publisherId'] = $recurringStream->publisherId;
	$recurringInfo['recurringCategory']['streamName'] = $recurringStream->name;

	$oldEvent = Travel_Trip::getEventByTrip($tripStream);
	$timezoneName = $oldEvent ? $oldEvent->getAttribute('timezoneName') : null;

	if ($relateToEvent instanceof Streams_Stream) {
		// as long before or after the new event as it was for the last one
		$newStartTime = (int)$relateToEvent->getAttribute('startTime')
			+ $startTime - (int)$oldEvent->getAttribute('startTime');
	} else {
		$newStartTime = Calendars_Recurring::calculateTime($startTime, $recurringInfo, $timezoneName);
	}

	// if for some reason new start date didn't calculated - need to log this
	// return this method (not throw Exception) to allow further trips processing
	if (!$newStartTime) {
		return null;
	}

	// set current logged user to trip publisher
	Users::setLoggedInUser($tripStream->publisherId);

	$newEndTime = $newStartTime + ($endTime - $startTime);

	// collect fields for trip
	$fields = array(
		"title" => $tripStream->title,
		"attributes" => array(
			"labels" => $tripStream->getAttribute("labels"),
			"startTime" => $newStartTime,
			"endTime" => $newEndTime,
			"from" => $tripStream->getAttribute("from"),
			"to" => $tripStream->getAttribute("to"),
			"type" => $tripType
		) + Q::take($tripStream->getAllAttributes(), array(
			"showRoute", "parking", "peopleMax", "detourMax", "detourType", "autoAccept", "vehicle"
		)),
		"readLevel" => $tripStream->readLevel,
		"writeLevel" => $tripStream->writeLevel,
		"adminLevel" => $tripStream->adminLevel,
		"recurringInfo" => $recurringInfo
	);

	$options = array();
	if ($relateToEvent) {
		// the driver chose to drive on these days, so they are going. Nothing is
		// charged: if they can't be signed up without that, there is no ride.
		$driverId = $tripStream->publisherId;
		if ($driverId !== $relateToEvent->publisherId
		and Calendars_Event::getGoing($relateToEvent, $driverId) !== 'yes') {
			Calendars_Event::going($relateToEvent, $driverId, 'yes');
			if (Calendars_Event::getGoing($relateToEvent, $driverId) !== 'yes') {
				throw new Travel_Exception_NotAttending();
			}
		}
		$options['skipAccess'] = true;
	}

	// create trip
	$newTrip = Travel_Trip::create($tripStream->publisherId, $fields, $relateToEvent, $options);
	$newTrip = Q::ifset($newTrip, 'stream', null);

	// if no new trip created - exit
	if (!$newTrip instanceof Streams_Stream) {
		return null;
	}

	/************ JOIN USERS TO NEW TRIP **********/

	// week day when trip will start, where the event is
	$start = new DateTime('@' . (int)$newTrip->getAttribute("startTime"));
	$start->setTimezone(new DateTimeZone(
		($relateToEvent ? $relateToEvent->getAttribute('timezoneName') : $timezoneName) ?: 'UTC'
	));
	$weekDay = $start->format('D');

	// get all recurring participants
	$participants = Streams_Participant::select()->where(array(
		'state' => "participating",
		"publisherId" => $recurringStream->publisherId,
		"streamName" => $recurringStream->name
	))->ignoreCache()->fetchDbRows();

	// their pickup points are kept with the ride, which only those on it can read
	$pickups = Travel_Trip::getAllCoordinates($tripStream);

	foreach ($participants as $participant) {
		$userId = $participant->userId;
		if ($userId === $newTrip->publisherId
		or !Calendars_Recurring::hasDay($participant->getExtra('days', array()), $weekDay)) {
			continue;
		}
		$coordinates = Q::ifset($pickups, $userId, $participant->getExtra('coordinates', null));
		if (!$coordinates) {
			continue;
		}
		try {
			Users::setLoggedInUser($userId);
			Travel_Trip::join($newTrip, $userId, (array)$coordinates);
		} catch (Exception $e) {
			// e.g. no seat left, or too far out of the way now
			Q::log("$userId: " . $e->getMessage(), 'travel');
		}
	}

	return $newTrip;
}