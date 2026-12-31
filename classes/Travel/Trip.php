<?php
/**
 * @module Travel
 */
/**
 * Class representing 'Trip' rows in the 'Travel' database
 * You can create an object of this class either to
 * access its non-static methods, or to actually
 * represent a stream row in the Travel database.
 *
 * @class Travel_Trip
 * @extends Base_Travel_Trip
 */
class Travel_Trip extends Base_Travel_Trip
{
	/**
	 * Possible state transitions for trip participants.
	 * The keys are state names, and values are arrays of state names
	 * to which the user can transition.
	 * @property $STATES
	 * @type array
	 */
	/**
	 * Simply observing the trip. This is the default.
	 * @property $STATES['observing']
	 * @type array
	 * @final
	 */
	/**
	 * Planning a drive a vehicle, didn't start driving yet
	 * @property $STATES['planning']
	 * @type array
	 * @final
	 */
	/**
	 * Driving along a route in the trip.
	 * @property $STATES['driving']
	 * @type array
	 * @final
	 */
	/**
	 * Passenger waiting to get picked up.
	 * @property $STATES['waiting']
	 * @type array
	 * @final
	 */
	/**
	 * The passenger has canceled waiting before they were picked up.
	 * @property $STATES['canceled']
	 * @type array
	 * @final
	 */
	/**
	 * The passenger has been picked up and is riding in the vehicle.
	 * @property $STATES['riding']
	 * @type array
	 * @final
	 */
	/**
	 * The passenger has been expelled from the vehicle.
	 * @property $STATES['expelled']
	 * @type array
	 * @final
	 */
	/**
	 * The passenger has arrived at their destination.
	 * @property $STATES['arrived']
	 * @type array
	 * @final
	 */
	/**
	 * The driver has completed their trip.
	 * @property $STATES['completed']
	 * @type array
	 * @final
	 */
	/**
	 * The driver has discontinued their trip.
	 * @property $STATES['discontinued']
	 * @type array
	 * @final
	 */
	/**
	 * The driver has stopped during their trip
	 * @property $STATES['stopped']
	 * @type array
	 * @final
	 */
	public static $STATES = array(
		'observing' => array('waiting'), // initial state for passengers
		'waiting' => array('riding', 'canceled'),
		'riding' => array('expelled', 'arrived'),
		'planning' => array('driving', 'discontinued'), // initial state for drivers
		'driving' => array('completed', 'stopped', 'discontinued'),
		'stopped' => array('driving', 'discontinued')
	);

	/**
	 * The possible trip states
	 * @property $TRIP_STATES
	 * @type array
	 * @final
	 */
	private static $TRIP_STATES = array('new', 'started', 'cancelled', 'discontinued', 'completed');

	/**
	 * @method getAllCoordinates
	 * @param {Streams_Stream} The Travel/trip stream
	 * @return {array} The array of all coordinates set in the trip
	 */
	static function getAllCoordinates($stream)
	{
		return empty($stream->coordinates) 
			? array()
			: json_decode($stream->coordinates, true);
	}
	
	/**
	 * @method getCoordinates
	 * @param {Streams_Stream} The Travel/trip stream
	 * @param {string|array} $userId The id of a participant in the trip
	 * @return {array|null} The coordinates of the user set in the trip
	 */
	static function getCoordinates($stream, $userId)
	{
		$c = self::getAllCoordinates($stream);
		return Q::ifset($c, $userId, null);
	}
	
	/**
	 * @method setCoordinates
	 * @static
	 * @param {Streams_Stream} The Travel/trip stream
	 * @param {string|array} $userId The id of a user,
	 *  or an array of $userId => $value pairs
	 * @param {array} $coordinates The coordinates of the driver or the passenger pickup point.
	 * If it null - remove these coordinates from trip.
	 * @param {double} $coordinates.latitude
	 * @param {double} $coordinates.longitude
	 * @param {double} $coordinates.heading
	 * @return {boolean} whether any action was taken
	 */
	static function setCoordinates($stream, $userId, $coordinates = null)
	{
		$c = self::getAllCoordinates($stream);
		$previous = is_array($userId) ? null : Q::ifset($c, $userId, null);
		if (is_array($userId)) {
			foreach ($userId as $k => $v) {
				if(empty($coordinates)){
					unset($c[$k]);
					continue;
				}
				Q_Valid::requireFields(array('latitude', 'longitude'), $v, true);
				$c[$k] = $v;
			}
		} else {
			if(empty($coordinates)){
				unset($c[$userId]);
			}else{
				Q_Valid::requireFields(array('latitude', 'longitude'), $coordinates, true);
				$c[$userId] = $coordinates;
			}
		}
		foreach ($c as $k => &$v) {
			foreach (array('latitude', 'longitude', 'heading') as $f) {
				if (isset($v[$f])) {
					$v[$f] = floatval($v[$f]);
				}
			}
		}
		$stream->coordinates = Q::json_encode($c);
		$stream->changed();

		// if coordinates empty - means some user leave the trip
		if(empty($coordinates)){
			// just recalculate route without this user
			self::route($stream);

			// and save stream
			$stream->changed();

			return;
		}

		$latitude = $coordinates['latitude'];
		$longitude = $coordinates['longitude'];

		$distances = Q_Config::expect("Travel", "Trip", "distances");
		foreach ($distances as $k => $v) {
			$distances[$k] = (int)$v;
		}

		// find closest waiting passenger
		$publisherId = $stream->publisherId;
		$streamName = $stream->name;
		$tripState = $stream->getAttribute("state");
		$state = 'participating';
		$participants = Streams_Participant::select()
			->where(@compact('publisherId', 'streamName', 'state'))
			->fetchDbRows();
		$min_distance = null;
		$closestPassenger = null;
		$driverLocation = self::getCoordinates($stream, $publisherId);
		foreach ($participants as $p) {
			$state = $p->getExtra('state');

			if ($state !== 'waiting') {
				continue;
			}
			// are we arriving?
			if ($userLocation = self::getCoordinates($stream, $p->userId)) {
				if ($tripState === "started") {
					self::notifyApproaching($stream, $p, $driverLocation, $userLocation);
				}
				// get distance between driver and passenger
				$distance = Places::distance(
					$driverLocation['latitude'], $driverLocation['longitude'],
					$userLocation['latitude'], $userLocation['longitude']
				);
				if (!isset($min_distance) or $distance < $min_distance) {
					$closestPassenger = $p;
					$min_distance = $distance;
				}
			}
		}

		// driver close to some passenger
		if ($closestPassenger && $tripState === "started") {
			$closestPassengerId = $closestPassenger->userId;
			$closestPassengerName = Streams_Stream::fetch($closestPassengerId, $closestPassengerId, "Streams/user/firstName")->content;
			if (!$closestPassenger->getExtra('gotArrivingNote') && isset($distances['arriving']) && $min_distance < $distances['arriving']
			&& $stream->getAttribute('type') !== 'Travel/from') {
				// post a message that we are arriving to pick up a passenger
				$stream->post($publisherId, array(
					'type' => 'Travel/trip/arriving',
					'instructions' => array(
						'driverId' => $publisherId,
						'passengerId' => $closestPassengerId,
						"passengerName" => $closestPassengerName
					)
				), true);

				self::notifyPassenger($stream, $closestPassengerId, 'Travel/trip/arriving');

				// mark passenger got this notification to avoid multiple notifications
				$closestPassenger->setExtra('gotArrivingNote', true);
				$closestPassenger->save();
			}
		}

		// driver close to finish point of trip
		if ($userId === $publisherId && $tripState === "started" && isset($distances['arriving'])) {
			$tripFinish = $stream->getAttribute("to");
			$distanceFinish = Places::distance(
				$driverLocation['latitude'],
				$driverLocation['longitude'],
				$tripFinish['latitude'],
				$tripFinish['longitude']
			);

			if($distances['arriving'] >= $distanceFinish){
				// post a message that we are arriving to finish
				$stream->post($publisherId, array(
					'type' => 'Travel/trip/finishing',
					'instructions' => array(
						'driverId' => $publisherId
					)
				), true);
			}
		}

		// see if we need to recalculate the route
		$directions = $stream->directions;
		if (!$directions) {
			return;
		}
		$directions = Q::json_decode($directions, true);
		$route = reset($directions['routes']);
		$polyline = Places::polyline($route);
		$point = array(
			'x' => $latitude,
			'y' => $longitude
		);
		$closest = Places::closest($point, $polyline);
		$offRoute = Places::distance($latitude, $longitude, $closest['x'], $closest['y']) > $distances['route'];
		$since = time() - (int)$stream->getAttribute('routedAt', 0);
		if ($userId === $publisherId) {
			// GPS noise mustn't turn every update into a paid lookup
			$refresh = (int)Q_Config::get('Travel', 'Trip', 'route', 'refreshSeconds', 0);
			$minimum = (int)Q_Config::get('Travel', 'Trip', 'route', 'minSeconds', 0);
			$recalculate = ($offRoute and $since >= $minimum)
				|| ($tripState === "started" and $refresh and $since >= $refresh);
		} else {
			// a passenger only matters when they move their pickup point
			$recalculate = $offRoute and (!$previous or Places::distance(
				$latitude, $longitude, $previous['latitude'], $previous['longitude']
			) > $distances['route']);
		}
		if (!$recalculate) {
			return;
		}
		if ($tripState === "started" and $userId === $publisherId) {
			// if route changed, set start point to current driver position
			$stream->setAttribute("from", json_decode(json_encode($driverLocation), FALSE));
		}
		try {
			self::route($stream);
		} catch (Exception $e) {
			// keep the old estimates, and don't retry on the very next update
			$stream->setAttribute('routedAt', time());
			Q::log($e->getMessage(), 'travel');
		}
		$stream->save();
	}
	
	/**
	 * @method clearCoordinates
	 * @static
	 * @param {Streams_Stream} The Travel/trip stream
	 * @param {string} $userId The name of the cordinates to remove
	 */
	static function clearCoordinates($stream, $userId)
	{
		$coordinates = self::getAllCoordinates($stream);
		unset($coordinates[$userId]);
		$stream->coordinates = Q::json_encode($coordinates);
	}
	
	/**
	 * Get participant of travel trip by user id
	 * @method participant
	 * @static
	 * @param {Streams_Stream} The Travel/trip stream
	 * @param {string} $userId
	 */
	static function participant($stream, $userId) {
		$participant = null;
		if ($stream->get('asUserId') === $userId) {
			$participant = $stream->get('participant');
		}
		if (!$participant) {
			$participant = new Streams_Participant();
			$participant->publisherId = $stream->publisherId;
			$participant->streamName = $stream->name;
			$participant->userId = $userId;
			if (!$participant->retrieve()) {
				// this shouldn't happen, but just in case
				throw new Q_Exception_MissingRow(array(
					'table' => 'participant',
					'criteria' => http_build_query($participant->toArray(), '', ' & ')
				));
			}
		}
		return $participant;
	}
	/**
	 * Get all Places/nearby streams closer than config Travel/Trip/distances/subscribe meters
	 * and post message "Travel/trip/added".
	 * @method sendNotifications
	 * @param {object} $tripStream Trip stream
	 */
	static function sendNotifications($tripStream){
		$location = $tripStream->getAttribute("type") === "Travel/from" ? $tripStream->getAttribute("from") : $tripStream->getAttribute("to");
		$distance = Q_Config::expect('Travel', 'Trip', 'distances', 'subscribe');
		$results = Places_Nearby::forSubscribers($location["latitude"], $location["longitude"], $distance);
		$communityId = Users::communityId();

		foreach($results as $streamName => $data){
			$stream = Streams_Stream::fetch($communityId, $communityId, $streamName);

			if(empty($stream)){
				continue;
			}

			// create notification link from app event
			$notificationData = Q::event('Travel/trip/added', @compact(
				'tripStream'
			));

			$stream->post($communityId, array(
				'type' => 'Travel/trip/added',
				'instructions' => array(
					"venue" => $tripStream->getAttribute("venue"),
					"link" => Q::ifset($notificationData, "link", null),
					"icon" => Q_Request::baseUrl()."/Q/plugins/Travel/img/alert-icon.png"
				)
			), true);
		}
	}
	/**
	 * Create a Travel/trip stream and do related actions
	 * @method create
	 * @param {string} $asUserId Pass a user id, or null to use current logged-in user
	 * @param {array} $fields Initial fields to assign to the stream.
	 * @param {string} $fields.publisherId The publisher of the stream.
	 * @param {array} $fields.attributes Attributes to assign to the stream
	 * @param {array} $fields.attributes.from where the trip is departing from
	 * @param {double} $fields.attributes.from.latitude
	 * @param {double} $fields.attributes.from.longitude
	 * @param {timestamp} $fields.attributes.from.timestamp
	 * @param {array} $fields.attributes.to where the trip is arriving to
	 * @param {double} $fields.attributes.to.latitude
	 * @param {double} $fields.attributes.to.longitude
	 * @param {timestamp} $fields.attributes.from.timestamp
	 * @param {array} [$fields.relate=null] any additional stream to relate this trip to
	 * @param {double} [$fields.relate.publisherId]
	 * @param {double} [$fields.relate.streamName]
	 * @return {array} Array with "stream" and "participant" objects
	 */
	static function create($asUserId, $fields, $relate = null, $options = array())
	{
		// validate asUserId
		if (!isset($asUserId)) {
			$asUserId = Users::loggedInUser(true)->id;
		}

		// default trip state for just created trip
		$fields["attributes"]["state"] = "new";

		// validate labels
		$labels = null;
		if (!empty($fields["attributes"]["labels"])) {
			if (is_string($fields["attributes"]["labels"])) {
				$labels = explode("\t", $fields["attributes"]["labels"]);
			}
			$rows = Users_Label::fetch($asUserId, $labels, array(
				'checkContacts' => true
			));
			foreach ($labels as $label) {
				if (!isset($rows[$label])) {
					throw new Exception("No contacts found with label $label");
				}
			}
		}

		// create trip stream (and relate it to the category, if any)
		$startTime = Q::ifset($fields, 'attributes', 'startTime', null);
		$endTime = Q::ifset($fields, 'attributes', 'endTime', null);
		$from = Q::ifset($fields, 'attributes', 'from', null);
		$to = Q::ifset($fields, 'attributes', 'to', null);
		foreach (array('from', 'to') as $field) {
			if ($field === null) {
				throw new Q_Exception_RequiredField(array('field' => "fields.attributes.$field"));
			}
		}
		$type = Q::ifset($fields, 'attributes', 'type', null);
		if ($type === 'Travel/to') {
			if (!$endTime) {
				throw new Q_Exception_RequiredField(array(
					'field' => 'fields.attributes.endTime'
				));
			}
		} else if ($type === 'Travel/from') {
			if (!$startTime) {
				throw new Q_Exception_RequiredField(array(
					'field' => 'fields.attributes.startTime'
				));
			}
		} else {
			throw new Q_Exception_WrongValue(array(
				'field' => 'type',
				'range' => "Travel/to or Travel/from"
			));
		}
		$fields['coordinates'] = '';
		$stream = Streams::create($asUserId, $asUserId, "Travel/trip", $fields);

		// route before relating, so a failed lookup doesn't leave a trip behind
		try {
			$result = self::route($stream);
		} catch (Throwable $e) {
			$stream->close($asUserId);
			throw $e;
		}

		// relate trip stream if relation info exist
		self::relateTo($stream, $relate, $options);

		if (isset($result['routes'])) {
			$route = reset($result['routes']);
			$leg = reset($route['legs']);
			$from['latitude'] = floatval($leg['start_location']['lat']);
			$from['longitude'] = floatval($leg['start_location']['lng']);
			$route = end($result['routes']);
			$leg = end($route['legs']);
			$to['latitude'] = floatval($leg['end_location']['lat']);
			$to['longitude'] = floatval($leg['end_location']['lng']);
		}
		$stream->setAttribute(@compact('from', 'to'));
		$stream->changed();

		// save any access rows for labels
		if (!empty($labels)) {
			foreach ($labels as $label) {
				$access = new Streams_Access();
				$access->publisherId = $stream->publisherId;
				$access->streamName = $stream->name;
				$access->ofContactLabel = $label;
				$access->readLevel = Streams::$READ_LEVEL['max'];
				$access->writeLevel = Streams::$WRITE_LEVEL['relate'];
				$access->adminLevel = Streams::$ADMIN_LEVEL['invite'];
				$access->save();
			}
		}

		// set some variables
		$communityId = Users::communityId();

		// relate stream to Places_Nearby "Travel/from" trip origin
		$streamNames = array();
		Places_Nearby::streams(
			$communityId,
			$from["latitude"],
			$from["longitude"],
			array('skipAccess' => true),
			$streamNames
		);
		Streams::relate(
			$asUserId,
			$communityId,
			$streamNames,
			'Travel/from',
			$stream->publisherId,
			$stream->name,
			array(
				"weight" => $startTime,
				"skipAccess" => true
			)
		);
		
		// relate to Places_Nearby "Travel/to" trip destination
		$streamNames = array();
		Places_Nearby::streams(
			$communityId,
			$to["latitude"],
			$to["longitude"],
			array('skipAccess' => true),
			$streamNames
		);
		Streams::relate(
			$asUserId,
			$communityId,
			$streamNames,
			'Travel/to',
			$stream->publisherId,
			$stream->name,
			array(
				"weight" => $endTime,
				"skipAccess" => true
			)
		);

		$state = 'planning';
		$timestamp = time();
		$extra = @compact('state', 'startTime', 'endTime', 'timestamp');
		// the creator of a stream already counts as subscribed, but has no
		// subscription yet, so would never be told when someone joins
		$participant = $stream->subscribe(array(
			'extra' => $extra,
			'filter' => self::subscriptionFilter(),
			'evenIfSubscribed' => true
		));

		// send notifications to peoples looking this location
		self::sendNotifications($stream);

		$recurringCategory = Calendars_Recurring::makeRecurring($stream, $fields['recurringInfo']);
		// subscribe driver to recurring category
		if ($recurringCategory instanceof Streams_Stream) {
			// same shape as the other recurring participants: day => time slots
			$days = array();
			foreach ((array)$fields['recurringInfo']['days'] as $k => $v) {
				$days[is_string($v) ? $v : $k] = array();
			}
			$extra = array(
				"period" => $fields['recurringInfo']['period'],
				"days" => $days
			);

			$recurringCategory->join(@compact('extra'));

			$eventRecurringCategory = Calendars_Recurring::fromStream($relate);

			// relate trip recurring categories to event recurring category
			if ($eventRecurringCategory instanceof Streams_Stream) {
				// whoever may offer a ride to the event may have it repeat along with
				// the event, though only the host can relate to the event's series
				$recurringCategory->relateTo($eventRecurringCategory, "Travel/trip", $recurringCategory->publisherId, array(
					'skipAccess' => true
				));
				$recurringCategory->setAttribute("parentRecurring", $eventRecurringCategory->getAllAttributes());
				$recurringCategory->save();
			}
		}

		return @compact('stream', 'participant');
	}
	/**
	 * If category stream provided - relate trip stream to this category
	 * @method relateTo
	 * @static
	 * @param {Streams_Stream} $tripStream The Travel/trip stream
	 * @param {Streams_Stream|array} $relate stream or array with category stream info array(publisherId => ..., streamName => ...)
	 */
	static function relateTo ($tripStream, $relate, $options = array()) {
		if (!$tripStream instanceof Streams_Stream) {
			return false;
		}

		if (!$relate instanceof Streams_Stream && !is_array($relate)) {
			return false;
		}

		if(is_array($relate)) {
			if (empty($relate['publisherId']) || empty($relate['streamName'])) {
				throw new Exception("Travel_Trip::relateTo: relate wrong!");
			}

			// get stream
			$relate = Streams_Stream::fetch(null, $relate['publisherId'], $relate['streamName']) ;
		}

		$type = $tripStream->getAttribute("type");
		$weight = 0;

		// calculate weight
		if ($type == 'Travel/to') {
			$weight = $tripStream->getAttribute("endTime");
		} else if ($type == 'Travel/from') {
			$weight = $tripStream->getAttribute("startTime");
		}

		if (!$weight) {
			throw new Exception("Travel_Trip::relateTo: weight empty!");
		}

		$tripStream->relateTo($relate, $type, $tripStream->publisherId, array_merge(
			$options, @compact('weight', 'type')
		));

		// a ride to an event is for those who can see the event, not for everyone
		if ($relate and $relate->type === 'Calendars/event'
		and !$tripStream->getAttribute('labels')) {
			Travel_Privacy::inheritFromEvent($tripStream, $relate);
			$tripStream->changed();
		}
	}
	/**
	 * Whether someone is attending an event: its publisher, or someone going
	 * who the host hasn't rejected
	 * @method isAttending
	 * @static
	 * @param {Streams_Stream} $event The event stream
	 * @param {string} $userId
	 * @return {boolean}
	 */
	static function isAttending($event, $userId)
	{
		if ($userId === $event->publisherId) {
			return true;
		}
		$participant = new Streams_Participant();
		$participant->publisherId = $event->publisherId;
		$participant->streamName = $event->name;
		$participant->userId = $userId;
		return $participant->retrieve()
			and $participant->getExtra('going') === 'yes'
			and !$participant->testRoles('rejected');
	}
	/**
	 * Fetch an event, making sure the user may manage the rides to it
	 * @method managedEvent
	 * @static
	 * @param {Users_User} $user
	 * @param {array} $r Must contain "publisherId" and "streamName" of the event
	 * @return {Streams_Stream}
	 * @throws {Users_Exception_NotAuthorized}
	 */
	static function managedEvent($user, $r)
	{
		Q_Valid::requireFields(array('publisherId', 'streamName'), $r, true);
		$event = Streams_Stream::fetch($user->id, $r['publisherId'], $r['streamName'], true);
		if ($event->type !== 'Calendars/event' or !$event->testWriteLevel('edit')) {
			throw new Users_Exception_NotAuthorized();
		}
		return $event;
	}
	/**
	 * Start the trip, as a driver
	 * @method start
	 * @static
	 * @param {Streams_Stream} The Travel/trip stream
	 * @param {string} $driverId should be a driver user id
	 * @param {array} [$coordinates=null] can be used to set initial coordinates of driver
	 * @param {double} [$coordinates.latitude]
	 * @param {double} [$coordinates.longitude]
	 * @param {double} [$coordinates.heading] optional
	 */
	static function start($stream, $driverId, $coordinates = null)
	{
		if (!isset($driverId)) {
			$driverId = Users::loggedInUser(true)->id;
		}
		if ($driverId != $stream->publisherId) {
			throw new Q_Exception("You can't do this, because you not a driver!");
		}
		$participant = self::participant($stream, $driverId);
		$state = $participant->getExtra('state');
		if ($state !== 'planning') {
			throw new Travel_Exception_StateTransition(array(
				'state' => 'driving',
				'currentState' => $state
			));
		}

		if (!isset($coordinates)) {
			$coordinates = $stream->getAttribute('from');
		}
		self::setState($stream, $driverId, 'driving');
		self::setCoordinates($stream, $driverId, $coordinates);
		Travel_Request::close($stream, 'Travel/trip/declined');
		$timestamp = time();
		$stream->setAttribute("from", $coordinates);
		$stream->setAttribute("state", 'started');
		$stream->setAttribute("startTime", $timestamp);
		$stream->save(); // need to save before run "route" method, because it looking for "state" attribute
		self::route($stream); // update route & time estimates with more current traffic data
		$stream->changed();
		$stream->post($driverId, array(
			'type' => 'Travel/trip/started',
			'instructions' => self::messageInstructions($stream) + @compact('timestamp') + array(
				'riders' => self::riders($stream)
			)
		), true);

		// some passengers may already be within a few minutes of the driver
		$waiting = Streams_Participant::select()->where(array(
			'publisherId' => $stream->publisherId,
			'streamName' => $stream->name,
			'state' => 'participating'
		))->fetchDbRows();
		$driverLocation = self::getCoordinates($stream, $driverId);
		foreach ($waiting as $p) {
			if ($p->getExtra('state') === 'waiting'
			and $userLocation = self::getCoordinates($stream, $p->userId)) {
				self::notifyApproaching($stream, $p, $driverLocation, $userLocation);
			}
		}
	}

	/**
	 * Takes the live position of a waiting passenger while the ride is under way,
	 * and marks them as picked up once they have travelled along with the driver.
	 * The position is compared and thrown away. Only where the driver was,
	 * when the two were first seen together, is kept.
	 * @method rideAlong
	 * @static
	 * @param {Streams_Stream} $stream The Travel/trip stream
	 * @param {string} $userId The passenger
	 * @param {array} $coordinates With "latitude", "longitude" and maybe "accuracy" in meters
	 * @return {boolean} whether the passenger was just marked as picked up
	 */
	static function rideAlong($stream, $userId, $coordinates)
	{
		Q_Valid::requireFields(array('latitude', 'longitude'), $coordinates, true);
		if ($stream->getAttribute('state') !== 'started') {
			return false;
		}
		$participant = self::participant($stream, $userId);
		$driver = self::getCoordinates($stream, $stream->publisherId);
		if ($participant->getExtra('state') !== 'waiting' or !$driver
		or (float)Q::ifset($coordinates, 'accuracy', 0) > 100) {
			return false;
		}
		$near = (int)Q_Config::get('Travel', 'Trip', 'distances', 'together', 75);
		$distance = Places::distance(
			$driver['latitude'], $driver['longitude'],
			(float)$coordinates['latitude'], (float)$coordinates['longitude']
		);
		$together = (array)$participant->getExtra('together', array());
		if ($distance > $near) {
			// a late GPS fix can fall a little behind, but not this far
			if ($together and $distance > 2 * $near) {
				$participant->setExtra('together', null);
				$participant->save();
			}
			return false;
		}
		if (!$together) {
			$participant->setExtra('together', array(
				'latitude' => $driver['latitude'],
				'longitude' => $driver['longitude']
			));
			$participant->save();
			return false;
		}
		$moved = Places::distance(
			$together['latitude'], $together['longitude'],
			$driver['latitude'], $driver['longitude']
		);
		if ($moved < (int)Q_Config::get('Travel', 'Trip', 'distances', 'moved', 200)) {
			return false;
		}
		self::setState($stream, $userId, 'riding');
		return true;
	}

	/**
	 * Tell a waiting passenger when the driver is about 10 and then 5 minutes away
	 * (see Travel/Trip/approaching/minutes). Each notice is sent once.
	 * @method notifyApproaching
	 * @static
	 */
	static function notifyApproaching($stream, $participant, $driverLocation, $userLocation)
	{
		$config = Q_Config::get('Travel', 'Trip', 'approaching', array());
		$limits = (array)Q::ifset($config, 'minutes', array());
		// on the way back, a passenger's point is where they get off
		if (!$limits or !$driverLocation or $stream->getAttribute('type') === 'Travel/from') {
			return;
		}
		$distance = Places::distance(
			$driverLocation['latitude'], $driverLocation['longitude'],
			$userLocation['latitude'], $userLocation['longitude']
		);
		// closer than the "arriving" distance, the arriving notice says it better
		if ($distance < (int)Q_Config::get('Travel', 'Trip', 'distances', 'arriving', 0)) {
			return;
		}
		$pickupTimes = (array)$stream->getAttribute('pickupTimes', array());
		if (isset($pickupTimes[$participant->userId])) {
			// from the route, which includes the stops before this one
			$seconds = $pickupTimes[$participant->userId] - time();
		} else {
			$speed = Q::ifset($config, 'metersPerSecond', 7);
			$seconds = $distance * Q::ifset($config, 'roadFactor', 1.3) / $speed;
		}
		$minutes = max(1, (int)ceil($seconds / 60));
		$sent = (array)$participant->getExtra('approachingSent', array());
		$due = array();
		foreach ($limits as $limit) {
			if ($minutes <= $limit and !in_array($limit, $sent)) {
				$due[] = $limit;
			}
		}
		if (!$due) {
			return;
		}
		$participant->setExtra('approachingSent', array_merge($sent, $due));
		$participant->save();
		self::notifyPassenger($stream, $participant->userId, 'Travel/trip/approaching', @compact('minutes'));
	}

	/**
	 * The ids of the passengers still on the trip
	 */
	private static function riders($stream)
	{
		$participants = Streams_Participant::select()->where(array(
			'publisherId' => $stream->publisherId,
			'streamName' => $stream->name,
			'state' => 'participating'
		))->fetchDbRows();
		$riders = array();
		foreach ($participants as $p) {
			if ($p->userId !== $stream->publisherId) {
				$riders[] = $p->userId;
			}
		}
		return $riders;
	}

	/**
	 * What a driver or passenger is told about on the trip stream. Arriving and
	 * approaching are sent only to the passenger concerned, on their own stream.
	 * This is not in the stream type's config, because that would be merged with
	 * the defaults for all streams and overflow streams_subscription.filter.
	 * @method subscriptionFilter
	 * @static
	 * @return {array}
	 */
	static function subscriptionFilter()
	{
		return array(
			"types" => array(
				"^Travel/trip/(started|completed|discontinued|user/state)$",
				"Streams/relatedTo",
				"Streams/chat/message"
			),
			"messages" => array(
				"Travel/trip/user/state" => array(
					"instructions" => array("state" => "^(waiting|canceled)$")
				)
			),
			"notifications" => 0
		);
	}

	/**
	 * What messages about a trip need in order to describe and link to it
	 */
	private static function messageInstructions($stream)
	{
		$url = $stream->url();
		$driver = Users_User::fetch($stream->publisherId, true);
		return array(
			'tripTitle' => $stream->title,
			'url' => $url,
			'link' => $url,
			'driverName' => $driver->displayName(array('short' => true))
		);
	}

	/**
	 * Remind drivers who haven't started yet that it's nearly time to leave,
	 * at the minutes in Travel/Trip/leaving/minutes. Called by cron every minute.
	 * @method remindLeaving
	 * @static
	 * @return {integer} how many reminders were sent
	 */
	static function remindLeaving()
	{
		$limits = (array)Q_Config::get('Travel', 'Trip', 'leaving', 'minutes', array(10, 5));
		$rows = Streams_Stream::select()->where(array(
			'type' => 'Travel/trip',
			'closedTime' => null
		))->ignoreCache()->fetchDbRows();
		$count = 0;
		foreach ($rows as $row) {
			$attributes = json_decode($row->attributes ? $row->attributes : '{}', true);
			$startTime = (int)Q::ifset($attributes, 'startTime', 0);
			$left = $startTime - time();
			$state = Q::ifset($attributes, 'state', 'new');
			if (in_array($state, array('started', 'ended'))
			or $left <= 0 or $left > max($limits) * 60) {
				continue;
			}
			$minutes = (int)ceil($left / 60);
			$trip = Streams_Stream::fetch($row->publisherId, $row->publisherId, $row->name,
				'*', array('refetch' => true));
			$count += Travel_Request::locked($trip, function ($trip) use ($limits, $minutes, $startTime) {
				$participant = self::participant($trip, $trip->publisherId);
				// each reminder is sent once per trip
				$sent = (array)$participant->getExtra('leavingSent', array());
				$due = array();
				foreach ($limits as $limit) {
					if ($minutes <= $limit and empty($sent[$limit])) {
						$due[] = $limit;
					}
				}
				if (!$due) {
					return 0;
				}
				foreach ($due as $limit) {
					$sent[$limit] = $startTime;
				}
				$participant->setExtra('leavingSent', $sent);
				$participant->save();
				// posted as the community, since authors aren't told of their own messages
				self::notify($trip, $trip->publisherId, Users::communityId(),
					'Travel/trip/leaving', compact('minutes'));
				return 1;
			});
		}
		return $count;
	}

	/**
	 * Tell one person something on their own stream, on behalf of another
	 * @method notify
	 * @static
	 */
	static function notify($stream, $toUserId, $byUserId, $type, $instructions = array())
	{
		Calendars_Event::remindersStream($toUserId)->post($byUserId, array(
			'type' => $type,
			'instructions' => $instructions + self::messageInstructions($stream) + array(
				'driverId' => $stream->publisherId
			)
		), true);
	}

	/**
	 * Tell one passenger something on their own stream,
	 * so the others on the trip aren't bothered with it
	 * @method notifyPassenger
	 * @static
	 */
	static function notifyPassenger($stream, $userId, $type, $instructions = array())
	{
		$driver = Users_User::fetch($stream->publisherId, true);
		Calendars_Event::remindersStream($userId)->post($stream->publisherId, array(
			'type' => $type,
			'instructions' => $instructions + self::messageInstructions($stream) + array(
				'driverId' => $stream->publisherId,
				'driverName' => $driver->displayName(array('short' => true))
			)
		), true);
	}
	
	/**
	 * Discontinue the trip, as a driver
	 * @method discontinue
	 * @static
	 * @param {Streams_Stream} The Travel/trip stream
	 * @param {string} $driverId should be a driver user id
	 */
	static function discontinue($stream, $driverId = null)
	{
		if (!isset($driverId)) {
			$driverId = Users::loggedInUser(true)->id;
		}
		if ($driverId != $stream->publisherId) {
			throw new Exception("You can't do this, because you not a driver!");
		}
		$reason = "discontinued";
		$stream->setAttribute(array("state" => "ended", "reason" => $reason));
		$stream->changed();

		// those still waiting for an answer
		Travel_Request::close($stream, 'Travel/trip/discontinued');
		// those who had a seat
		foreach (array_merge(Travel_Request::riders($stream), array($driverId)) as $userId) {
			$participant = self::participant($stream, $userId);
			$participant->setExtra(array('state' => 'discontinued', 'timestamp' => time()));
			$participant->save();
		}

		$stream->post($driverId, array(
			'type' => 'Travel/trip/discontinued',
			// riders are led to the event, to find another ride
			'instructions' => Travel_Request::eventLink($stream) + self::messageInstructions($stream) + array(
				'riders' => self::riders($stream)
			)
		), true);

		// if recurring category exist - close one
		$recurringCategory = Calendars_Recurring::fromStream($stream);
		if ($recurringCategory) {
			$recurringCategory->close($recurringCategory->publisherId);
		}

		$stream->close($driverId);
	}
	
	/**
	 * Indicate that the trip has been completed
	 * @method arrived
	 * @static
	 * @param {Streams_Stream} The Travel/trip stream
	 * @param {string} $driverId should be a driver user id
	 */
	static function completed($stream, $driverId = null)
	{
		if (!isset($driverId)) {
			$driverId = Users::loggedInUser(true)->id;
		}
		if ($driverId != $stream->publisherId) {
			throw new Exception("You can't do this, because you not a driver!");
		}
		$stream->setAttribute(array("state" => "ended", "reason" => "arrived"));
		$stream->changed();

		foreach (array_merge(Travel_Request::riders($stream), array($driverId)) as $userId) {
			$participant = self::participant($stream, $userId);
			$participant->setExtra(array('state' => 'arrived', 'timestamp' => time()));
			$participant->save();
		}
		Travel_Request::close($stream, 'Travel/trip/declined');

		$stream->post($driverId, array(
			'type' => 'Travel/trip/completed',
			'instructions' => self::messageInstructions($stream)
		), true);

		$stream->close($driverId);
	}
	
	/**
	 * Become a waiting passenger. Check trip peopleMax and detourMax conditions.
	 * @method join
	 * @static
	 * @param {Streams_Stream} The Travel/trip stream
	 * @param {string} $passengerId should be passenger user id
	 * @param {array} $coordinates The coordinates of the pickup point
	 * @param {double} $coordinates.latitude
	 * @param {double} $coordinates.longitude
	 * @return {boolean} whether any action was taken
	 */
	static function join($stream, $passengerId, $coordinates = array())
	{
		if ($passengerId == $stream->publisherId) {
			// this action is only for passengers
			return false;
		}
		if ($stream->getAttribute("state") == "started") {
			// for now, passengers can't join a strip that has already started
			throw new Travel_Exception_TripAlreadyStarted();
		}

		if (in_array($passengerId, Travel_Request::riders($stream))) {
			return false;
		}
		if (empty($coordinates)) {
			throw new Q_Exception_RequiredField(array('field' => 'pickup address'));
		}
		// seats and detour, using the real route
		Travel_Request::checkFits($stream, $passengerId, $coordinates);

		$c = self::getAllCoordinates($stream);
		$c[$passengerId] = array(
			'latitude' => floatval($coordinates['latitude']),
			'longitude' => floatval($coordinates['longitude'])
		) + $coordinates;
		$stream->coordinates = Q::json_encode($c);
		$stream->changed();
		// now the passenger will receive notifications
		$stream->subscribe(array(
			'filter' => self::subscriptionFilter(),
			'userId' => $passengerId,
			'skipAccess' => true
		));
		$startTime = (int)$stream->getAttribute('startTime');
		$endTime = (int)$stream->getAttribute('endTime');
		$state = 'waiting';
		// their pickup point stays in the ride's coordinates, not in their participant
		// record, which others can see
		self::setState($stream, $passengerId, $state, @compact('startTime', 'endTime'));
		Travel_Privacy::setRider($stream, $passengerId, true);

		self::tryRoute($stream);

		return true;
	}

	/**
	 * Recalculate the route, keeping the old one if the service can't be reached
	 */
	private static function tryRoute($stream)
	{
		try {
			self::route($stream);
		} catch (Exception $e) {
			Q::log($e->getMessage(), 'travel');
		}
		$stream->changed();
	}
	
	/**
	 * The car makes and models to choose from, from Travel/config/vehicles.json
	 * @method vehicles
	 * @static
	 * @return {array} with "types" and "makes" => make => model => type
	 */
	static function vehicles()
	{
		$file = dirname(__FILE__, 3).DIRECTORY_SEPARATOR.'config'.DIRECTORY_SEPARATOR.'vehicles.json';
		return Q::json_decode(file_get_contents($file), true);
	}

	/**
	 * The cars a user drives, saved so they don't have to be entered again.
	 * Only the user can see them. Trips get their own copy of the details.
	 * @method savedVehicles
	 * @static
	 * @param {string} $userId
	 * @return {array} streams, the one used last first
	 */
	static function savedVehicles($userId)
	{
		$rows = Streams_RelatedTo::select()->where(array(
			'toPublisherId' => $userId,
			'toStreamName' => 'Travel/user/vehicles',
			'type' => 'Travel/vehicle'
		))->orderBy('weight', false)->fetchDbRows();
		$streams = array();
		foreach ($rows as $row) {
			$stream = new Streams_Stream();
			$stream->publisherId = $row->fromPublisherId;
			$stream->name = $row->fromStreamName;
			if ($stream->publisherId === $userId and $stream->retrieve() and !$stream->closedTime) {
				$streams[] = $stream;
			}
		}
		return $streams;
	}

	/**
	 * What a saved car is, as plain fields
	 * @method vehicleFields
	 * @static
	 */
	static function vehicleFields($stream)
	{
		$a = $stream->attributes ? Q::json_decode($stream->attributes, true) : array();
		$fields = Q::take($a, array('make', 'model', 'color', 'type', 'plate'));
		$fields['id'] = $stream->name;
		return $fields;
	}

	/**
	 * Saves a car for next time. It updates the one which was chosen,
	 * or the same kind of car in the same color, and otherwise adds one.
	 * @method saveVehicle
	 * @static
	 * @param {string} $userId
	 * @param {array} $vehicle as returned by Travel_Trip::vehicle()
	 * @param {string} [$plate]
	 * @param {string} [$id] the stream name of the saved car which was chosen
	 */
	static function saveVehicle($userId, $vehicle, $plate = '', $id = null)
	{
		$plate = is_string($plate)
			? mb_substr(trim(preg_replace('/[^\p{L}\p{N} \-]+/u', '', $plate)), 0, 12, 'UTF-8')
			: '';
		$found = null;
		$saved = self::savedVehicles($userId);
		foreach ($saved as $stream) {
			if ($id and $stream->name === $id) {
				$found = $stream;
				break;
			}
		}
		if (!$found) {
			foreach ($saved as $stream) {
				$f = self::vehicleFields($stream);
				if (Q::ifset($f, 'make', '') === $vehicle['make']
				and Q::ifset($f, 'model', '') === $vehicle['model']
				and Q::ifset($f, 'color', '') === $vehicle['color']) {
					$found = $stream;
					break;
				}
			}
		}
		$title = trim($vehicle['make'].' '.$vehicle['model']);
		$attributes = array_merge($vehicle, compact('plate'));
		if ($found) {
			$found->title = $title;
			$found->attributes = Q::json_encode($attributes);
			$found->changed();
			$name = $found->name;
		} else {
			if (!Streams_Stream::fetch($userId, $userId, 'Travel/user/vehicles')) {
				Streams::create($userId, $userId, 'Streams/category', array(
					'name' => 'Travel/user/vehicles',
					'title' => 'Vehicles',
					'readLevel' => 0, 'writeLevel' => 0, 'adminLevel' => 0
				), array('skipAccess' => true));
			}
			$stream = Streams::create($userId, $userId, 'Travel/vehicle', array(
				'title' => $title,
				'attributes' => Q::json_encode($attributes),
				'readLevel' => 0, 'writeLevel' => 0, 'adminLevel' => 0
			), array('skipAccess' => true));
			$name = $stream->name;
			Streams::relate(
				$userId, $userId, 'Travel/user/vehicles', 'Travel/vehicle', $userId, $name,
				array('skipAccess' => true, 'weight' => time())
			);
			return $name;
		}
		// the one used last comes first
		Streams_RelatedTo::update()->set(array('weight' => time()))->where(array(
			'toPublisherId' => $userId,
			'toStreamName' => 'Travel/user/vehicles',
			'type' => 'Travel/vehicle',
			'fromPublisherId' => $userId,
			'fromStreamName' => $name
		))->execute();
		return $name;
	}

	/**
	 * Removes a saved car. Trips which already used it keep their copy.
	 * @method forgetVehicle
	 * @static
	 */
	static function forgetVehicle($userId, $id)
	{
		foreach (self::savedVehicles($userId) as $stream) {
			if ($stream->name === $id) {
				Streams::unrelate(
					$userId, $userId, 'Travel/user/vehicles', 'Travel/vehicle', $userId, $id,
					array('skipAccess' => true)
				);
				$stream->closedTime = new Db_Expression('CURRENT_TIMESTAMP');
				$stream->attributes = '{}';
				$stream->save();
			}
		}
	}

	/**
	 * Keeps the license plate of a trip in a stream of its own that nobody can read
	 * directly, since trips themselves may be visible to anyone.
	 * @method savePlate
	 * @static
	 * @param {Streams_Stream} $trip
	 * @param {string} $plate
	 */
	static function savePlate($trip, $plate)
	{
		if (!is_string($plate)) {
			return;
		}
		$plate = trim(preg_replace('/[^\p{L}\p{N} \-]+/u', '', $plate));
		if ($plate === '') {
			return;
		}
		$tripId = explode('/', $trip->name);
		Streams::create($trip->publisherId, $trip->publisherId, 'Travel/plate', array(
			'name' => 'Travel/plate/' . end($tripId),
			'readLevel' => 0,
			'writeLevel' => 0,
			'adminLevel' => 0,
			'attributes' => array('plate' => mb_substr($plate, 0, 12, 'UTF-8'))
		), array('skipAccess' => true));
	}

	/**
	 * The license plate, only for the driver and for riders who joined the trip
	 * @method plate
	 * @static
	 * @param {Streams_Stream} $trip
	 * @param {string} $asUserId
	 * @return {string} empty if there is none or the user may not see it
	 */
	static function plate($trip, $asUserId)
	{
		if ($asUserId !== $trip->publisherId) {
			$participant = new Streams_Participant();
			$participant->publisherId = $trip->publisherId;
			$participant->streamName = $trip->name;
			$participant->userId = $asUserId;
			if (!$participant->retrieve()
			or $participant->state !== 'participating'
			or !in_array($participant->getExtra('state'), array('waiting', 'riding', 'arrived'))) {
				return '';
			}
		}
		$tripId = explode('/', $trip->name);
		$stream = new Streams_Stream();
		$stream->publisherId = $trip->publisherId;
		$stream->name = 'Travel/plate/' . end($tripId);
		if (!$stream->retrieve()) {
			return '';
		}
		$attributes = Q::json_decode($stream->attributes ? $stream->attributes : '{}', true);
		return Q::ifset($attributes, 'plate', '');
	}

	/**
	 * What to save about the driver's car. The body type is looked up here,
	 * and anything not in the list is left out.
	 * @method vehicle
	 * @static
	 * @param {array} $fields may have "make", "model" and "color"
	 * @return {array|null}
	 */
	static function vehicle($fields)
	{
		$make = Q::ifset($fields, 'make', null);
		if (!is_string($make)) {
			return null;
		}
		$list = self::vehicles();
		if (!isset($list['makes'][$make])) {
			return null;
		}
		$model = Q::ifset($fields, 'model', null);
		if ($make === 'Bus' or $make === 'Truck') {
			$model = '';
			$type = strtolower($make);
		} elseif (is_string($model) and isset($list['makes'][$make][$model])) {
			$type = $list['makes'][$make][$model];
		} else {
			return null;
		}
		$color = Q::ifset($fields, 'color', '');
		if (!is_string($color) or !preg_match('/^#[0-9a-fA-F]{6}$/', $color)) {
			$color = '';
		}
		return @compact('make', 'model', 'color', 'type');
	}

	/**
	 * Throws if picking up these passengers takes the driver too far
	 * out of the way, compared to driving there directly, or makes them late
	 * @method checkDetour
	 * @static
	 */
	static function checkDetour($stream, $waypoints)
	{
		$detourMax = (float)$stream->getAttribute('detourMax', 0);
		$detourType = $stream->getAttribute('detourType');
		$seconds = $stream->getAttribute('directSeconds');
		$meters = $stream->getAttribute('directMeters');
		if (!isset($seconds) or !isset($meters)) {
			// trips made before these were saved
			$direct = self::route($stream, array(array(
				'location' => $stream->getAttribute('from')
			)), array('dryRun' => true, 'optimize' => false));
			$seconds = $direct['routes'][0]['totals']['seconds'];
			$meters = $direct['routes'][0]['totals']['meters'];
		}
		$route = self::route($stream, $waypoints, array('dryRun' => true));
		$totals = $route['routes'][0]['totals'];
		$extraMeters = $totals['meters'] - $meters;
		switch ($detourMax > 0 ? $detourType : null) {
			case "minutes":
				$over = ($totals['seconds'] - $seconds > $detourMax * 60);
				break;
			case "kilometers":
			case "km":
				$over = ($extraMeters > $detourMax * 1000);
				break;
			case "miles":
			case "mi":
				$over = ($extraMeters > $detourMax * 1609.344);
				break;
			default:
				$over = false;
		}
		if ($over) {
			throw new Travel_Exception_TripDuration();
		}
		// if the driver could get there on time alone, they still have to
		$endTime = (int)$stream->getAttribute('endTime');
		if ($stream->getAttribute('type') === 'Travel/to' and $endTime
		and $endTime - $totals['seconds'] < time() and $endTime - $seconds >= time()) {
			throw new Travel_Exception_TooLate();
		}
	}

	/**
	 * Leave the trip and stop getting notifications about it
	 * @method leave
	 * @static
	 * @param {Streams_Stream} The Travel/trip stream
	 * @param {string} $passengerId should be passenger user id
	 */
	static function leave($stream, $passengerId)
	{
		if ($passengerId == $stream->publisherId) {
			// this action is only for passengers
			throw new Users_Exception_NotAuthorized();
		}
		$participant = self::participant($stream, $passengerId);
		if ($participant) {
			$state = $participant->getExtra('state');
			$transitions = array(
				'riding' => 'expelled',
				'waiting' => 'canceled'
			);
			if (isset($transitions[$state])) {
				$newState = $transitions[$state];
				self::setState($stream, $passengerId, $newState);
			}
		}
		// leave the stream, won't get any more notifications
		$stream->leave(array('userId' => $passengerId, 'skipAccess' => true));
		Travel_Privacy::setRider($stream, $passengerId, false);

		// remove passenger coordinates from trip
		$c = self::getAllCoordinates($stream);
		unset($c[$passengerId]);
		$stream->coordinates = Q::json_encode($c);
		$stream->changed();
		self::tryRoute($stream);
	}

	/**
	 * Get all the Travel/trip streams the user is participating in,
	 * as related to their "Travel/particpiating/trips" category stream.
	 * @method participating
	 * @static
	 * @param {string} [$userId=Users::loggedInUser()] The user who is participating
	 * @param {integer} [$fromTime=null] The earliest endTime timestamp of the stream
	 * @param {integer} [$untilTime=null] The latest startTime timestamp of the stream
	 * @param {array|string} [$state] States to filter by, can be a comma-delimited string
	 * @param {array} [$options] Any additional options
	 * @param {callable} [$options.filter] Function to call to filter the relations.
	 * @return {array} The streams, filtered by the above parameters
	 */
	static function participating(
		$userId, 
		$fromTime,
		$untilTime,
		$state = null,
		$options = array()
	) {
		if (!isset($userId)) {
			$userId = Users::loggedInUser(true)->id;
		}
		if (is_string($state)) {
			$state = explode(',', $state);
		}
		$options = array_merge($options, array(
			'fetchOptions' => array(
				"orderBy" => "updatedTime",
				"refetch" => true,
				"dontCache" => true
			),
			'filter' => function ($relations) use ($state, $fromTime, $untilTime) {
				$result = array();
				foreach ($relations as $r) {
					$startTime = $r->getExtra('startTime');
					$endTime = $r->getExtra('endTime');
					if (($fromTime and $endTime < $fromTime)
					or ($untilTime and $startTime > $untilTime)
					or (isset($state)
						and !in_array($r->getExtra('state', 'observing'), $state))
					) {
						continue;
					}
					$result[] = $r;
				}
				return $result;
			}
		));
		$options['asUserId'] = $userId;
		return Streams::participating("Travel/trip", $options);
	}
	
	/**
	 * Sets the user's state in the trip, and posts a Travel/user/state message.
	 * You might want to make the passenger leave the strem if this method succeeds.
	 * @method setState
	 * @static
	 * @param {string} [$userId] stream participant
	 * @param {string} [$publisherId] trip stream publisher
	 * @param {string} [$streamName] trip stream name
	 * @param {string} [$state] new participant state
	 * @param {array} [$extra=array()] Any other extra parameters to set or override,
	 *   if this new state is allowed.
	 * @return {boolean} whether anything was done
	 * @throws {Travel_Exception_StateTransition} if the state transition is not allowed
	 */
	static function setState($stream, $userId, $state, $extra = array())
	{
		$user = Users_User::fetch($userId, true);
		
		$participant = self::participant($stream, $userId);
		$currentState = $participant->getExtra('state');
		if ($currentState == $state) {
			// state didn't change - do nothing
			return false;
		}
		if (isset(self::$STATES[$currentState])
		and !in_array($state, self::$STATES[$currentState])) {
			$possibleStates = implode(',', self::$STATES[$currentState]);
			throw new Travel_Exception_StateTransition(
				@compact('currentState', 'state', 'possibleStates')
			);
		}

		$timestamp = time();
		$extra = array_merge($extra, @compact('state', 'timestamp'));
		$participant->setExtra($extra);
		$participant->save();

		if ($state === 'riding') {
			// user was just picked up
			$stream->setAttribute('lastPickup', $userId);

			// recalculate route after each passeneger picked up
			$driverLocation = self::getCoordinates($stream, $stream->publisherId);
			$stream->setAttribute("from", json_decode(json_encode($driverLocation), FALSE));
			$stream->save();
			self::route($stream);
			$stream->changed();

			// send message about passenger picked up
			$stream->post($userId, array(
				'type' => 'Travel/trip/pickup',
				'instructions' => self::messageInstructions($stream) + array(
					'driverId' => $stream->publisherId,
					'passengerId' => $userId,
					"passengerName" => $user->displayName(array('short' => true))
				)
			), true);

			// those still waiting are told; those already in the car can see
			foreach (Travel_Request::riders($stream) as $riderId) {
				if ($riderId === $userId
				or self::participant($stream, $riderId)->getExtra('state') !== 'waiting') {
					continue;
				}
				self::notifyPassenger($stream, $riderId, 'Travel/trip/pickup', array(
					'passengerId' => $userId,
					'passengerName' => $user->displayName(array('short' => true))
				));
			}
		}

		// change recurring participation if trip is recurring
		// only if user waiting or cancelled
		if ($state == "canceled" || $state == "waiting") {
			$recurringState = $state == "waiting" ? true : false;

			// add or remove current day from participant row
			self::changeUserParticipation($stream, $userId, $recurringState, $extra);
		}

		Streams_Message::post($userId, $stream->publisherId, $stream->name, array(
			'type' => 'Travel/trip/user/state',
			'instructions' => $extra + self::messageInstructions($stream)
		), true);
	}
	/**
	 * Get (or create) user participation to recurring stream and change days extra
	 * @method changeUserParticipation
	 * @param {Streams_Stream} $stream Required.
	 * @param {string} $userId Required.
	 * @param {bool} $state Required. Whether user participated or not.
	 * @param {array} $extra Optional. Additional extra params to save to extras
	 * @throws
	 */
	static function changeUserParticipation ($stream, $userId, $state, $extra = array()) {
		$recurringCategory = Calendars_Recurring::fromStream($stream);
		// stream is not recurring
		if (!$recurringCategory) {
			return;
		}

		$period = $recurringCategory->getAttribute("period");
		$recurringDays = (array)$recurringCategory->getAttribute("days");

		// get participant row for current user.
		$participant = Calendars_Recurring::getRecurringParticipant($stream, $userId);

		$days = array();
		if ($participant->inserted) { // if participant just created - use days from event participant
			if ($eventStream = self::getEventByTrip($stream)) {
				if (Calendars_Recurring::fromStream($eventStream)) {
					if ($eventParticipant = Calendars_Recurring::getRecurringParticipant($eventStream, $userId)) {
						$days = $eventParticipant->getExtra("days", array());
					}
				}
			}
		} else { // if already created - use days from trip participant
			$days = $participant->getExtra("days", array());
		}

		// days may be a list, or days mapped to their time slots
		$_list = function ($days) {
			$list = array();
			foreach ((array)$days as $k => $v) {
				$list[] = is_string($v) ? $v : $k;
			}
			return array_values(array_unique($list));
		};
		$days = $_list($days);
		$recurringDays = $_list($recurringDays);

		$event = self::getEventByTrip($stream);
		$start = new DateTime('@' . (int)$stream->getAttribute("startTime"));
		$start->setTimezone(new DateTimeZone(
			($event ? $event->getAttribute('timezoneName') : null) ?: 'UTC'
		));

		if ($period == "weekly") {
			$currentDay = $start->format("D"); // Mon, Tue, ...
		} elseif($period == "monthly") {
			$currentDay = $start->format("j"); // 1, 2, ... 31
		} else {
			throw new Exception("Calendars_Recurring::changeUserParticipation: period invalid!");
		}

		$key = array_search($currentDay, $days);

		// if user going and this day not exist
		if ($state && $key === false && in_array($currentDay, $recurringDays)) {
			$days[] = $currentDay;
		} elseif(!$state && $key !== false) { // if user not going and this day exist
			unset($days[$key]);
		}

		// same shape as the other recurring participants: day => time slots
		$participant->setExtra("days", array_fill_keys($days, array()));
		$participant->setExtra("period", $period);
		$participant->setExtra($extra);

		$participant->save();
	}
	/**
	 * Get waypoint as array and return string ready to use for google request
	 * @method parseGoogleLocation
	 * @param {Streams_Stream} $stream
	 * @param {array} $waypoint Can be one of the following:
	 * 	  array("userId" => [string]),
	 * 	  array("placeId" => [string]),
	 * 	  array("latitude" => [string], "longitude" => [string]),
	 * 	  array("address" => [string])
	 * @param {array} [$waypoint.stopover=true] Can be set to false if necessary.
	 * return {string}
	 */
	protected static function parseGoogleLocation($stream, $location)
	{
		if ($userId = Q::ifset($location, 'userId', null)) {
			$coordinates = self::getCoordinates($stream, $userId);
			return $coordinates['latitude'] . ',' . $coordinates['longitude'];
		}
		if (Q::ifset($location, 'placeId', null)){
			return 'place_id:' . $location['placeId'];
		}
		if (Q::ifset($location, 'latitude', null)
		&& Q::ifset($location, 'longitude', null)){
			return $location['latitude'] . ',' . $location['longitude'];
		}
		if (Q::ifset($location, 'address', null)){
			return $location['address'];
		}
		throw new Q_Exception_WrongValue(array(
			'field' => 'location',
			'range' => 'userId, placeId, latitude&longitude, or address'
		));
	}
	/**
	 * get Event stream where to trip related
	 * @method getEventByTrip
	 * @param {Streams_Stream} $trip Required. Trip stream or array("publisherId" => ..., "streamName" => ...)
	 * @return {boolean|object}
	 */
	static function getEventByTrip ($trip) {
		$relation = Streams_RelatedTo::select()->where(array(
			'fromPublisherId' => $trip->publisherId,
			'fromStreamName' => $trip->name,
			'type' => array("Travel/to", "Travel/from"),
			'toStreamName like ' => "Calendars/event/%"
		))->fetchDbRow();

		if(empty($relation)) {
			return false;
		}

		$event = Streams_Stream::fetch($relation->toPublisherId, $relation->toPublisherId, $relation->toStreamName);

		return $event;
	}
	/**
	 * Query google for a route, and return the info
	 * @method route
	 * @param {string} $publisherId Trip stream publisher (driver)
	 * @param {string} $streamName Trip stream name
	 * @param {array} [$waypoints] Optional. Array of additional waypoints to add to route.
	 *  Each waypoint can be one of the following arrays:
	 * 	  array("userId" => [string]),
	 * 	  array("placeId" => [string]),
	 * 	  array("latitude" => [string], "longitude" => [string]),
	 * 	  array("address" => [string])
	 *  Each waypoint can have optional ("stopover" => false).
	 * @param {array} $options
	 * @param {string} [$options.travelMode='driving'] can be "driving", "bicycling", "transit", "walking"
	 * @param {boolean} [$options.optimize=true] pass false here to keep waypoints in the given order
	 * @param {timestamp} [$options.startTime=null] Time to start trip. Standard Unix time (seconds from 1970). If set, do not set endTime.
	 * @param {timestamp} [$options.endTime=null] Time to end trip. Standard Unix time (seconds from 1970). If set, do not set startTime.
	 * @param {boolean} [$options.dryRun=false] Only look up the route, leaving the stream as it was
	 * @return {array}
	 */
	static function route($stream, $waypoints = array(), $options = array())
	{
		$attributes = $stream->getAllAttributes();
		$driverId = $stream->publisherId;
		Q_Valid::requireFields(array('from', 'to'), $attributes, true);
		$drivingMode = Q::ifset($options, 'travelMode', 'driving');
		$data = array();
		$data['origin'] = self::parseGoogleLocation($stream, $attributes['from']);
		$data['destination'] = self::parseGoogleLocation($stream, $attributes['to']);
		$data['travelMode'] = strtoupper($drivingMode);
		$started = ($stream->getAttribute('state') === 'started');
		$startTime = Q::ifset($options, 'startTime', $stream->getAttribute('startTime'));
		$endTime = Q::ifset($options, 'endTime', $stream->getAttribute('endTime'));

		$coordinates = self::getAllCoordinates($stream);

		// once the driver is on the way, the route starts where the car is now
		if ($started and $driverCoords = Q::ifset($coordinates, $driverId, false)) {
			$data['origin'] = self::parseGoogleLocation($stream, $driverCoords);
		}

		// if waypoints empty collect them from trip stream
		if (empty($waypoints)) {
			foreach ($coordinates as $userId => $location) {
				if ($userId === $driverId) {
					continue;
				}
				// skip passengers already picked up
				$participant = Streams_Participant::select()->where(array(
					'publisherId' => $stream->publisherId,
					'streamName' => $stream->name,
					'userId' => $userId
				))->fetchDbRow();
				if ($participant and $participant->getExtra('state') === 'riding') {
					continue;
				}
				$waypoints[] = @compact('userId', 'location');
			}
		}
		$waypoints = array_values($waypoints);

		// let the service choose the order of the stops (on by default)
		$stops = array();
		foreach ($waypoints as $waypoint) {
			$stops[] = self::parseGoogleLocation($stream, $waypoint['location']);
		}
		$result = Travel_Routing::directions(array(
			'origin' => $data['origin'],
			'destination' => $data['destination'],
			'travelMode' => $data['travelMode'],
			'stops' => $stops,
			'optimize' => Q::ifset($options, 'optimize', true),
			// asking for current traffic is billed at a higher rate
			'traffic' => $started && Q_Config::get('Travel', 'Trip', 'route', 'traffic', false)
		));
		// add request data to result so it can be set by client in DirectionsRenderer
		$data['waypoints'] = $waypoints;
		$result['request'] = $data;

		$legs = Q::ifset($result, 'routes', 0, 'legs', array());
		if (!$legs) {
			throw new Travel_Exception_Routing(array(
				'explanation' => 'no routes found'
			));
		}
		// The service says in which order it visits the stops, and each leg
		// ends at the next of them. Matching coordinates doesn't work, because
		// the route ends on the road, not exactly at the address.
		$order = Q::ifset($result, 'routes', 0, 'waypoint_order', array());
		if (count($order) !== count($waypoints)) {
			$order = array_keys($waypoints);
		}
		$pickups = array();
		$offsets = array();
		$seconds = 0;
		$meters = 0;
		foreach ($legs as $i => $leg) {
			$seconds += intval(Q::ifset($leg, 'duration_in_traffic', 'value',
				Q::ifset($leg, 'duration', 'value', 0)
			));
			$meters += intval(Q::ifset($leg, 'distance', 'value', 0));
			if (isset($order[$i]) and isset($waypoints[$order[$i]]['userId'])) {
				$userId = $waypoints[$order[$i]]['userId'];
				$pickups[] = $userId;
				$offsets[$userId] = $seconds;
			}
		}
		$result['routes'][0]['pickups'] = $pickups;
		$result['routes'][0]['totals'] = @compact('seconds', 'meters');

		if (!empty($options['dryRun'])) {
			return $result;
		}

		// update time estimates
		$type = $stream->getAttribute('type');
		if ($started) {
			$begin = time(); // the route starts at the car, right now
			$stream->setAttribute('endTime', $begin + $seconds);
		} else {
			if ($type === 'Travel/to' and $endTime) {
				if ($endTime - $seconds > time()) { // trip didn't started and still in the future
					$startTime = $endTime - $seconds;
				} else { // trip didn't started but time already gone
					$startTime = $startTime ? $startTime : time(); // best you can do is leave immediately
					$stream->setAttribute('endTime', $startTime + $seconds);
				}
				$stream->setAttribute('startTime', $startTime);
			} elseif ($type === 'Travel/from' and $startTime) {
				$stream->setAttribute('endTime', $startTime + $seconds);
			}
			$begin = $startTime;
			// the trip with no detours, which the detour limit is measured from
			if (!$waypoints) {
				$stream->setAttribute('directSeconds', $seconds);
				$stream->setAttribute('directMeters', $meters);
			}
		}
		$pickupTimes = array();
		if ($begin) {
			foreach ($offsets as $userId => $offset) {
				$pickupTimes[$userId] = $begin + $offset;
			}
		}
		$stream->setAttribute('pickupTimes', $pickupTimes);
		$stream->setAttribute('routedAt', time());

		// keep the line others are shown, which is worked out separately
		$old = json_decode(Q::ifset($stream->fields, 'directions', ''), true);
		if (!empty($old['shared'])) {
			$result['shared'] = $old['shared'];
		}

		// return the result
		$stream->directions = Q::json_encode($result);
		return $result;
	}
	/* * * */
	/**
	 * Implements the __set_state method, so it can work with
	 * with var_export and be re-imported successfully.
	 * @method __set_state
	 * @param {array} $array
	 * @return {Travel_Trip} Class instance
	 */
	static function __set_state(array $array) {
		$result = new Travel_Trip();
		foreach($array as $k => $v)
			$result->$k = $v;
		return $result;
	}
}