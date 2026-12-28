<?php

/**
 * The car makes and models to choose from, with the body type of each
 * (see Travel/config/vehicles.json)
 * @class HTTP Travel vehicles
 * @method get
 */
function Travel_vehicles_response_data()
{
	return Travel_Trip::vehicles();
}
