<?php
/**
 * @module Travel
 */

/**
 * Riders ask for a seat, and the driver accepts them, either by hand or automatically.
 *
 * Requests are kept in a stream of their own for each trip, which only the server reads,
 * because they hold people's addresses. Someone who has only asked isn't a participant
 * of the trip and their address isn't in its route.
 *
 * Everything that changes who is in a ride happens under one lock per event and direction,
 * so two drivers can't both accept the same rider, or one take more riders than fit.
 * @class Travel_Request
 */
class Travel_Request
{
	private static $locks = array();

	/**
	 * Runs the callback while nobody else can change the rides that compete with this one
	 * @method locked
	 * @static
	 */
	static function locked($trip, $callback)
	{
		$event = self::category($trip);
		$key = md5($event
			? $event['publisherId'] . ' ' . $event['streamName'] . ' ' . $event['type']
			: $trip->publisherId . ' ' . $trip->name
		);
		if (!empty(self::$locks[$key])) {
			return $callback($trip); // already holding it
		}
		$dir = APP_FILES_DIR . DS . 'Travel' . DS . 'locks';
		if (!is_dir($dir)) {
			@mkdir($dir, 0770, true);
		}
		$file = fopen($dir . DS . $key, 'c');
		flock($file, LOCK_EX);
		self::$locks[$key] = true;
		try {
			// someone may have changed the trip while we were waiting
			$fresh = Streams_Stream::fetch($trip->publisherId, $trip->publisherId, $trip->name,
				true, array('refetch' => true, 'dontCache' => true));
			return $callback($fresh);
		} finally {
			self::$locks[$key] = false;
			flock($file, LOCK_UN);
			fclose($file);
		}
	}

	/**
	 * A rider asks for a seat. They get it right away if the driver invited them,
	 * or accepts riders automatically and the rider is attending the event.
	 * @method ask
	 * @static
	 * @param {Streams_Stream} $trip
	 * @param {string} $userId
	 * @param {array} $place with "latitude", "longitude" and optionally "venue"
	 * @return {string} "waiting" if they have a seat, "requested" if the driver has to decide
	 */
	static function ask($trip, $userId, $place)
	{
		$place = self::place($place);
		return self::locked($trip, function ($trip) use ($userId, $place) {
			if ($userId === $trip->publisherId) {
				throw new Travel_Exception_RideUnavailable(array('reason' => 'you are driving it'));
			}
			self::checkOpen($trip);
			if (self::seated($trip, $userId)) {
				return 'waiting';
			}
			$data = self::read($trip);
			$invited = self::invited($trip, $userId, $data);
			if (isset($data['removed'][$userId]) and !$invited) {
				throw new Travel_Exception_Removed();
			}
			foreach (self::competing($trip) as $other) {
				if ($other->publisherId === $userId) {
					throw new Travel_Exception_AlreadyRiding(array('how' => 'you offered a ride'));
				}
				if (self::seated($other, $userId)) {
					throw new Travel_Exception_AlreadyRiding(array(
						'how' => "you're in " . self::driverName($other) . "'s ride. Leave it first"
					));
				}
			}
			self::checkFits($trip, $userId, $place);

			$event = self::event($trip);
			$automatic = $invited
				|| ($trip->getAttribute('autoAccept')
					and (!$event or Travel_Trip::isAttending($event, $userId)));
			if ($automatic) {
				self::seat($trip, $userId, $place);
				return 'waiting';
			}
			$already = (Q::ifset($data, 'requests', $userId, 'state', null) === 'requested');
			$data['requests'][$userId] = $place + array('state' => 'requested', 'time' => time());
			self::write($trip, $data);
			if (!$already) {
				self::notify($trip, $trip->publisherId, $userId, 'Travel/trip/request', array(
					'passengerName' => self::name($userId)
				));
			}
			return 'requested';
		});
	}

	/**
	 * The driver accepts a pending request
	 * @method accept
	 * @static
	 */
	static function accept($trip, $userId)
	{
		return self::locked($trip, function ($trip) use ($userId) {
			self::checkOpen($trip);
			if (self::seated($trip, $userId)) {
				return 'waiting';
			}
			$data = self::read($trip);
			$request = Q::ifset($data, 'requests', $userId, null);
			if (!$request or $request['state'] !== 'requested') {
				throw new Travel_Exception_RideUnavailable(array(
					'reason' => 'this rider is no longer asking for a seat'
				));
			}
			self::checkFits($trip, $userId, $request);
			self::seat($trip, $userId, $request);
			self::notify($trip, $userId, $trip->publisherId, 'Travel/trip/accepted');
			return 'waiting';
		});
	}

	/**
	 * The driver says no to a pending request. The rider may ask again later.
	 * @method decline
	 * @static
	 */
	static function decline($trip, $userId)
	{
		self::locked($trip, function ($trip) use ($userId) {
			$data = self::read($trip);
			if (Q::ifset($data, 'requests', $userId, 'state', null) !== 'requested') {
				return;
			}
			$data['requests'][$userId] = array('state' => 'declined', 'time' => time());
			self::write($trip, $data);
			self::notify($trip, $userId, $trip->publisherId, 'Travel/trip/declined', self::eventLink($trip));
		});
	}

	/**
	 * The rider takes back a request which the driver hasn't answered
	 * @method cancel
	 * @static
	 */
	static function cancel($trip, $userId)
	{
		self::locked($trip, function ($trip) use ($userId) {
			$data = self::read($trip);
			if (!isset($data['requests'][$userId])) {
				return;
			}
			unset($data['requests'][$userId]);
			self::write($trip, $data);
		});
	}

	/**
	 * The driver takes a rider out of the ride. They can't ask again
	 * unless the driver invites them again, but they can still chat.
	 * @method remove
	 * @static
	 */
	static function remove($trip, $userId)
	{
		self::locked($trip, function ($trip) use ($userId) {
			if (!self::seated($trip, $userId)) {
				return self::decline($trip, $userId);
			}
			$data = self::read($trip);
			// invitations they already have don't count anymore
			$data['removed'][$userId] = self::invitations($trip, $userId);
			unset($data['requests'][$userId]);
			self::write($trip, $data);
			Travel_Trip::leave($trip, $userId);
			self::notify($trip, $userId, $trip->publisherId, 'Travel/trip/removed', self::eventLink($trip));
		});
	}

	/**
	 * Change whether riders get a seat without the driver having to approve them.
	 * Turning it on accepts those already waiting who fit, first come first served.
	 * @method setAutoAccept
	 * @static
	 */
	static function setAutoAccept($trip, $autoAccept)
	{
		self::locked($trip, function ($trip) use ($autoAccept) {
			self::checkOpen($trip);
			$trip->setAttribute('autoAccept', (bool)$autoAccept);
			$trip->changed();
			if (!$autoAccept) {
				return;
			}
			$event = self::event($trip);
			foreach (self::pending($trip) as $userId => $request) {
				if ($event and !Travel_Trip::isAttending($event, $userId)) {
					continue;
				}
				try {
					self::accept($trip, $userId);
				} catch (Exception $e) {
					Q::log($e->getMessage(), 'travel'); // it stays pending
				}
			}
		});
	}

	/**
	 * Requests waiting for the driver, oldest first
	 * @method pending
	 * @static
	 * @return {array} userId => array("latitude", "longitude", "venue", "time")
	 */
	static function pending($trip)
	{
		$data = self::read($trip);
		$result = array_filter(Q::ifset($data, 'requests', array()), function ($r) {
			return $r['state'] === 'requested';
		});
		uasort($result, function ($a, $b) {
			return $a['time'] - $b['time'];
		});
		return $result;
	}

	/**
	 * Where a user stands with a trip
	 * @method status
	 * @static
	 * @return {string} "driver", "waiting", "riding", "requested", "declined", "removed" or ""
	 */
	static function status($trip, $userId)
	{
		if (!$userId) {
			return '';
		}
		if ($userId === $trip->publisherId) {
			return 'driver';
		}
		if ($state = self::seated($trip, $userId)) {
			return $state;
		}
		$data = self::read($trip);
		if (isset($data['removed'][$userId]) and !self::invited($trip, $userId, $data)) {
			return 'removed';
		}
		return Q::ifset($data, 'requests', $userId, 'state', '');
	}

	/**
	 * How many riders have a seat, not counting the driver
	 * @method riders
	 * @static
	 * @return {array} userIds
	 */
	static function riders($trip)
	{
		$rows = Streams_Participant::select()->where(array(
			'publisherId' => $trip->publisherId,
			'streamName' => $trip->name,
			'state' => 'participating'
		))->ignoreCache()->fetchDbRows();
		$result = array();
		foreach ($rows as $p) {
			if ($p->userId !== $trip->publisherId
			and in_array($p->getExtra('state'), array('waiting', 'riding'))) {
				$result[] = $p->userId;
			}
		}
		return $result;
	}

	/**
	 * A quick guess of how much longer the driver's trip gets with one more stop,
	 * from straight lines. Used for sorting. The real route is checked on asking.
	 * @method estimate
	 * @static
	 * @return {array|null} with "minutes" and "fits"
	 */
	static function estimate($trip, $place)
	{
		$from = $trip->getAttribute('from');
		$to = $trip->getAttribute('to');
		if (!isset($from['latitude']) or !isset($to['latitude']) or !isset($place['latitude'])) {
			return null;
		}
		$d = function ($a, $b) {
			return Places::distance($a['latitude'], $a['longitude'], $b['latitude'], $b['longitude']);
		};
		$stops = array($from);
		$directions = $trip->directions ? json_decode($trip->directions, true) : null;
		$coordinates = Travel_Trip::getAllCoordinates($trip);
		foreach (Q::ifset($directions, 'routes', 0, 'pickups', array()) as $userId) {
			if (isset($coordinates[$userId])) {
				$stops[] = $coordinates[$userId];
			}
		}
		$stops[] = $to;
		$extra = null;
		for ($i = 1; $i < count($stops); ++$i) {
			$e = $d($stops[$i-1], $place) + $d($place, $stops[$i]) - $d($stops[$i-1], $stops[$i]);
			$extra = isset($extra) ? min($extra, $e) : $e;
		}
		$extra = max(0, $extra);
		$config = Q_Config::get('Travel', 'Trip', 'approaching', array());
		$road = Q::ifset($config, 'roadFactor', 1.3);
		$pace = 1 / Q::ifset($config, 'metersPerSecond', 7); // seconds per meter of road
		$direct = $d($from, $to);
		$seconds = $trip->getAttribute('directSeconds');
		$meters = $trip->getAttribute('directMeters');
		if ($seconds and $meters and $direct > 1000) {
			$road = $meters / $direct;
			$pace = $seconds / $meters;
		}
		$extraMeters = $extra * $road;
		$minutes = $extraMeters * $pace / 60;
		$max = (float)$trip->getAttribute('detourMax', 0);
		switch ($trip->getAttribute('detourType')) {
			case 'minutes': $amount = $minutes; break;
			case 'kilometers':
			case 'km': $amount = $extraMeters / 1000; break;
			case 'miles':
			case 'mi': $amount = $extraMeters / 1609.344; break;
			default: $amount = 0;
		}
		return array(
			'minutes' => max(1, (int)ceil($minutes)),
			// allow for the guess being rough
			'fits' => !$max || $amount <= $max * 1.2
		);
	}

	/**
	 * The ride is over or under way, so nobody else can get in.
	 * Tells those who were still waiting for an answer.
	 * @method close
	 * @static
	 * @param {string} $type "Travel/trip/declined" or "Travel/trip/discontinued"
	 */
	static function close($trip, $type)
	{
		self::locked($trip, function ($trip) use ($type) {
			$data = self::read($trip);
			foreach (self::pending($trip) as $userId => $request) {
				$data['requests'][$userId] = array('state' => 'declined', 'time' => time());
				self::notify($trip, $userId, $trip->publisherId, $type, self::eventLink($trip));
			}
			self::write($trip, $data);
		});
	}

	/**
	 * Once someone has a seat, or is driving, they no longer ask anyone else
	 * @method withdraw
	 * @static
	 */
	static function withdraw($trip, $userId)
	{
		foreach (self::competing($trip) as $other) {
			$data = self::read($other);
			if (!isset($data['requests'][$userId])) {
				continue;
			}
			$wasPending = ($data['requests'][$userId]['state'] === 'requested');
			unset($data['requests'][$userId]);
			self::write($other, $data);
			if ($wasPending) {
				self::notify($other, $other->publisherId, $userId, 'Travel/trip/withdrawn', array(
					'passengerName' => self::name($userId)
				));
			}
		}
	}

	/**
	 * A rider may not move their pickup point somewhere the driver didn't agree to
	 * @method checkMove
	 * @static
	 */
	static function checkMove($trip, $userId, $coordinates)
	{
		// when riders share their live location, it isn't a choice of pickup point
		if (Q_Config::get('Travel', 'Trip', 'trackPassengers', false)) {
			return;
		}
		$place = self::place($coordinates);
		$previous = Travel_Trip::getCoordinates($trip, $userId);
		$moved = $previous ? Places::distance(
			$previous['latitude'], $previous['longitude'], $place['latitude'], $place['longitude']
		) : null;
		if (isset($moved) and $moved <= Q_Config::get('Travel', 'Trip', 'distances', 'pickup', 10)) {
			return;
		}
		if ($trip->getAttribute('state') === 'started') {
			// the driver is already on the way
			if (!isset($moved) or $moved > Q_Config::get('Travel', 'Trip', 'distances', 'pickupChange', 500)) {
				throw new Travel_Exception_TripAlreadyStarted();
			}
			return;
		}
		self::checkFits($trip, $userId, $place);
	}

	/**
	 * Throws unless this pickup or drop-off point keeps the driver within their limits
	 * @method checkFits
	 * @static
	 */
	static function checkFits($trip, $userId, $place)
	{
		$riders = self::riders($trip);
		$peopleMax = (int)$trip->getAttribute('peopleMax', 0);
		if (!in_array($userId, $riders) and $peopleMax and count($riders) >= $peopleMax - 1) {
			throw new Streams_Exception_Full(array('type' => 'trip'));
		}
		$waypoints = array();
		foreach ($riders as $riderId) {
			if ($riderId !== $userId and $location = Travel_Trip::getCoordinates($trip, $riderId)) {
				$waypoints[] = array('userId' => $riderId, 'location' => $location);
			}
		}
		$waypoints[] = array('userId' => $userId, 'location' => array(
			'latitude' => $place['latitude'], 'longitude' => $place['longitude']
		));
		Travel_Trip::checkDetour($trip, $waypoints);
	}

	/**
	 * The other rides to or from the same event
	 * @method competing
	 * @static
	 * @return {array} of Streams_Stream, only those still open
	 */
	static function competing($trip)
	{
		$category = self::category($trip);
		if (!$category) {
			return array();
		}
		$rows = Streams_RelatedTo::select()->where(array(
			'toPublisherId' => $category['publisherId'],
			'toStreamName' => $category['streamName'],
			'type' => $category['type']
		))->ignoreCache()->fetchDbRows();
		$result = array();
		foreach ($rows as $row) {
			if ($row->fromStreamName === $trip->name and $row->fromPublisherId === $trip->publisherId) {
				continue;
			}
			$other = Streams_Stream::fetch($row->fromPublisherId, $row->fromPublisherId, $row->fromStreamName,
				'*', array('refetch' => true));
			if (!$other or $other->closedTime or $other->getAttribute('state') === 'ended') {
				continue;
			}
			$result[] = $other;
		}
		return $result;
	}

	/**
	 * Throws if the user has a seat on a ride to or from the event
	 * @method checkNotRiding
	 * @static
	 */
	static function checkNotRiding($publisherId, $streamName, $types, $userId)
	{
		$rows = Streams_RelatedTo::select()->where(array(
			'toPublisherId' => $publisherId,
			'toStreamName' => $streamName,
			'type' => $types
		))->fetchDbRows();
		foreach ($rows as $row) {
			$trip = Streams_Stream::fetch($row->fromPublisherId, $row->fromPublisherId, $row->fromStreamName);
			if ($trip and !$trip->closedTime and $trip->getAttribute('state') !== 'ended'
			and $trip->publisherId !== $userId and self::seated($trip, $userId)) {
				throw new Travel_Exception_AlreadyRiding(array(
					'how' => "you're in " . self::driverName($trip) . "'s ride. Leave it first"
				));
			}
		}
	}

	/**
	 * The event the trip goes to or from
	 */
	static function event($trip)
	{
		$category = self::category($trip);
		return $category
			? Streams_Stream::fetch($category['publisherId'], $category['publisherId'], $category['streamName'])
			: null;
	}

	private static function category($trip)
	{
		$row = Streams_RelatedTo::select()->where(array(
			'fromPublisherId' => $trip->publisherId,
			'fromStreamName' => $trip->name,
			'type' => array('Travel/to', 'Travel/from'),
			'toStreamName LIKE ' => 'Calendars/event/%'
		))->fetchDbRow();
		return $row ? array(
			'publisherId' => $row->toPublisherId,
			'streamName' => $row->toStreamName,
			'type' => $row->type
		) : null;
	}

	/**
	 * "waiting", "riding" or null
	 */
	private static function seated($trip, $userId)
	{
		$p = new Streams_Participant();
		$p->publisherId = $trip->publisherId;
		$p->streamName = $trip->name;
		$p->userId = $userId;
		if (!$p->retrieve(null, false, false, array('ignoreCache' => true)) or $p->state !== 'participating') {
			return null;
		}
		$state = $p->getExtra('state');
		return in_array($state, array('waiting', 'riding')) ? $state : null;
	}

	private static function seat($trip, $userId, $place)
	{
		Travel_Trip::join($trip, $userId, array(
			'latitude' => $place['latitude'],
			'longitude' => $place['longitude'],
			'venue' => Q::ifset($place, 'venue', '')
		));
		$data = self::read($trip);
		unset($data['requests'][$userId], $data['removed'][$userId]);
		self::write($trip, $data);
		self::withdraw($trip, $userId);
	}

	private static function checkOpen($trip)
	{
		if ($trip->closedTime or $trip->getAttribute('state') === 'ended') {
			throw new Travel_Exception_RideUnavailable(array('reason' => 'it is over'));
		}
		if ($trip->getAttribute('state') === 'started') {
			throw new Travel_Exception_TripAlreadyStarted();
		}
	}

	private static function invitations($trip, $userId)
	{
		$rows = Streams_Invite::select()->where(array(
			'userId' => $userId,
			'publisherId' => $trip->publisherId,
			'streamName' => $trip->name,
			'invitingUserId' => $trip->publisherId
		))->ignoreCache()->fetchDbRows();
		$tokens = array();
		foreach ($rows as $row) {
			if ($row->state !== 'declined') {
				$tokens[] = $row->token;
			}
		}
		return $tokens;
	}

	/**
	 * Whether the driver invited them, since last removing them if ever
	 */
	private static function invited($trip, $userId, $data)
	{
		return (bool)array_diff(
			self::invitations($trip, $userId),
			Q::ifset($data, 'removed', $userId, array())
		);
	}

	private static function place($place)
	{
		if (!is_array($place)
		or !isset($place['latitude']) or !is_numeric($place['latitude'])
		or !isset($place['longitude']) or !is_numeric($place['longitude'])
		or abs($place['latitude']) > 90 or abs($place['longitude']) > 180) {
			throw new Q_Exception_RequiredField(array('field' => 'pickup address'));
		}
		$venue = Q::ifset($place, 'venue', '');
		return array(
			'latitude' => (float)$place['latitude'],
			'longitude' => (float)$place['longitude'],
			'venue' => is_string($venue) ? mb_substr($venue, 0, 200, 'UTF-8') : ''
		);
	}

	private static function stream($trip)
	{
		$parts = explode('/', $trip->name);
		$stream = new Streams_Stream();
		$stream->publisherId = $trip->publisherId;
		$stream->name = 'Travel/requests/' . end($parts);
		return $stream->retrieve(null, false, false, array('ignoreCache' => true)) ? $stream : null;
	}

	private static function read($trip)
	{
		$stream = self::stream($trip);
		$attributes = $stream ? json_decode($stream->attributes ? $stream->attributes : '{}', true) : array();
		return array(
			'requests' => Q::ifset($attributes, 'requests', array()),
			'removed' => Q::ifset($attributes, 'removed', array())
		);
	}

	private static function write($trip, $data)
	{
		if ($stream = self::stream($trip)) {
			$stream->attributes = Q::json_encode($data);
			$stream->save();
			return;
		}
		$parts = explode('/', $trip->name);
		Streams::create($trip->publisherId, $trip->publisherId, 'Travel/requests', array(
			'name' => 'Travel/requests/' . end($parts),
			'readLevel' => 0,
			'writeLevel' => 0,
			'adminLevel' => 0,
			'attributes' => $data
		), array('skipAccess' => true));
	}

	static function name($userId)
	{
		return Users_User::fetch($userId, true)->displayName(array('short' => true));
	}

	private static function driverName($trip)
	{
		return self::name($trip->publisherId);
	}

	/**
	 * Notices about a ride which is no longer open to someone lead to the event, to find another
	 */
	static function eventLink($trip)
	{
		$event = self::event($trip);
		if (!$event) {
			return array();
		}
		$url = $event->url();
		return array('url' => $url, 'link' => $url);
	}

	/**
	 * A failed notice must not undo or block what it is about
	 */
	private static function notify($trip, $toUserId, $byUserId, $type, $instructions = array())
	{
		try {
			Travel_Trip::notify($trip, $toUserId, $byUserId, $type, $instructions);
		} catch (Exception $e) {
			Q::log($e->getMessage(), 'travel');
		}
	}
}
