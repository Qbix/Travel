<?php

/**
 * @module Travel
 */
class Travel_Exception_RideUnavailable extends Q_Exception
{
}

Q_Exception::add('Travel_Exception_RideUnavailable', 'You can\'t get on this ride, because {{reason}}.');
