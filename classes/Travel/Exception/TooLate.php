<?php

/**
 * @module Travel
 */
class Travel_Exception_TooLate extends Q_Exception
{
}

Q_Exception::add('Travel_Exception_TooLate', 'Picking you up there would make the driver late.');
