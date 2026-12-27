<?php

/**
 * @module Travel
 */
class Travel_Exception_NotAttending extends Q_Exception
{
	/**
	 * Complains that only people attending the event may offer a ride to it
	 * @class Travel_Exception_NotAttending
	 * @constructor
	 * @extends Q_Exception
	 */
};

Q_Exception::add('Travel_Exception_NotAttending', 'Only people attending this event can offer a ride. RSVP first, or wait for the host to approve your request.');
