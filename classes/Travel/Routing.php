<?php
/**
 * @module Travel
 */

/**
 * Asks Google for a driving route. Tries the Routes API first and falls back to the
 * older Directions API, remembering for a while which one isn't enabled for the key.
 * Either way the result has the shape of a Directions API response,
 * which is what gets saved in the trip and drawn on the map.
 * @class Travel_Routing
 */
class Travel_Routing
{
	/**
	 * @method directions
	 * @static
	 * @param {array} $request
	 * @param {string} $request.origin "lat,lng", "place_id:..." or an address
	 * @param {string} $request.destination same
	 * @param {array} [$request.stops] same, one for each stop in between
	 * @param {boolean} [$request.optimize=false] let the service choose the order of the stops
	 * @param {boolean} [$request.traffic=false] use current traffic
	 * @param {string} [$request.travelMode="DRIVING"]
	 * @return {array}
	 * @throws {Travel_Exception_Routing}
	 */
	static function directions($request)
	{
		$key = Q_Config::expect('Places', 'google', 'keys', 'server');
		$apis = Q_Config::get('Travel', 'Trip', 'route', 'apis', array('routes', 'directions'));
		$disabled = self::disabled($key);
		$candidates = array_values(array_diff($apis, $disabled));
		if (!$candidates) {
			$candidates = $apis; // nothing is known to work, so try everything again
		}
		$problem = 'could not reach the directions service';
		foreach ($candidates as $api) {
			$result = ($api === 'routes')
				? self::routesApi($request, $key)
				: self::directionsApi($request, $key);
			if (isset($result['result'])) {
				return $result['result'];
			}
			$problem = $result['problem'];
			if (!empty($result['notEnabled'])) {
				self::disable($key, $api);
			}
			if (!empty($result['final'])) {
				break;
			}
		}
		throw new Travel_Exception_Routing(array('explanation' => $problem));
	}

	private static function routesApi($request, $key)
	{
		$stops = Q::ifset($request, 'stops', array());
		$optimize = (!empty($request['optimize']) and count($stops) > 1);
		$body = array(
			'origin' => self::waypoint($request['origin']),
			'destination' => self::waypoint($request['destination']),
			'travelMode' => 'DRIVE',
			'routingPreference' => empty($request['traffic']) ? 'TRAFFIC_UNAWARE' : 'TRAFFIC_AWARE'
		);
		if ($stops) {
			$body['intermediates'] = array_map(array('Travel_Routing', 'waypoint'), $stops);
		}
		if ($optimize) {
			$body['optimizeWaypointOrder'] = true;
		}
		$fields = array(
			'routes.distanceMeters', 'routes.duration', 'routes.viewport', 'routes.polyline.encodedPolyline',
			'routes.legs.distanceMeters', 'routes.legs.duration',
			'routes.legs.startLocation', 'routes.legs.endLocation',
			'routes.legs.steps.distanceMeters', 'routes.legs.steps.staticDuration',
			'routes.legs.steps.startLocation', 'routes.legs.steps.endLocation',
			'routes.legs.steps.polyline.encodedPolyline', 'routes.legs.steps.navigationInstruction'
		);
		if ($optimize) {
			$fields[] = 'routes.optimizedIntermediateWaypointIndex';
		}
		$data = self::fetch('https://routes.googleapis.com/directions/v2:computeRoutes', array(
			'method' => 'POST',
			'header' => "Content-Type: application/json\r\n"
				. "X-Goog-Api-Key: $key\r\n"
				. "X-Goog-FieldMask: " . implode(',', $fields) . "\r\n",
			'content' => Q::json_encode($body)
		));
		if (!is_array($data)) {
			return array('problem' => 'could not reach the routes service');
		}
		if (isset($data['error'])) {
			$status = Q::ifset($data, 'error', 'status', '');
			return array(
				'problem' => Q::ifset($data, 'error', 'message', $status),
				// 403 covers an API that isn't enabled, and a key restricted from using it
				'notEnabled' => ($status === 'PERMISSION_DENIED' or $status === 'UNAUTHENTICATED')
			);
		}
		if (empty($data['routes'][0]['legs'])) {
			return array('problem' => 'no routes found', 'final' => true);
		}
		return array('result' => self::convert($data['routes'][0]));
	}

	private static function directionsApi($request, $key)
	{
		$query = array(
			'origin' => $request['origin'],
			'destination' => $request['destination'],
			'travelMode' => Q::ifset($request, 'travelMode', 'DRIVING')
		);
		$stops = Q::ifset($request, 'stops', array());
		if ($stops) {
			if (!empty($request['optimize'])) {
				array_unshift($stops, 'optimize:true');
			}
			$query['waypoints'] = implode('|', $stops);
		}
		if (!empty($request['traffic'])) {
			$query['departure_time'] = 'now';
		}
		$query['key'] = $key;
		$data = self::fetch('https://maps.googleapis.com/maps/api/directions/json?' . http_build_query($query));
		if (!is_array($data)) {
			return array('problem' => 'could not reach the directions service');
		}
		$status = Q::ifset($data, 'status', 'OK');
		if ($status === 'REQUEST_DENIED') {
			return array(
				'problem' => Q::ifset($data, 'error_message', 'the directions service refused the request'),
				'notEnabled' => true
			);
		}
		if (empty($data['routes'][0]['legs'])) {
			return array(
				'problem' => 'no routes found',
				'final' => ($status === 'ZERO_RESULTS' or $status === 'NOT_FOUND')
			);
		}
		// the map tool reads "instructions"
		$legs = &$data['routes'][0]['legs'];
		foreach ($legs as &$leg) {
			foreach (Q::ifset($leg, 'steps', array()) as $i => $step) {
				if (isset($step['html_instructions'])) {
					$leg['steps'][$i]['instructions'] = $step['html_instructions'];
				}
			}
		}
		unset($leg, $legs);
		return array('result' => $data);
	}

	private static function fetch($url, $http = array())
	{
		$http += array('timeout' => 10, 'ignore_errors' => true);
		$json = @file_get_contents($url, false, stream_context_create(compact('http')));
		if ($json === false) {
			return null;
		}
		$data = json_decode($json, true);
		return is_array($data) ? $data : null;
	}

	/**
	 * A location in the form the Routes API takes
	 */
	static function waypoint($location)
	{
		if (strpos($location, 'place_id:') === 0) {
			return array('placeId' => substr($location, 9));
		}
		if (preg_match('/^\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*$/', $location, $m)) {
			return array('location' => array('latLng' => array(
				'latitude' => (float)$m[1], 'longitude' => (float)$m[2]
			)));
		}
		return array('address' => $location);
	}

	/**
	 * Turns a route from the Routes API into a Directions API response.
	 * Fields which are zero are left out by the service.
	 */
	private static function convert($route)
	{
		$point = function ($location) {
			$p = Q::ifset($location, 'latLng', $location);
			return array(
				'lat' => (float)Q::ifset($p, 'latitude', 0),
				'lng' => (float)Q::ifset($p, 'longitude', 0)
			);
		};
		$measures = function ($part, $durationField) {
			$meters = (int)Q::ifset($part, 'distanceMeters', 0);
			$seconds = (int)round((float)Q::ifset($part, $durationField, '0s'));
			return array(
				'distance' => array(
					'value' => $meters,
					'text' => $meters < 1000 ? "$meters m" : round($meters / 1000, 1) . ' km'
				),
				'duration' => array('value' => $seconds, 'text' => ceil($seconds / 60) . ' mins')
			);
		};
		$legs = array();
		foreach ($route['legs'] as $l) {
			$steps = array();
			foreach (Q::ifset($l, 'steps', array()) as $s) {
				$steps[] = $measures($s, 'staticDuration') + array(
					'start_location' => $point(Q::ifset($s, 'startLocation', array())),
					'end_location' => $point(Q::ifset($s, 'endLocation', array())),
					'polyline' => array('points' => Q::ifset($s, 'polyline', 'encodedPolyline', '')),
					'instructions' => Q::ifset($s, 'navigationInstruction', 'instructions', ''),
					'maneuver' => strtolower(str_replace('_', '-',
						Q::ifset($s, 'navigationInstruction', 'maneuver', '')
					)),
					'travel_mode' => 'DRIVING'
				);
			}
			$legs[] = $measures($l, 'duration') + array(
				'start_location' => $point(Q::ifset($l, 'startLocation', array())),
				'end_location' => $point(Q::ifset($l, 'endLocation', array())),
				'start_address' => '',
				'end_address' => '',
				'steps' => $steps,
				'via_waypoint' => array()
			);
		}
		return array(
			'status' => 'OK',
			'routes' => array(array(
				'bounds' => array(
					'southwest' => $point(Q::ifset($route, 'viewport', 'low', array())),
					'northeast' => $point(Q::ifset($route, 'viewport', 'high', array()))
				),
				'legs' => $legs,
				'overview_polyline' => array('points' => Q::ifset($route, 'polyline', 'encodedPolyline', '')),
				'waypoint_order' => Q::ifset($route, 'optimizedIntermediateWaypointIndex', array()),
				'warnings' => array(),
				'copyrights' => ''
			))
		);
	}

	private static function file()
	{
		return APP_FILES_DIR . DS . 'Travel' . DS . 'routing.json';
	}

	private static function read()
	{
		$file = self::file();
		$data = is_file($file) ? json_decode(file_get_contents($file), true) : null;
		return is_array($data) ? $data : array();
	}

	/**
	 * Which APIs were recently found not to be enabled for this key
	 */
	private static function disabled($key)
	{
		$seconds = (int)Q_Config::get('Travel', 'Trip', 'route', 'retryDisabledSeconds', 3600);
		$result = array();
		foreach (Q::ifset(self::read(), md5($key), array()) as $api => $time) {
			if (time() - $time < $seconds) {
				$result[] = $api;
			}
		}
		return $result;
	}

	private static function disable($key, $api)
	{
		$data = self::read();
		$data[md5($key)][$api] = time();
		$file = self::file();
		if (!is_dir(dirname($file))) {
			@mkdir(dirname($file), 0770, true);
		}
		@file_put_contents($file, json_encode($data), LOCK_EX);
		Q::log("Travel: the Google $api API is not enabled for the server key, not trying it for a while", 'travel');
	}
}
