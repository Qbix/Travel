<?php
/**
 * @module Travel
 */

/**
 * The cars saved by the logged in user, the one used last first
 * @class HTTP Travel vehicles
 * @method get
 */
function Travel_vehicles_response_mine()
{
	$user = Users::loggedInUser(true);
	return array_map(
		array('Travel_Trip', 'vehicleFields'),
		Travel_Trip::savedVehicles($user->id)
	);
}
