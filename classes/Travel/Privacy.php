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
	 * The route as others may see it: without its stretch at the home end
	 * @method preview
	 * @static
	 * @param {array} $route a route from the directions service
	 * @param {string} $type "Travel/to" or "Travel/from"
	 * @return {array} of array(latitude, longitude), possibly empty
	 */
	static function preview($route, $type)
	{
		if (empty($route['overview_polyline']['points'])) {
			return array();
		}
		$points = array();
		foreach (Places::polyline($route) as $p) {
			$points[] = array((float)$p['x'], (float)$p['y']);
		}
		if ($type === 'Travel/from') {
			$points = array_reverse($points); // home is at the end
		}
		$trim = (float)Q_Config::get('Travel', 'Trip', 'offers', 'trimMeters', 500);
		$gone = 0;
		$result = array();
		for ($i = 1, $n = count($points); $i < $n; ++$i) {
			list($a, $b) = array($points[$i-1], $points[$i]);
			$length = Places::distance($a[0], $a[1], $b[0], $b[1]);
			if ($result) {
				$result[] = $b;
			} else if ($gone + $length > $trim) {
				// cut within this segment
				$f = ($trim - $gone) / $length;
				$result[] = array($a[0] + ($b[0] - $a[0]) * $f, $a[1] + ($b[1] - $a[1]) * $f);
				$result[] = $b;
			}
			$gone += $length;
		}
		if ($type === 'Travel/from') {
			$result = array_reverse($result);
		}
		return array_map(function ($p) {
			return array(round($p[0], 5), round($p[1], 5));
		}, $result);
	}
}
