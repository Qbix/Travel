<?php
/**
 * @module Travel
 */

/**
 * A ride holds its driver's home address and, once people join, theirs too.
 * Only the driver and those with a seat get that. Everyone else who can see the
 * event sees that the ride exists, with its ends rounded and no route.
 * @class Travel_Privacy
 */
class Travel_Privacy
{
	/**
	 * Make a ride to or from an event readable through that event, up to seeing
	 * who is in it. Messages, which carry live locations, stay with its riders.
	 * Doesn't save the stream.
	 * @method inheritFromEvent
	 * @static
	 * @param {Streams_Stream} $trip
	 * @param {Streams_Stream} $event
	 */
	static function inheritFromEvent($trip, $event)
	{
		$trip->readLevel = 0;
		$trip->writeLevel = 0;
		$trip->adminLevel = 0;
		$trip->inheritAccessSet($event->publisherId, $event->name,
			array(Streams::$READ_LEVEL['participants'], 0, 0), // read, write, admin caps
			array() // no permissions
		);
	}

	/**
	 * Give someone with a seat what they need to follow the ride and chat in it,
	 * or take it away again
	 * @method setRider
	 * @static
	 * @param {Streams_Stream} $trip
	 * @param {string} $userId
	 * @param {boolean} $seated
	 */
	static function setRider($trip, $userId, $seated)
	{
		$access = new Streams_Access();
		$access->publisherId = $trip->publisherId;
		$access->streamName = $trip->name;
		$access->ofUserId = $userId;
		$access->ofContactLabel = '';
		$access->ofParticipantRole = '';
		if (!$seated) {
			$access->remove();
			return;
		}
		$access->retrieve();
		$access->readLevel = Streams::$READ_LEVEL['max'];
		$access->writeLevel = Streams::$WRITE_LEVEL['relate'];
		$access->adminLevel = Streams::$ADMIN_LEVEL['invite'];
		$access->save();
	}

	/**
	 * Whether this user may know exactly where the ride goes
	 * @method knowsAll
	 * @static
	 */
	static function knowsAll($trip, $userId)
	{
		return $userId and in_array(
			Travel_Request::status($trip, $userId),
			array('driver', 'waiting', 'riding')
		);
	}

	/**
	 * Takes out of an exported ride whatever only its driver and riders may know
	 * @method redact
	 * @static
	 * @param {array} $exported
	 * @param {string} $type "Travel/to" or "Travel/from"
	 * @return {array}
	 */
	static function redact($exported, $type)
	{
		if (isset($exported['attributes'])) {
			$attributes = json_decode($exported['attributes'], true);
			if (is_array($attributes)) {
				// the home end: where a ride to the event starts, or a ride from it ends
				$home = ($type === 'Travel/from') ? 'to' : 'from';
				if (isset($attributes[$home])) {
					$attributes[$home] = self::rough($attributes[$home]);
				}
				unset($attributes['pickupTimes']);
				$exported['attributes'] = Q::json_encode($attributes);
			}
		}
		if (array_key_exists('directions', $exported)) {
			$exported['directions'] = null;
		// how far the driver lives
		$s = empty($exported['attributes']) ? null : json_decode($exported['attributes'], true);
		if ($s) {
			unset($s['directMeters'], $s['directSeconds']);
			$exported['attributes'] = Q::json_encode($s);
		}
		}
		if (array_key_exists('coordinates', $exported)) {
			$exported['coordinates'] = '{}';
		}
		return $exported;
	}

	/**
	 * A point to the nearest hundredth of a degree, around a kilometer, with no address
	 */
	static function rough($place)
	{
		if (!isset($place['latitude']) or !isset($place['longitude'])) {
			return new stdClass();
		}
		return array(
			'latitude' => round($place['latitude'], 2),
			'longitude' => round($place['longitude'], 2),
			'venue' => ''
		);
	}

	/**
	 * A point somewhere near the given one, for showing others roughly where
	 * a driver sets out from. The same driver and place always give the same
	 * answer, so looking many times doesn't narrow it down.
	 * @method nearby
	 * @static
	 * @param {string} $userId the driver
	 * @param {double} $latitude
	 * @param {double} $longitude
	 * @return {array} with "latitude" and "longitude"
	 */
	static function nearby($userId, $latitude, $longitude)
	{
		$radius = (float)Q_Config::get('Travel', 'Trip', 'offers', 'fuzzMeters', 305);
		$seed = $userId . ' ' . round($latitude, 3) . ' ' . round($longitude, 3);
		$hash = hash_hmac('sha256', $seed, Q_Config::expect('Q', 'internal', 'secret'));
		$angle = 2 * M_PI * hexdec(substr($hash, 0, 7)) / 0x10000000;
		// never closer than half the radius
		$meters = $radius * (0.5 + 0.5 * hexdec(substr($hash, 7, 7)) / 0x10000000);
		return array(
			'latitude' => round($latitude + $meters * cos($angle) / 111320, 5),
			'longitude' => round($longitude + $meters * sin($angle)
				/ (111320 * max(0.01, cos(deg2rad($latitude)))), 5)
		);
	}

	/**
	 * The way a driver goes, as others may see it: from (or to) a point near
	 * their home rather than the home itself, and never through the places
	 * where riders are picked up. Looked up once and kept with the ride.
	 * @method sharedRoute
	 * @static
	 * @param {Streams_Stream} $trip
	 * @param {string} $type "Travel/to" or "Travel/from"
	 * @param {array} [$venue] with "latitude" and "longitude" of the event, which the
	 *  line then ends at (or starts from) even if the ride itself uses a parking lot
	 * @return {array} of array(latitude, longitude), empty if it can't be worked out
	 */
	static function sharedRoute($trip, $type, $venue = null)
	{
		$home = ($type === 'Travel/from') ? 'to' : 'from';
		$away = ($type === 'Travel/from') ? 'from' : 'to';
		$attributes = $trip->getAllAttributes();
		$directions = json_decode(Q::ifset($trip->fields, 'directions', ''), true);
		if (!is_array($directions)) {
			$directions = array();
		}
		$place = Q::ifset($attributes, $home, array());
		if (!isset($place['latitude']) or !isset($place['longitude'])) {
			// where the route already worked out begins or ends
			$legs = Q::ifset($directions, 'routes', 0, 'legs', array());
			$point = !$legs ? null : ($home === 'from'
				? Q::ifset($legs, 0, 'start_location', null)
				: Q::ifset($legs, count($legs) - 1, 'end_location', null));
			if (!isset($point['lat']) or !isset($point['lng'])) {
				return array();
			}
			$place = array('latitude' => $point['lat'], 'longitude' => $point['lng']);
		}
		$other = (isset($venue['latitude']) and isset($venue['longitude']))
			? array('latitude' => $venue['latitude'], 'longitude' => $venue['longitude'])
			: Q::ifset($attributes, $away, array());
		if (!empty($other['placeId'])) {
			$other = 'place_id:' . $other['placeId'];
		} else if (isset($other['latitude']) and isset($other['longitude'])) {
			$other = $other['latitude'] . ',' . $other['longitude'];
		} else if (!empty($other['address'])) {
			$other = $other['address'];
		} else {
			return array();
		}
		$near = self::nearby($trip->publisherId, (float)$place['latitude'], (float)$place['longitude']);
		$near = $near['latitude'] . ',' . $near['longitude'];
		$key = md5("$type $near $other");
		if (Q::ifset($directions, 'shared', 'key', null) === $key) {
			return $directions['shared']['points'];
		}
		try {
			$result = Travel_Routing::directions(array(
				'origin' => ($home === 'from') ? $near : $other,
				'destination' => ($home === 'from') ? $other : $near,
				'travelMode' => 'DRIVING'
			));
		} catch (Exception $e) {
			Q::log($e->getMessage(), 'Travel');
			return array();
		}
		$points = self::points(Q::ifset($result, 'routes', 0, array()));
		if ($points) {
			$directions['shared'] = compact('key', 'points');
			$trip->directions = Q::json_encode($directions);
			$trip->save();
		}
		return $points;
	}

	/**
	 * The line of a route from the directions service
	 * @method points
	 * @static
	 * @param {array} $route
	 * @return {array} of array(latitude, longitude)
	 */
	static function points($route)
	{
		if (empty($route['overview_polyline']['points'])) {
			return array();
		}
		$points = array();
		foreach (Places::polyline($route) as $p) {
			$points[] = array(round((float)$p['x'], 5), round((float)$p['y'], 5));
		}
		return $points;
	}
}
