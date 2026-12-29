<?php
/**
 * @module Travel
 */

/**
 * Removes one of the logged in user's saved cars
 * @class HTTP Travel vehicle
 * @method delete
 * @param {array} [$_REQUEST]
 * @param {string} $_REQUEST.id Required. The stream name of the saved car
 */
function Travel_vehicle_delete($params)
{
	$r = array_merge($_REQUEST, $params);
	Q_Valid::requireFields(array('id'), $r, true);
	$user = Users::loggedInUser(true);
	Travel_Trip::forgetVehicle($user->id, $r['id']);
}
