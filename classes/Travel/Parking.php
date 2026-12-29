<?php
/**
 * @module Travel
 */

/**
 * Parking lots and garages from OpenStreetMap, looked up with the Overpass API
 * and kept for a while, since they rarely change and the service is shared.
 * @class Travel_Parking
 */
class Travel_Parking
{
	/**
	 * Lots near a point which the public may use, closest first
	 * @method near
	 * @static
	 * @param {double} $latitude
	 * @param {double} $longitude
	 * @return {array|null} of array(name, latitude, longitude, meters, fee),
	 *  or null if the service couldn't be reached
	 */
	static function near($latitude, $longitude)
	{
		$config = Q_Config::get('Travel', 'parking', array());
		$radius = (int)Q::ifset($config, 'meters', 800);
		$dir = APP_FILES_DIR . DS . 'Travel' . DS . 'parking';
		$file = $dir . DS . sprintf('%.4f_%.4f_%d.json', $latitude, $longitude, $radius);
		if (file_exists($file)
		and time() - filemtime($file) < Q::ifset($config, 'cacheSeconds', 604800)) {
			return json_decode(file_get_contents($file), true);
		}
		$query = sprintf('[out:json][timeout:10];nwr[amenity=parking](around:%d,%F,%F);out center 100;',
			$radius, $latitude, $longitude);
		try {
			$body = Q_Utils::post(
				Q::ifset($config, 'url', 'https://overpass-api.de/api/interpreter'),
				array('data' => $query),
				'Qbix Travel plugin (' . Q_Request::baseUrl() . ')'
			);
		} catch (Exception $e) {
			Q::log($e->getMessage(), 'travel');
			return null;
		}
		$response = json_decode($body, true);
		if (!isset($response['elements'])) {
			return null;
		}
		$lots = self::parse($response['elements'], $latitude, $longitude);
		if (!is_dir($dir)) {
			@mkdir($dir, 0770, true);
		}
		@file_put_contents($file, Q::json_encode($lots), LOCK_EX);
		return $lots;
	}

	private static function parse($elements, $latitude, $longitude)
	{
		$lots = array();
		foreach ($elements as $e) {
			$tags = Q::ifset($e, 'tags', array());
			// only places someone just passing through may park
			if (in_array(Q::ifset($tags, 'access', 'yes'), array(
				'private', 'no', 'customers', 'permit', 'residents', 'employees'
			))) {
				continue;
			}
			if (in_array(Q::ifset($tags, 'parking', ''), array('street_side', 'lane', 'on_kerb'))) {
				continue;
			}
			$lat = Q::ifset($e, 'lat', Q::ifset($e, 'center', 'lat', null));
			$lng = Q::ifset($e, 'lon', Q::ifset($e, 'center', 'lon', null));
			if (!isset($lat) or !isset($lng)) {
				continue;
			}
			$name = Q::ifset($tags, 'name', Q::ifset($tags, 'operator', ''));
			$street = trim(Q::ifset($tags, 'addr:housenumber', '') . ' '
				. Q::ifset($tags, 'addr:street', ''));
			$lots[] = array(
				'name' => mb_substr($name ? $name : $street, 0, 80, 'UTF-8'),
				'latitude' => (float)$lat,
				'longitude' => (float)$lng,
				'meters' => (int)round(Places::distance($latitude, $longitude, $lat, $lng)),
				'fee' => Q::ifset($tags, 'fee', '')
			);
		}
		usort($lots, function ($a, $b) {
			return $a['meters'] - $b['meters'];
		});
		return array_slice($lots, 0, 15);
	}
}
